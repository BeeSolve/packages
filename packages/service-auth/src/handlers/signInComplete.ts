import { randomBytes } from "node:crypto";

import {
  ExpiredTokenError,
  TokenAlreadyUsedUpError,
  TokenDoesNotExistError,
  TokenInvalidError,
} from "@beesolve/action-tokens/model";
import type { ActionTokensClient } from "@beesolve/action-tokens/sdk";
import { asNull, call } from "@beesolve/helpers";
import * as v from "valibot";

import type { Accounts, Account } from "../account.ts";
import { addSetCookies, parseDeviceId } from "../cookie.ts";
import type { Devices } from "../devices.ts";
import { BadRequestError } from "../errors.ts";
import type { Events } from "../events.ts";
import { parseBody } from "../request.ts";
import { Sessions } from "../session.ts";

interface Dependencies {
  readonly actionTokens: Pick<ActionTokensClient, "use">;
  readonly sessions: Pick<Sessions, "createOne">;
  readonly accounts: Pick<Accounts, "getOne" | "createNew">;
  readonly events: Pick<Events, "putEvents">;
  readonly devices: Pick<Devices, "trackLogin">;
  readonly headers: Headers;
  readonly requestBody: () => Promise<unknown>;
  readonly allowSignUp: boolean;
  readonly dataToken: string | undefined;
}

const safeRedirectTo = v.pipe(
  v.string(),
  v.transform(decodeURIComponent),
  v.regex(/^\/(?!\/)/, "redirectTo must be a relative path"),
);

const schema = v.object({
  code: v.pipe(v.string(), v.length(6), v.digits()),
  token: v.string(),
  redirectTo: v.optional(safeRedirectTo),
});

export async function signInComplete({
  actionTokens,
  sessions,
  accounts,
  requestBody,
  headers,
  events,
  devices,
  allowSignUp,
  dataToken,
}: Dependencies): Promise<Response> {
  const { code, token, redirectTo } = parseBody({
    body: await requestBody(),
    schema,
  });

  const { data } = await actionTokens
    .use({
      action: "signInRequest",
      value: code,
      drainWhenValid: true,
      owner: token,
    })
    .catch(async (error) => {
      if (
        error instanceof TokenInvalidError ||
        error instanceof ExpiredTokenError ||
        error instanceof TokenAlreadyUsedUpError ||
        error instanceof TokenDoesNotExistError
      ) {
        await events.putEvents({
          type: "UnsuccessfulAuth",
          detail: { code: "invalidToken", reason: error.message },
        });
      }
      // Expired sign-in tokens are removed, so a missing token is an expired code to the user.
      if (error instanceof TokenDoesNotExistError)
        throw new ExpiredTokenError("Token has expired.");
      throw error;
    });

  const result = v.safeParse(v.object({ emailAddress: v.pipe(v.string(), v.email()) }), data);

  if (!result.success) throw new BadRequestError("Invalid token.");

  const account = await upsertAccount({
    emailAddress: result.output.emailAddress,
    allowSignUp,
    dataToken,
  });

  const session =
    account == null
      ? null
      : await sessions.createOne({
          userId: account.id,
          data: Sessions.dataFromCloudFrontHeaders(Object.fromEntries(headers.entries())),
        });

  const cookies = session == null ? [] : [{ sid: session.id, maxAge: session.maxAge }];
  const deviceId =
    account == null || session == null
      ? undefined
      : await devices.trackLogin({
          accountId: account.id,
          getEmailAddress: async () => result.output.emailAddress,
          method: "emailCode",
          headers,
          cookieToken: parseDeviceId(headers.get("cookie")),
        });

  if (headers.get("accept")?.includes("application/json")) {
    return new Response(JSON.stringify({ redirectTo: redirectTo ?? "/" }), {
      status: 200,
      headers: addSetCookies({
        headers: new Headers({
          "Cache-Control": "no-store",
          "Content-Type": "application/json",
        }),
        cookies,
        deviceId,
      }),
    });
  }

  return new Response(null, {
    status: 303,
    headers: addSetCookies({
      headers: new Headers({
        "Cache-Control": "no-store",
        Location: redirectTo ?? "/",
      }),
      cookies,
      deviceId,
    }),
  });

  async function upsertAccount(props: {
    readonly emailAddress: string;
    readonly allowSignUp: boolean;
    readonly dataToken: string | undefined;
  }): Promise<Account | null> {
    const [account, isNew] = await call(async (): Promise<[Account, boolean] | [null, false]> => {
      const account = await accounts.getOne({ username: props.emailAddress }).catch(asNull);
      if (account != null) return [account, false];

      if (!props.allowSignUp) {
        await events.putEvents({
          type: "UnsuccessfulAuth",
          detail: {
            code: "emailNotRegistered",
            emailAddress: props.emailAddress,
            reason: "Email not registered.",
          },
        });
        return [null, false];
      }

      return [
        await accounts.createNew({
          id: randomBytes(32).toString("base64url"),
          type: "email",
          username: props.emailAddress,
        }),
        true,
      ];
    });

    if (account == null) return null;

    const promises = new Array();
    if (isNew) {
      promises.push(
        events.putEvents({
          type: "EmailAddressVerified",
          detail: {
            accountId: account.id,
            emailAddress: props.emailAddress,
            verifiedAt: new Date().toISOString(),
          },
        }),
      );
    }

    if (dataToken) {
      promises.push(
        events.putEvents({
          type: "DataToken",
          detail: {
            accountId: account.id,
            emailAddress: props.emailAddress,
            dataToken,
          },
        }),
      );
    }

    await Promise.all(promises);

    return account;
  }
}
