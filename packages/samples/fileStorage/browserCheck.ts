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
  await uploadInBrowser({
    filename: "picture.png",
    type: "image/png",
    image: { width: 800, height: 600 },
  }),
];
view.close();

for (const result of results) console.log(`${result.ok ? "ok  " : "FAIL"} ${result.description}`);
process.exit(results.every((result) => result.ok) ? 0 : 1);

interface UploadInBrowserProps {
  filename: string;
  type: string;
  megabytes?: number;
  image?: { width: number; height: number };
}

async function uploadInBrowser(
  props: UploadInBrowserProps,
): Promise<{ ok: boolean; description: string }> {
  await view.evaluate(`(async () => {
    const bytes = ${props.image == null ? `randomBytes(${props.megabytes ?? 0})` : `await drawnPng(${props.image.width}, ${props.image.height})`};
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], ${JSON.stringify(props.filename)}, { type: ${JSON.stringify(props.type)} }));
    document.querySelector("#file").files = transfer.files;
    document.querySelector("#access").value = "private";
    document.querySelector("#file").form.requestSubmit();
    function randomBytes(megabytes) {
      const bytes = new Uint8Array(Math.round(megabytes * 1024 * 1024));
      for (let offset = 0; offset < bytes.length; offset += 65536) {
        crypto.getRandomValues(bytes.subarray(offset, Math.min(offset + 65536, bytes.length)));
      }
      return bytes;
    }
    async function drawnPng(width, height) {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      const gradient = context.createLinearGradient(0, 0, width, height);
      gradient.addColorStop(0, "#c0392b");
      gradient.addColorStop(1, "#2980b9");
      context.fillStyle = gradient;
      context.fillRect(0, 0, width, height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      return new Uint8Array(await blob.arrayBuffer());
    }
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
  const cropped = props.image == null ? "" : await croppedVariant(identifier);
  return {
    ok:
      final === "uploaded and confirmed" &&
      inGallery &&
      (props.image == null || cropped === "200x150"),
    description: `${props.filename}: "${final}", gallery card ${inGallery ? "shown" : "missing"}${props.image == null ? "" : `, cropped variant ${cropped}`}`,
  };
}

async function croppedVariant(identifier: string): Promise<string> {
  const selector = `#gallery [data-identifier="${identifier}"] img.cropped`;
  try {
    const size = await waitFor({
      expression: `(() => {
        const image = document.querySelector(${JSON.stringify(selector)});
        return image != null && image.complete && image.naturalWidth > 0 ? image.naturalWidth + "x" + image.naturalHeight : false;
      })()`,
      what: "cropped variant",
      timeoutMs: 60_000,
    });
    return String(size);
  } catch {
    return "missing";
  }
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
