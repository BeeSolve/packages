import { describe, expect, it } from "bun:test";

import * as v from "valibot";

import {
  clampHours,
  daysCovering,
  effectiveStatus,
  eventsInWindow,
  groupEvents,
  inTab,
  setStatusSchema,
  statusTabs,
  summarize,
  tabCounts,
  windowOptions,
} from "../src/lib/errorGroups.ts";
import type { ClientErrorEvent, GroupStatus } from "../src/model.ts";

const now = new Date("2026-03-10T12:00:00.000Z");

function event(props: {
  readonly at: string;
  readonly fingerprint?: string;
  readonly userId?: string;
  readonly message?: string;
}): ClientErrorEvent {
  return {
    pk: `DAY#${props.at.slice(0, 10)}`,
    sk: `${props.at}#id-${props.at}-${props.userId ?? "u1"}`,
    source: "window",
    message: props.message ?? "boom",
    url: "https://example.com",
    userId: props.userId ?? "u1",
    fingerprint: props.fingerprint ?? "aaaaaaaaaaaaaaaa",
    userAgent: "ua",
    ttl: 0,
  };
}

function status(value: GroupStatus["status"], changedAt: string): GroupStatus {
  return {
    pk: "GROUP#aaaaaaaaaaaaaaaa",
    sk: "state",
    status: value,
    changedAt,
    changedBy: "admin@example.com",
    ttl: 0,
  };
}

describe("effectiveStatus", () => {
  it("is new without a stored status", () => {
    expect(effectiveStatus({ stored: undefined, lastSeen: "2026-03-10T00:00:00.000Z" })).toEqual({
      status: "new",
      regressed: false,
    });
  });

  it("shows resolved with a newer occurrence as new and regressed", () => {
    expect(
      effectiveStatus({
        stored: status("resolved", "2026-03-09T00:00:00.000Z"),
        lastSeen: "2026-03-10T00:00:00.000Z",
      }),
    ).toEqual({ status: "new", regressed: true });
  });

  it("keeps resolved without a newer occurrence", () => {
    expect(
      effectiveStatus({
        stored: status("resolved", "2026-03-10T00:00:00.000Z"),
        lastSeen: "2026-03-09T00:00:00.000Z",
      }),
    ).toEqual({ status: "resolved", regressed: false });
  });

  it("never changes inProgress or ignored", () => {
    for (const value of ["inProgress", "ignored"] as const) {
      expect(
        effectiveStatus({
          stored: status(value, "2026-03-01T00:00:00.000Z"),
          lastSeen: "2026-03-10T00:00:00.000Z",
        }),
      ).toEqual({ status: value, regressed: false });
    }
  });
});

describe("groupEvents", () => {
  it("groups by fingerprint, counts users and orders by last seen", () => {
    const groups = groupEvents({
      events: [
        event({ at: "2026-03-10T01:00:00.000Z", fingerprint: "aaaaaaaaaaaaaaaa", userId: "u1" }),
        event({ at: "2026-03-10T02:00:00.000Z", fingerprint: "aaaaaaaaaaaaaaaa", userId: "u2" }),
        event({ at: "2026-03-10T03:00:00.000Z", fingerprint: "bbbbbbbbbbbbbbbb", userId: "u1" }),
      ],
      statuses: {},
    });

    expect(groups.map((group) => group.fingerprint)).toEqual([
      "bbbbbbbbbbbbbbbb",
      "aaaaaaaaaaaaaaaa",
    ]);
    expect(groups[1]).toMatchObject({
      count: 2,
      userCount: 2,
      firstSeen: "2026-03-10T01:00:00.000Z",
      lastSeen: "2026-03-10T02:00:00.000Z",
      status: "new",
    });
  });

  it("applies stored statuses and carries changedBy", () => {
    const [group] = groupEvents({
      events: [event({ at: "2026-03-10T01:00:00.000Z" })],
      statuses: { aaaaaaaaaaaaaaaa: status("resolved", "2026-03-10T05:00:00.000Z") },
    });

    expect(group).toMatchObject({
      status: "resolved",
      regressed: false,
      changedBy: "admin@example.com",
    });
  });
});

describe("tab counts", () => {
  const groups = groupEvents({
    events: [
      event({ at: "2026-03-10T01:00:00.000Z", fingerprint: "1111111111111111" }),
      event({ at: "2026-03-10T01:00:00.000Z", fingerprint: "2222222222222222" }),
      event({ at: "2026-03-10T01:00:00.000Z", fingerprint: "3333333333333333" }),
      event({ at: "2026-03-10T01:00:00.000Z", fingerprint: "4444444444444444" }),
      event({ at: "2026-03-10T09:00:00.000Z", fingerprint: "5555555555555555" }),
    ],
    statuses: {
      "2222222222222222": { ...status("inProgress", "2026-03-10T00:00:00.000Z") },
      "3333333333333333": { ...status("resolved", "2026-03-10T02:00:00.000Z") },
      "4444444444444444": { ...status("ignored", "2026-03-10T00:00:00.000Z") },
      "5555555555555555": { ...status("resolved", "2026-03-10T02:00:00.000Z") },
    },
  });

  it("counts active as new plus inProgress and regressed as new", () => {
    expect(tabCounts(groups)).toEqual({
      active: 3,
      new: 2,
      inProgress: 1,
      resolved: 1,
      ignored: 1,
    });
  });

  it("assigns tabs by effective status", () => {
    expect(inTab({ status: "inProgress", tab: "active" })).toBe(true);
    expect(inTab({ status: "resolved", tab: "active" })).toBe(false);
    expect(inTab({ status: "ignored", tab: "ignored" })).toBe(true);
  });

  it("summarizes open, in progress, occurrences and distinct users", () => {
    const events = [
      event({ at: "2026-03-10T01:00:00.000Z", userId: "u1" }),
      event({ at: "2026-03-10T02:00:00.000Z", userId: "u1" }),
      event({ at: "2026-03-10T03:00:00.000Z", userId: "u2" }),
    ];

    expect(summarize({ groups, events })).toEqual({
      open: 2,
      inProgress: 1,
      occurrences: 3,
      users: 2,
    });
  });
});

describe("range", () => {
  it("keeps only events inside the window", () => {
    const events = [
      event({ at: "2026-03-09T11:59:59.000Z" }),
      event({ at: "2026-03-09T12:00:00.000Z" }),
      event({ at: "2026-03-10T11:00:00.000Z" }),
    ];

    expect(eventsInWindow({ events, hours: 24, now }).length).toBe(2);
    expect(eventsInWindow({ events, hours: 1, now }).length).toBe(1);
  });

  it("clamps hours to the retention and to at least one hour", () => {
    expect(clampHours({ hours: 100000, ttlDays: 90 })).toBe(90 * 24);
    expect(clampHours({ hours: 0, ttlDays: 90 })).toBe(1);
    expect(clampHours({ hours: -5, ttlDays: 90 })).toBe(1);
    expect(clampHours({ hours: 36.7, ttlDays: 90 })).toBe(36);
  });

  it("offers 24h, 7d, 30d and the retention, limited to the retention", () => {
    expect(windowOptions({ ttlDays: 90 })).toEqual([24, 168, 720, 2160]);
    expect(windowOptions({ ttlDays: 14 })).toEqual([24, 168, 336]);
    expect(windowOptions({ ttlDays: 7 })).toEqual([24, 168]);
  });

  it("queries one extra UTC day so a partial day is covered", () => {
    expect(daysCovering(24)).toBe(2);
    expect(daysCovering(168)).toBe(8);
  });
});

describe("setStatusSchema", () => {
  it("accepts a valid fingerprint and status", () => {
    expect(
      v.safeParse(setStatusSchema, { fingerprint: "0123456789abcdef", status: "resolved" }).success,
    ).toBe(true);
  });

  it("rejects bad fingerprints", () => {
    for (const fingerprint of [
      "",
      "0123456789ABCDEF",
      "0123456789abcde",
      "0123456789abcdefg",
      "../x",
    ]) {
      expect(v.safeParse(setStatusSchema, { fingerprint, status: "new" }).success).toBe(false);
    }
  });

  it("rejects unknown statuses", () => {
    expect(
      v.safeParse(setStatusSchema, { fingerprint: "0123456789abcdef", status: "done" }).success,
    ).toBe(false);
  });

  it("keeps five status tabs because the home page tab CSS hardcodes five tabs", () => {
    expect(statusTabs).toHaveLength(5);
  });
});
