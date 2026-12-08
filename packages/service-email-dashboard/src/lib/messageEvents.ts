import { defineChannel } from "@beesolve/realtime-core";
import * as v from "valibot";

export const emailSchema = v.pipe(v.string(), v.trim(), v.toLowerCase(), v.email());

export const messageStatuses = ["sent", "delivered", "bounced", "complained", "rejected"] as const;
export type MessageStatus = (typeof messageStatuses)[number];

export const bounceTypes = ["Permanent", "Transient", "Undetermined"] as const;
export type BounceType = (typeof bounceTypes)[number];

export const dateSchema = v.pipe(v.string(), v.isoTimestamp());

export const requestSchema = v.object({
  status: v.literal("requested"),
  requestId: v.string(),
  timestamp: dateSchema,
});
export const sendSchema = v.object({ status: v.literal("sent"), timestamp: dateSchema });
export const deliverySchema = v.object({
  status: v.literal("delivered"),
  deliveredAt: v.string(),
  deliveryMs: v.number(),
  timestamp: dateSchema,
  recipients: v.array(emailSchema),
});
export const bounceSchema = v.object({
  status: v.literal("bounced"),
  bounceType: v.picklist(bounceTypes),
  bounceSubType: v.string(),
  diagnosticCode: v.optional(v.string()),
  at: v.string(),
  timestamp: dateSchema,
  recipients: v.array(emailSchema),
});

export const complainSchema = v.object({
  status: v.literal("complained"),
  feedbackType: v.optional(v.string()),
  at: v.string(),
  timestamp: dateSchema,
  recipients: v.array(emailSchema),
});

export const rejectSchema = v.object({
  status: v.literal("rejected"),
  reason: v.string(),
  at: v.string(),
  timestamp: dateSchema,
  recipients: v.array(emailSchema),
});

export const logEntrySchema = v.variant("status", [
  requestSchema,
  sendSchema,
  v.omit(deliverySchema, ["recipients"]),
  v.omit(bounceSchema, ["recipients"]),
  v.omit(complainSchema, ["recipients"]),
  v.omit(rejectSchema, ["recipients"]),
]);
export type LogEntry = v.InferOutput<typeof logEntrySchema>;

export const messageChanged = defineChannel({
  name: "email/message-changed",
  schema: v.object({
    id: v.string(),
    subject: v.string(),
    sender: v.string(),
    status: v.picklist(["requested", ...messageStatuses]),
    recipients: v.array(v.string()),
    createdAt: v.string(),
    updatedAt: v.string(),
    requestId: v.string(),
    logByRecipient: v.record(v.string(), v.array(logEntrySchema)),
  }),
});
