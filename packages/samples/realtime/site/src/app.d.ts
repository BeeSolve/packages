import type { SessionContext } from "@beesolve/auth-service/sveltekit";
import type { RealtimePublisher } from "@beesolve/realtime-server/publish";

declare global {
  namespace App {
    interface Locals {
      session: SessionContext;
      services: {
        realtime: RealtimePublisher;
        rawPublish: (props: { topic: string; payload: string }) => Promise<void>;
      };
    }
  }
}

export {};
