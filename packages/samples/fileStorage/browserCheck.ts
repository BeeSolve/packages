import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand } from "@aws-sdk/lib-dynamodb";

const baseUrl = (process.argv[2] ?? "").replace(/\/+$/, "");
const devCodesTableName = process.argv[3] ?? "";
if (baseUrl === "" || devCodesTableName === "") {
  console.error(
    "Usage: bun fileStorage/browserCheck.ts https://<distribution>.cloudfront.net <dev codes table>",
  );
  process.exit(1);
}

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient());
const emailAddress = `file-storage-browser-${Date.now().toString(36)}@example.com`;

const view = new Bun.WebView({ backend: "chrome", width: 1000, height: 900 });
await view.navigate(baseUrl);
await waitFor({ expression: `document.querySelector("#email") != null`, what: "sign-in form" });

await view.evaluate(`(() => {
  document.querySelector("#email").value = ${JSON.stringify(emailAddress)};
  document.querySelector("#email").form.requestSubmit();
})()`);
await waitFor({
  expression: `document.querySelector("#code")?.offsetParent != null`,
  what: "code step",
});
await view.evaluate(`(() => {
  document.querySelector("#code").value = ${JSON.stringify(await readSignInCode())};
  document.querySelector("#code").form.requestSubmit();
})()`);
await waitFor({ expression: `document.querySelector("#file") != null`, what: "uploader" });

const results = [
  await uploadInBrowser({ filename: "hello.txt", type: "text/plain", megabytes: 0.001 }),
  await uploadInBrowser({ filename: "big.bin", type: "application/octet-stream", megabytes: 17 }),
];
view.close();

for (const result of results) console.log(`${result.ok ? "ok  " : "FAIL"} ${result.description}`);
process.exit(results.every((result) => result.ok) ? 0 : 1);

interface UploadInBrowserProps {
  filename: string;
  type: string;
  megabytes: number;
}

async function uploadInBrowser(
  props: UploadInBrowserProps,
): Promise<{ ok: boolean; description: string }> {
  await view.evaluate(`(() => {
    const bytes = new Uint8Array(Math.round(${props.megabytes} * 1024 * 1024));
    for (let offset = 0; offset < bytes.length; offset += 65536) {
      crypto.getRandomValues(bytes.subarray(offset, Math.min(offset + 65536, bytes.length)));
    }
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], ${JSON.stringify(props.filename)}, { type: ${JSON.stringify(props.type)} }));
    document.querySelector("#file").files = transfer.files;
    document.querySelector("#access").value = "private";
    document.querySelector("#file").form.requestSubmit();
  })()`);
  const selector = `.upload[data-filename=${JSON.stringify(props.filename)}] .state`;
  const final = await waitFor({
    expression: `(() => {
      const text = document.querySelector(${JSON.stringify(selector)})?.textContent ?? "";
      return text.includes("confirmed") || text.startsWith("failed") ? text : false;
    })()`,
    what: `upload of ${props.filename}`,
    timeoutMs: 180_000,
  });
  const identifier = await view.evaluate<string>(
    `document.querySelector(${JSON.stringify(`.upload[data-filename=${JSON.stringify(props.filename)}]`)})?.dataset.identifier ?? ""`,
  );
  let inGallery = true;
  try {
    await waitFor({
      expression: `document.querySelector('#gallery [data-identifier="${identifier}"]') != null`,
      what: `gallery card of ${props.filename}`,
      timeoutMs: 30_000,
    });
  } catch {
    inGallery = false;
  }
  return {
    ok: final === "uploaded and confirmed" && inGallery,
    description: `${props.filename} (${props.megabytes} MiB): "${final}", gallery card ${inGallery ? "shown" : "missing"}`,
  };
}

async function waitFor(props: {
  expression: string;
  what: string;
  timeoutMs?: number;
}): Promise<unknown> {
  const deadline = Date.now() + (props.timeoutMs ?? 30_000);
  while (Date.now() < deadline) {
    try {
      const value = await view.evaluate<unknown>(props.expression);
      if (value !== false && value != null) return value;
    } catch {
      // the page is navigating
    }
    await Bun.sleep(300);
  }
  throw new Error(`Timed out waiting for ${props.what}`);
}

async function readSignInCode(): Promise<string> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const { Item } = await dynamo.send(
      new GetCommand({ TableName: devCodesTableName, Key: { pk: emailAddress } }),
    );
    if (typeof Item?.code === "string") return Item.code;
    await Bun.sleep(500);
  }
  throw new Error(`no sign-in code arrived for ${emailAddress}`);
}
