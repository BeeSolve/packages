import { defineChannel } from "@beesolve/realtime-core";
import * as v from "valibot";

export const realtimeScope = "realtime-sample";

export const notification = defineChannel({
  name: "notification",
  schema: v.object({ title: v.string(), body: v.string() }),
});

export const announcement = defineChannel({
  name: "announcement",
  schema: v.object({ message: v.string() }),
});
