import { describe, expect, it } from "bun:test";

import { parseScanResultEvent } from "../index";

const identifier = `${"c".repeat(43)}.png`;

function event(overrides: { key?: string; threats?: unknown; details?: unknown } = {}): unknown {
  return {
    source: "aws.guardduty",
    "detail-type": "GuardDuty Malware Protection Object Scan Result",
    detail: {
      scanStatus: "COMPLETED",
      s3ObjectDetails: {
        bucketName: "bucket",
        objectKey: overrides.key ?? `quarantine/public/${identifier}`,
        eTag: "abc123",
      },
      scanResultDetails:
        "details" in overrides
          ? overrides.details
          : {
              scanResultStatus: "THREATS_FOUND",
              threats: overrides.threats ?? [
                { name: "EICAR-Test-File (not a virus)", source: "X" },
              ],
            },
    },
  };
}

describe("parseScanResultEvent", () => {
  it("returns identifier, access, statuses, threats and etag", () => {
    expect(parseScanResultEvent({ event: event() })).toEqual({
      identifier,
      access: "public",
      scanStatus: "COMPLETED",
      scanResultStatus: "THREATS_FOUND",
      threats: ["EICAR-Test-File (not a virus)"],
      etag: "abc123",
    });
  });

  it("returns an empty threat list for null threats and missing details", () => {
    expect(parseScanResultEvent({ event: event({ details: { threats: null } }) })?.threats).toEqual(
      [],
    );
    expect(
      parseScanResultEvent({ event: event({ details: null }) })?.scanResultStatus,
    ).toBeUndefined();
  });

  it("returns undefined for keys outside quarantine", () => {
    expect(parseScanResultEvent({ event: event({ key: `public/${identifier}` }) })).toBeUndefined();
    expect(
      parseScanResultEvent({ event: event({ key: "quarantine/public/not-an-identifier" }) }),
    ).toBeUndefined();
    expect(
      parseScanResultEvent({ event: event({ key: `quarantine/other/${identifier}` }) }),
    ).toBeUndefined();
    expect(
      parseScanResultEvent({ event: event({ key: `quarantine/public/${identifier}/x` }) }),
    ).toBeUndefined();
  });

  it("throws for a malformed event", () => {
    expect(() => parseScanResultEvent({ event: { detail: {} } })).toThrow();
  });
});
