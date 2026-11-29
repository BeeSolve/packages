import { IoTDataPlane } from "@aws-sdk/client-iot-data-plane";
import { json } from "@sveltejs/kit";

import type { RequestHandler } from "./$types.js";

const iot = new IoTDataPlane({ endpoint: `https://${process.env.IOT_ENDPOINT}` });

export const POST: RequestHandler = async ({ request, locals }) => {
  const { target, name, payload } = await request.json();
  const scope = process.env.REALTIME_SCOPE;
  const userId = locals.session.type === "valid" ? locals.session.validSession.userId : "none";
  const group = target === "all" ? "__all__" : target === "other" ? "someoneelse" : userId;
  const topic = `${scope}/${group}/${name}`;
  await iot.publish({ topic, payload: Buffer.from(JSON.stringify(payload)), qos: 1 });
  return json({ topic });
};
