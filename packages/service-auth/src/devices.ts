import { createHash, randomBytes } from "node:crypto";

import { UpdateCommand, type DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { queryAll } from "@beesolve/dynamo-helpers";

import type { Events } from "./events.ts";
import { printError } from "./util.ts";

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

/**
 * Recognizes returning devices by a random `__Host-DID` cookie. Only the SHA-256 of the
 * cookie value is stored, so a database leak cannot be replayed as a device cookie.
 * Raw request signals (IP, user agent, ...) are only put on the `NewDeviceLogin` event.
 */
export class Devices {
  constructor(
    private readonly props: {
      readonly dynamo: Pick<DynamoDBDocumentClient, "send">;
      readonly tableName: string;
      readonly events: Pick<Events, "putEvents">;
      readonly maxAge: number;
    },
  ) {}

  /**
   * Records the login on this device and emits `NewDeviceLogin` when the device is new.
   * Never throws: device tracking must not fail a login. Always returns the cookie
   * to set so the device cookie is refreshed (rolling expiry).
   */
  readonly trackLogin = async (props: {
    readonly accountId: string;
    readonly getEmailAddress: () => Promise<string | null>;
    readonly method: "emailCode" | "passkey";
    readonly headers: Headers;
    readonly cookieToken: string | null;
  }): Promise<{ readonly token: string; readonly maxAge: number }> => {
    const token =
      props.cookieToken != null && Devices.isToken(props.cookieToken)
        ? props.cookieToken
        : randomBytes(32).toString("base64url");
    const result = { token, maxAge: this.props.maxAge };

    try {
      const { isNew, isFirstDevice, deviceHash } = await this.recordDevice({
        accountId: props.accountId,
        token,
      });
      if (!isNew) return result;

      await this.props.events.putEvents({
        type: "NewDeviceLogin",
        detail: {
          accountId: props.accountId,
          emailAddress: await props.getEmailAddress(),
          occurredAt: new Date().toISOString(),
          method: props.method,
          isFirstDevice,
          deviceHash,
          ...Devices.signalsFromHeaders(props.headers),
        },
      });
    } catch (error) {
      printError(error);
    }

    return result;
  };

  private readonly recordDevice = async (props: {
    readonly accountId: string;
    readonly token: string;
  }) => {
    const deviceHash = Devices.hashToken(props.token);
    const now = Math.floor(Date.now() / 1000);

    const { Attributes: old } = await this.props.dynamo.send(
      new UpdateCommand({
        TableName: this.props.tableName,
        Key: { pk: props.accountId, sk: deviceHash },
        UpdateExpression:
          "ADD #count :one SET lastSeenAt = :now, expiresAt = :expiresAt, firstSeenAt = if_not_exists(firstSeenAt, :now)",
        ExpressionAttributeNames: { "#count": "count" },
        ExpressionAttributeValues: {
          ":one": 1,
          ":now": now,
          ":expiresAt": now + this.props.maxAge,
        },
        ReturnValues: "ALL_OLD",
      }),
    );

    // DynamoDB TTL deletes lazily (up to 48 hours late), so an expired row still counts as new.
    const isNew = old == null || typeof old.expiresAt !== "number" || old.expiresAt <= now;

    if (!isNew) return { isNew, isFirstDevice: false, deviceHash };

    return { isNew, isFirstDevice: await this.isFirstDevice(props.accountId, now), deviceHash };
  };

  /**
   * Sets the permanent per-account marker row (no `expiresAt`, so TTL never removes it).
   * `ALL_OLD` is atomic, so of two racing first logins exactly one sees no old item.
   * If the write fails, returns `false`: the alert is sent instead of being suppressed.
   */
  private readonly isFirstDevice = async (accountId: string, now: number): Promise<boolean> => {
    try {
      const { Attributes: old } = await this.props.dynamo.send(
        new UpdateCommand({
          TableName: this.props.tableName,
          Key: { pk: accountId, sk: Devices.markerSortKey },
          UpdateExpression: "SET firstDeviceAt = if_not_exists(firstDeviceAt, :now)",
          ExpressionAttributeValues: { ":now": now },
          ReturnValues: "ALL_OLD",
        }),
      );
      return old == null;
    } catch (error) {
      printError(error);
      return false;
    }
  };

  /** `true` when the value has the shape of a `__Host-DID` token (43 base64url characters). */
  static readonly isToken = (value: string): boolean => tokenPattern.test(value);

  /** SHA-256 of the cookie token in base64url: the table sort key and the event `deviceHash`. */
  static readonly hashToken = (token: string): string =>
    createHash("sha256").update(token).digest("base64url");

  /**
   * Lists the devices of an account with a single paginated `Query` on `pk`. The marker
   * row is not excluded by a key condition: it is read as the first item of the result and
   * supplies `firstSeenAt`, every other sort key is a device hash. `firstSeenAt` is `null` when
   * there is no marker (accounts that existed before the marker was introduced).
   */
  static readonly list = async (props: {
    readonly dynamo: Pick<DynamoDBDocumentClient, "send">;
    readonly tableName: string;
    readonly accountId: string;
  }): Promise<{ firstSeenAt: string | null; deviceIds: Array<string> }> => {
    const items = await queryAll({
      dynamo: props.dynamo,
      input: {
        TableName: props.tableName,
        KeyConditionExpression: "pk = :pk",
        ExpressionAttributeValues: { ":pk": props.accountId },
      },
    });

    // Relies on DynamoDB returning the items of one partition in ascending sort-key (UTF-8 byte)
    // order, which `queryAll` preserves across pages. The marker sort key `#account` (0x23) sorts
    // before every device hash (base64url characters are 0x2D or higher), so when the marker
    // exists it is the first item. It can be missing (accounts created before the marker was
    // introduced, or a failed marker write), so the first item is only skipped when it is the marker.
    const [first, ...rest] = items;
    const hasMarker = first?.sk === Devices.markerSortKey;
    const firstDeviceAt = hasMarker ? first.firstDeviceAt : null;
    const firstSeenAt =
      typeof firstDeviceAt === "number" ? new Date(firstDeviceAt * 1000).toISOString() : null;
    const deviceIds = (hasMarker ? rest : items).flatMap((item) =>
      typeof item.sk === "string" ? [item.sk] : [],
    );

    return { firstSeenAt, deviceIds };
  };

  /** Reserved sort key of the marker row. Device hashes are base64url and cannot start with `#`. */
  static readonly markerSortKey = "#account";

  /**
   * Reads raw signals from CloudFront headers. Every value is null when the header is
   * absent. Viewer address and ASN are only present when the origin request policy
   * forwards them.
   */
  static readonly signalsFromHeaders = (headers: Headers) => {
    const flag = (name: string) => {
      const value = headers.get(name);
      return value == null ? null : value === "true";
    };

    return {
      ip: Devices.stripPort(headers.get("cloudfront-viewer-address")),
      asn: headers.get("cloudfront-viewer-asn"),
      country: headers.get("cloudfront-viewer-country"),
      region: headers.get("cloudfront-viewer-country-region"),
      city: headers.get("cloudfront-viewer-city"),
      userAgent: headers.get("user-agent"),
      desktopViewer: flag("cloudfront-is-desktop-viewer"),
      mobileViewer: flag("cloudfront-is-mobile-viewer"),
      tabletViewer: flag("cloudfront-is-tablet-viewer"),
      androidViewer: flag("cloudfront-is-android-viewer"),
      iosViewer: flag("cloudfront-is-ios-viewer"),
      smartTvViewer: flag("cloudfront-is-smarttv-viewer"),
    };
  };

  /** `1.2.3.4:5678` -> `1.2.3.4`, `[2001:db8::1]:5678` -> `2001:db8::1`. */
  private static readonly stripPort = (address: string | null): string | null => {
    if (address == null || address === "") return null;
    if (address.startsWith("[")) return address.slice(1, address.indexOf("]")) || null;
    const colons = address.split(":").length - 1;
    return colons === 1 ? address.slice(0, address.indexOf(":")) : address;
  };
}
