import * as v from "valibot";

import type { ClientErrorEvent, GroupStatus } from "../model.ts";

export const errorStatuses = ["new", "inProgress", "resolved", "ignored"] as const;
export type ErrorStatus = (typeof errorStatuses)[number];

export const fingerprintSchema = v.pipe(
  v.string(),
  v.regex(/^[0-9a-f]{16}$/, "Expected a 16 character lowercase hex fingerprint"),
);

export const setStatusSchema = v.object({
  fingerprint: fingerprintSchema,
  status: v.picklist(errorStatuses),
});

export const statusLabels: Record<ErrorStatus, string> = {
  new: "New",
  inProgress: "In progress",
  resolved: "Resolved",
  ignored: "Ignored",
};

export const statusTabs = ["active", ...errorStatuses] as const;
export type StatusTab = (typeof statusTabs)[number];

export interface ErrorGroup {
  readonly fingerprint: string;
  readonly message: string;
  readonly source: ClientErrorEvent["source"];
  readonly count: number;
  readonly userCount: number;
  readonly firstSeen: string;
  readonly lastSeen: string;
  readonly status: ErrorStatus;
  readonly regressed: boolean;
  readonly changedAt?: string;
  readonly changedBy?: string;
}

export interface ErrorSummary {
  readonly open: number;
  readonly inProgress: number;
  readonly occurrences: number;
  readonly users: number;
}

const hourMs = 60 * 60 * 1000;

/**
 * Window choices in hours: 24 h, 7 d, 30 d and the full retention, limited to the retention.
 */
export function windowOptions(props: { readonly ttlDays: number }): Array<number> {
  const maxHours = props.ttlDays * 24;
  const hours = [24, 7 * 24, 30 * 24].filter((option) => option < maxHours);

  return [...hours, maxHours];
}

/** Clamps a requested window to `1..ttlDays * 24` hours. */
export function clampHours(props: { readonly hours: number; readonly ttlDays: number }): number {
  return Math.min(Math.max(1, Math.floor(props.hours)), props.ttlDays * 24);
}

/** Number of UTC day partitions that cover the last `hours` hours. */
export function daysCovering(hours: number): number {
  return Math.ceil(hours / 24) + 1;
}

export function occurredAt(event: Pick<ClientErrorEvent, "sk">): string {
  return event.sk.split("#")[0] ?? event.sk;
}

/** Events that happened within the last `hours` hours. */
export function eventsInWindow(props: {
  readonly events: ReadonlyArray<ClientErrorEvent>;
  readonly hours: number;
  readonly now: Date;
}): Array<ClientErrorEvent> {
  const since = new Date(props.now.getTime() - props.hours * hourMs).toISOString();

  return props.events.filter((event) => occurredAt(event) >= since);
}

/** `resolved` with an occurrence newer than `changedAt` is shown as `new` and flagged as regressed. */
export function effectiveStatus(props: {
  readonly stored: Pick<GroupStatus, "status" | "changedAt"> | undefined;
  readonly lastSeen: string;
}): { readonly status: ErrorStatus; readonly regressed: boolean } {
  if (props.stored == null) return { status: "new", regressed: false };
  if (props.stored.status === "resolved" && props.lastSeen > props.stored.changedAt) {
    return { status: "new", regressed: true };
  }

  return { status: props.stored.status, regressed: false };
}

/** Groups events by fingerprint, newest group first, and applies stored statuses. */
export function groupEvents(props: {
  readonly events: ReadonlyArray<ClientErrorEvent>;
  readonly statuses: Readonly<Record<string, GroupStatus>>;
}): Array<ErrorGroup> {
  const byFingerprint: Record<string, Array<ClientErrorEvent>> = {};
  for (const event of props.events) {
    (byFingerprint[event.fingerprint] ??= []).push(event);
  }

  return Object.entries(byFingerprint)
    .map(([fingerprint, events]) => {
      const times = events.map(occurredAt).toSorted();
      const lastSeen = times.at(-1) ?? "";
      const stored = props.statuses[fingerprint];
      const latest = events.find((event) => occurredAt(event) === lastSeen) ?? events[0];

      return {
        fingerprint,
        message: latest?.message ?? "",
        source: latest?.source ?? "manual",
        count: events.length,
        userCount: new Set(events.map((event) => event.userId)).size,
        firstSeen: times[0] ?? "",
        lastSeen,
        ...effectiveStatus({ stored, lastSeen }),
        changedAt: stored?.changedAt,
        changedBy: stored?.changedBy,
      };
    })
    .toSorted((left, right) => right.lastSeen.localeCompare(left.lastSeen));
}

/** Whether a group belongs on a tab. `active` is `new` plus `inProgress`. */
export function inTab(props: { readonly status: ErrorStatus; readonly tab: StatusTab }): boolean {
  if (props.tab === "active") return props.status === "new" || props.status === "inProgress";

  return props.status === props.tab;
}

export function tabCounts(groups: ReadonlyArray<ErrorGroup>): Record<StatusTab, number> {
  const count = (tab: StatusTab): number =>
    groups.filter((group) => inTab({ status: group.status, tab })).length;

  return {
    active: count("active"),
    new: count("new"),
    inProgress: count("inProgress"),
    resolved: count("resolved"),
    ignored: count("ignored"),
  };
}

export function summarize(props: {
  readonly groups: ReadonlyArray<ErrorGroup>;
  readonly events: ReadonlyArray<ClientErrorEvent>;
}): ErrorSummary {
  return {
    open: props.groups.filter((group) => group.status === "new").length,
    inProgress: props.groups.filter((group) => group.status === "inProgress").length,
    occurrences: props.events.length,
    users: new Set(props.events.map((event) => event.userId)).size,
  };
}
