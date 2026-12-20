import { CLIENT_ERRORS_TTL_DAYS } from "$app/env/private";
import { command, getRequestEvent, query } from "$app/server";
import { requireUser, toRemoteError } from "@beesolve/dashboard-kit/server/httpErrors.ts";
import { error } from "@sveltejs/kit";
import * as v from "valibot";

import {
  clampHours,
  daysCovering,
  eventsInWindow,
  fingerprintSchema,
  groupEvents,
  occurredAt,
  setStatusSchema,
  summarize,
  tabCounts,
  windowOptions,
} from "#lib/errorGroups.js";

const ttlDays = Number(CLIENT_ERRORS_TTL_DAYS);
const latestOccurrences = 25;

const listSchema = v.object({
  hours: v.optional(v.pipe(v.number(), v.finite())),
});

const detailSchema = v.object({ fingerprint: fingerprintSchema });

/** Grouped errors of the selected window with their effective statuses, tab counts and summary. */
export const list = query(listSchema, async ({ hours: requestedHours }) => {
  const { locals } = getRequestEvent();
  try {
    requireUser(locals.user);

    const now = new Date();
    const hours = clampHours({ hours: requestedHours ?? 7 * 24, ttlDays });
    const loaded = await locals.services.errors.listDays({ days: daysCovering(hours), now });
    const events = eventsInWindow({ events: loaded, hours, now });
    const statuses = await locals.services.errors.getStatuses({
      fingerprints: events.map((event) => event.fingerprint),
    });
    const groups = groupEvents({ events, statuses });

    return {
      hours,
      windows: windowOptions({ ttlDays }),
      groups,
      counts: tabCounts(groups),
      summary: summarize({ groups, events }),
    };
  } catch (thrown) {
    toRemoteError(thrown, { redirectOnUnauthorized: true });
  }
});

/** One group over the full retention window with its latest occurrences. */
export const detail = query(detailSchema, async ({ fingerprint }) => {
  const { locals } = getRequestEvent();
  try {
    requireUser(locals.user);

    const loaded = await locals.services.errors.listDays({
      days: daysCovering(ttlDays * 24),
      now: new Date(),
    });
    const events = loaded.filter((event) => event.fingerprint === fingerprint);
    const statuses = await locals.services.errors.getStatuses({ fingerprints: [fingerprint] });
    const [group] = groupEvents({ events, statuses });
    if (group == null) error(404, "Error group not found");

    return {
      group,
      occurrences: events
        .toSorted((left, right) => occurredAt(right).localeCompare(occurredAt(left)))
        .slice(0, latestOccurrences)
        .map((event) => ({
          at: occurredAt(event),
          source: event.source,
          message: event.message,
          stack: event.stack,
          url: event.url,
          userAgent: event.userAgent,
          country: event.country,
          release: event.release,
          userId: event.userId,
        })),
    };
  } catch (thrown) {
    toRemoteError(thrown, { redirectOnUnauthorized: true });
  }
});

/** Any signed-in dashboard user can change a status. */
export const setStatus = command(setStatusSchema, async ({ fingerprint, status }) => {
  const { locals } = getRequestEvent();
  try {
    const user = requireUser(locals.user);

    await locals.services.errors.setStatus({
      fingerprint,
      status,
      changedBy: user.email,
      now: new Date(),
    });
  } catch (thrown) {
    toRemoteError(thrown);
  }
});
