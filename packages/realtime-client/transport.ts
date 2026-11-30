/** The MQTT operations the realtime client needs. Implement it to replace paho-mqtt. */
export interface RealtimeTransport {
  /**
   * Opens the connection and resolves after the broker acknowledged it.
   * `keepAliveSeconds` is at least 30, because pings under 30 seconds are billed.
   */
  connect(props: { url: string; clientId: string; keepAliveSeconds: number }): Promise<void>;
  subscribe(props: { filter: string; qos: 0 | 1 }): Promise<void>;
  unsubscribe(filter: string): Promise<void>;
  /** Closes the connection. Must not report it through `onConnectionLost`. */
  disconnect(): void;
  onMessage(listener: (message: { topic: string; payload: string }) => void): void;
  /** Called when an established connection drops. */
  onConnectionLost(listener: (error: { code: number; message: string }) => void): void;
}

/** Creates a transport. May load the underlying MQTT library lazily. */
export type RealtimeTransportFactory = () => Promise<RealtimeTransport>;
