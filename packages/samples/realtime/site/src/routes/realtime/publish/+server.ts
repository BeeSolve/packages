import { toTopic } from "@beesolve/realtime-core";
import { error } from "@sveltejs/kit";
import * as v from "valibot";

import { notification, realtimeScope } from "../../../lib/channels.ts";
import type { RequestHandler } from "./$types.js";

const requestSchema = v.object({
  target: v.picklist(["me", "broadcast", "other", "invalid"] as const),
});

const otherUserId = "someone-else";

export const POST: RequestHandler = async ({ request, locals }) => {
  if (locals.session.type !== "valid") error(401, "Not signed in");
  const userId = locals.session.validSession.userId;

  const parsed = v.safeParse(requestSchema, await request.json());
  if (!parsed.success) error(400, "Invalid request");

  const { realtime, rawPublish } = locals.services;
  const payload = { title: parsed.output.target, body: new Date().toISOString() };

  if (parsed.output.target === "me") {
    await realtime.publish({ channel: notification, to: { userId }, payload });
  }
  if (parsed.output.target === "broadcast") {
    await realtime.publish({ channel: notification, to: { broadcast: true }, payload });
  }
  if (parsed.output.target === "other") {
    await realtime.publish({ channel: notification, to: { userId: otherUserId }, payload });
  }
  if (parsed.output.target === "invalid") {
    await rawPublish({
      topic: toTopic({ scope: realtimeScope, group: userId, channel: notification.name }),
      payload: JSON.stringify({ title: 42 }),
    });
  }

  return Response.json({ ok: true });
};
