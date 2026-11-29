<script lang="ts">
  import Paho from "paho-mqtt";

  let { data } = $props();
  let lines = $state<string[]>([]);
  const log = (line: string) => (lines = [...lines, `${new Date().toISOString()} ${line}`]);

  function connect() {
    const client = new Paho.Client(`wss://${location.host}/mqtt`, `spike-${Math.random().toString(16).slice(2)}`);
    (window as any).client = client;
    client.onMessageArrived = (message) => log(`MSG ${message.destinationName} ${message.payloadString}`);
    client.onConnectionLost = (error) => log(`LOST ${JSON.stringify(error)}`);
    client.connect({
      mqttVersion: 3,
      useSSL: true,
      keepAliveInterval: 20,
      onSuccess: () => {
        log("CONNECTED");
        for (const topic of [`spike/${data.userId}/test`, "spike/__all__/test", "spike/someoneelse/test"]) {
          client.subscribe(topic, {
            qos: 1,
            onSuccess: () => log(`SUB_OK ${topic}`),
            onFailure: (error) => log(`SUB_FAIL ${topic} ${JSON.stringify(error)}`),
          });
        }
      },
      onFailure: (error) => log(`CONNECT_FAIL ${JSON.stringify(error)}`),
    });
  }
</script>

<h1>Realtime spike</h1>
<p>user: {data.userId}</p>
<button id="connect" onclick={connect}>connect</button>
<pre id="log">{lines.join("\n")}</pre>
