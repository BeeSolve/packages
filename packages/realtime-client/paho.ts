import type PahoMqtt from "paho-mqtt";

import type { RealtimeTransport, RealtimeTransportFactory } from "./transport.ts";

const connectTimeoutSeconds = 15;

/** Transport backed by paho-mqtt. The library is loaded with a dynamic `import()` on first use. */
export function pahoTransport(): RealtimeTransportFactory {
  return async () => {
    const { default: Paho } = await import("paho-mqtt");
    return createPahoTransport(Paho);
  };
}

type PahoModule = typeof PahoMqtt;

function createPahoTransport(Paho: PahoModule): RealtimeTransport {
  let client: InstanceType<PahoModule["Client"]> | undefined;
  let messageListener: (message: { topic: string; payload: string }) => void = () => {};
  let connectionLostListener: (error: { code: number; message: string }) => void = () => {};

  return {
    connect: (props) =>
      new Promise<void>((resolve, reject) => {
        const created = new Paho.Client(props.url, props.clientId);
        client = created;
        created.onMessageArrived = (message) => {
          messageListener({ topic: message.destinationName, payload: message.payloadString });
        };
        created.onConnectionLost = (error) => {
          if (error.errorCode === 0) return;
          connectionLostListener({ code: error.errorCode, message: error.errorMessage });
        };
        created.connect({
          mqttVersion: 4,
          useSSL: true,
          cleanSession: true,
          timeout: connectTimeoutSeconds,
          keepAliveInterval: props.keepAliveSeconds,
          onSuccess: () => resolve(),
          onFailure: (error) => {
            reject(new Error(`MQTT connect failed (${error.errorCode}): ${error.errorMessage}`));
          },
        });
      }),
    subscribe: (props) =>
      new Promise<void>((resolve, reject) => {
        requireClient(client).subscribe(props.filter, {
          qos: props.qos,
          onSuccess: () => resolve(),
          onFailure: (error) => {
            reject(
              new Error(
                `MQTT subscribe to ${props.filter} failed (${error.errorCode}): ${error.errorMessage}`,
              ),
            );
          },
        });
      }),
    unsubscribe: (filter) =>
      new Promise<void>((resolve, reject) => {
        requireClient(client).unsubscribe(filter, {
          onSuccess: () => resolve(),
          onFailure: (error) => {
            reject(
              new Error(
                `MQTT unsubscribe from ${filter} failed (${error.errorCode}): ${error.errorMessage}`,
              ),
            );
          },
        });
      }),
    disconnect: () => {
      if (client?.isConnected() === true) client.disconnect();
      client = undefined;
    },
    onMessage: (listener) => {
      messageListener = listener;
    },
    onConnectionLost: (listener) => {
      connectionLostListener = listener;
    },
  };
}

function requireClient<TClient>(client: TClient | undefined): TClient {
  if (client == null) throw new Error("MQTT transport is not connected");
  return client;
}
