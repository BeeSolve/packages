import { IoTDataPlaneClient, PublishCommand } from "@aws-sdk/client-iot-data-plane";
import { createInProcessSessionHandle } from "@beesolve/auth-service/sveltekit";
import { createRealtimePublisher } from "@beesolve/realtime-server/publish";
import { redirect } from "@sveltejs/kit";
import { sequence, type Handle } from "@sveltejs/kit/hooks";

const publicPaths = new Set(["/sign-in", "/sign-in/verify"]);

const iotEndpoint = process.env.BEESOLVE_REALTIME_ENDPOINT;
const iot = new IoTDataPlaneClient({ endpoint: `https://${iotEndpoint}` });

const services = {
  realtime: createRealtimePublisher(),
  rawPublish: async (props: { topic: string; payload: string }): Promise<void> => {
    await iot.send(
      new PublishCommand({ topic: props.topic, payload: Buffer.from(props.payload), qos: 1 }),
    );
  },
};

const provideServices: Handle = async ({ event, resolve }) => {
  event.locals.services = services;
  return resolve(event);
};

const authGuard: Handle = async ({ event, resolve }) => {
  const isPublic = publicPaths.has(event.url.pathname);

  if (event.locals.session.type !== "valid" && !isPublic) {
    redirect(303, "/sign-in");
  }

  return resolve(event);
};

export const handle = sequence(createInProcessSessionHandle(), provideServices, authGuard);
