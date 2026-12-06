import { createHash, randomBytes } from "node:crypto";

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand } from "@aws-sdk/lib-dynamodb";
import { parseImageDimensions } from "@beesolve/file-storage";

import { createImage } from "../../image-optimizer/tests/fixtures.ts";

const baseUrl = (process.argv[2] ?? process.env.FILE_STORAGE_URL ?? "").replace(/\/+$/, "");
if (baseUrl === "") {
  console.error(
    "Usage: bun fileStorage/verify.ts https://<distribution>.cloudfront.net [dev codes table]",
  );
  process.exit(1);
}

const devCodesTableName = await resolveDevCodesTableName();
const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient());
const mebibyte = 1024 * 1024;
const imageAccept = "image/webp,image/*;q=0.8";

interface Session {
  cookie: string;
}

interface UploadedFile {
  identifier: string;
  size: number;
}

interface FileUrl {
  url: string;
  expiresAt: string | null;
}

interface CreatedSingle {
  mode: "single";
  identifier: string;
  uploadRequest: { url: string; httpMethod: "PUT"; headers: Record<string, string> };
}

interface MultipartPart {
  partNumber: number;
  url: string;
  start: number;
  end: number;
}

interface CreatedMultipart {
  mode: "multipart";
  identifier: string;
  upload: { partSizeBytes: number; partCount: number; parts: Array<MultipartPart> };
}

const failures: Array<string> = [];
let passed = 0;

const run = Date.now().toString(36);
const userA = await signIn(`file-storage-a-${run}@example.com`);
const userB = await signIn(`file-storage-b-${run}@example.com`);

const jpeg = new Uint8Array(await createImage({ width: 800, height: 600, format: "jpeg" }));
const rotatedJpeg = insertExifOrientation({ jpeg, orientation: 6 });
const pdf = new TextEncoder().encode("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
const html = new TextEncoder().encode("<!doctype html><script>alert(1)</script>");

await check("an API call without a session cookie is rejected", async () => {
  const response = await fetch(`${baseUrl}/api/files`);
  expectStatusIn({ response, statuses: [401, 403] });
});

const publicImage = await upload({
  session: userA,
  filename: "photo.jpg",
  contentType: "image/jpeg",
  bytes: jpeg,
  access: "public",
});
const privateImage = await upload({
  session: userA,
  filename: "secret.jpg",
  contentType: "image/jpeg",
  bytes: jpeg,
  access: "private",
});
const rotatedImage = await upload({
  session: userA,
  filename: "rotated.jpg",
  contentType: "image/jpeg",
  bytes: rotatedJpeg,
  access: "public",
});
const pdfFile = await upload({
  session: userA,
  filename: "report.pdf",
  contentType: "application/pdf",
  bytes: pdf,
  access: "public",
});
const htmlFile = await upload({
  session: userA,
  filename: "page.html",
  contentType: "text/html",
  bytes: html,
  access: "public",
});

for (const file of [publicImage, privateImage, rotatedImage, pdfFile, htmlFile]) {
  await waitForStatus({ session: userA, identifier: file.identifier, status: "uploaded" });
}

await check("public image mutation returns WebP for ?w=200", async () => {
  const { url } = await fileUrl({ session: userA, file: publicImage, width: 200 });
  expect(new URL(url).pathname.startsWith("/public/"), `unexpected path ${url}`);
  const response = await fetch(url, { headers: { accept: imageAccept } });
  expectStatusIn({ response, statuses: [200] });
  expect(response.headers.get("content-type") === "image/webp", "content type is not image/webp");
  expect(
    response.headers.get("x-image-optimizer") === "optimized",
    `x-image-optimizer is ${response.headers.get("x-image-optimizer")}`,
  );
});

const signedPrivate = await fileUrl({ session: userA, file: privateImage, width: 200 });

await check("private URL without a signature is 403", async () => {
  const unsigned = new URL(signedPrivate.url);
  unsigned.search = "?w=200";
  const response = await fetch(unsigned, { headers: { accept: imageAccept } });
  expectStatusIn({ response, statuses: [403] });
});

await check("private signed URL works and returns WebP", async () => {
  expect(signedPrivate.expiresAt != null, "no expiry returned for a private file");
  const response = await fetch(signedPrivate.url, { headers: { accept: imageAccept } });
  expectStatusIn({ response, statuses: [200] });
  expect(response.headers.get("content-type") === "image/webp", "content type is not image/webp");
});

await check("a tampered signature is 403", async () => {
  const tampered = new URL(signedPrivate.url);
  const signature = tampered.searchParams.get("Signature") ?? "";
  tampered.searchParams.set("Signature", `${signature.slice(0, -4)}AAAA`);
  const response = await fetch(tampered, { headers: { accept: imageAccept } });
  expectStatusIn({ response, statuses: [403] });
});

await check("a signed URL with a changed mutation is 403", async () => {
  const widened = new URL(signedPrivate.url);
  widened.searchParams.set("w", "300");
  const response = await fetch(widened, { headers: { accept: imageAccept } });
  expectStatusIn({ response, statuses: [403] });
});

await check("an expired signature is 403", async () => {
  const short = await fileUrl({
    session: userA,
    file: privateImage,
    width: 200,
    expiresInSeconds: 1,
  });
  await Bun.sleep(3000);
  const response = await fetch(short.url, { headers: { accept: imageAccept } });
  expectStatusIn({ response, statuses: [403] });
});

await check("the PDF is served inline", async () => {
  const response = await fetch(`${baseUrl}/public/${pdfFile.identifier}`);
  expectStatusIn({ response, statuses: [200] });
  expect(response.headers.get("content-type") === "application/pdf", "content type is not PDF");
  const disposition = response.headers.get("content-disposition") ?? "";
  expect(disposition.startsWith("inline"), `content-disposition is "${disposition}"`);
  expect(response.headers.get("x-content-type-options") === "nosniff", "missing nosniff");
});

await check("the HTML file is an attachment with nosniff", async () => {
  const response = await fetch(`${baseUrl}/public/${htmlFile.identifier}`);
  expectStatusIn({ response, statuses: [200] });
  const disposition = response.headers.get("content-disposition") ?? "";
  expect(disposition.startsWith("attachment"), `content-disposition is "${disposition}"`);
  expect(response.headers.get("x-content-type-options") === "nosniff", "missing nosniff");
});

await check("an upload with a wrong Content-Type header is rejected by S3", async () => {
  const created = await createSingle({
    session: userA,
    filename: "wrong.jpg",
    contentType: "image/jpeg",
    size: jpeg.byteLength,
    access: "public",
  });
  const response = await fetch(created.uploadRequest.url, {
    method: "PUT",
    headers: { ...created.uploadRequest.headers, "Content-Type": "text/html" },
    body: jpeg,
  });
  expectStatusIn({ response, statuses: [403] });
});

await check("a second user gets 404 for the first user's private file", async () => {
  for (const path of ["", "/status", "/download"]) {
    const response = await api({
      session: userB,
      path: `/api/files/${privateImage.identifier}${path}`,
    });
    expectStatusIn({ response, statuses: [404] });
  }
  const parts = await api({
    session: userB,
    path: `/api/uploads/${privateImage.identifier}/parts`,
    body: { partNumbers: [1] },
  });
  expectStatusIn({ response: parts, statuses: [404] });
});

await check("each user lists only their own files", async () => {
  const own = await listIdentifiers(userA);
  const other = await listIdentifiers(userB);
  expect(own.includes(publicImage.identifier), "owner does not see the file");
  expect(!other.includes(publicImage.identifier), "other user sees the file");
});

for (const file of [publicImage, privateImage, rotatedImage]) {
  await waitForStatus({ session: userA, identifier: file.identifier, status: "uploaded" });
  await waitForDimensions({ session: userA, identifier: file.identifier });
}

await check("the stored size of the 800x600 JPEGs equals the uploaded size", async () => {
  for (const file of [publicImage, privateImage]) {
    const stored = await storedSize({ session: userA, identifier: file.identifier });
    expect(
      stored?.width === 800 && stored.height === 600,
      `stored size is ${stored?.width}x${stored?.height}`,
    );
  }
});

await check("the stored size of the EXIF rotated JPEG is the size after rotation", async () => {
  const stored = await storedSize({ session: userA, identifier: rotatedImage.identifier });
  expect(
    stored?.width === 600 && stored.height === 800,
    `stored size is ${stored?.width}x${stored?.height}, expected 600x800`,
  );
});

await check("a rect chain after ?w= returns the cropped size through CloudFront", async () => {
  const { url } = await fileUrl({
    session: userA,
    file: publicImage,
    width: 400,
    crop: "50,40,200,100",
  });
  expect(url.includes("rect="), `the URL has no rect: ${url}`);
  const size = await fetchedSize(url);
  expect(size.width === 200 && size.height === 100, `size is ${size.width}x${size.height}`);
});

await check("a signed private rect chain returns the cropped size", async () => {
  const { url } = await fileUrl({
    session: userA,
    file: privateImage,
    width: 400,
    crop: "0,0,150,150",
  });
  const size = await fetchedSize(url);
  expect(size.width === 150 && size.height === 150, `size is ${size.width}x${size.height}`);
});

await check("a rect chain on the EXIF rotated JPEG uses the rotated size", async () => {
  const { url } = await fileUrl({
    session: userA,
    file: rotatedImage,
    width: 300,
    crop: "50,300,200,100",
  });
  const size = await fetchedSize(url);
  expect(size.width === 200 && size.height === 100, `size is ${size.width}x${size.height}`);
});

await check("a crop on a PDF is ignored and gives the plain URL", async () => {
  const response = await api({
    session: userA,
    path: `/api/files/${pdfFile.identifier}?w=100&crop=0,0,10,10`,
  });
  expectStatusIn({ response, statuses: [200] });
  const body = (await response.json()) as FileUrl;
  expect(!body.url.includes("rect="), `a PDF URL got a rect: ${body.url}`);
});

const multipartBytes = new Uint8Array(randomBytes(20 * mebibyte));
const multipart = await uploadMultipart({
  session: userA,
  filename: "big.bin",
  contentType: "application/octet-stream",
  bytes: multipartBytes,
  access: "private",
});

await waitForStatus({ session: userA, identifier: multipart.identifier, status: "uploaded" });

await check("a 20 MiB multipart upload downloads with the same content", async () => {
  expect(multipart.partCount === 4, `expected 4 parts, got ${multipart.partCount}`);
  expect(multipart.initialParts === 1, `expected 1 initial part, got ${multipart.initialParts}`);
  const response = await api({
    session: userA,
    path: `/api/files/${multipart.identifier}/download`,
  });
  expectStatusIn({ response, statuses: [200] });
  const { url } = (await response.json()) as { url: string };
  const download = await fetch(url);
  expectStatusIn({ response: download, statuses: [200] });
  const bytes = new Uint8Array(await download.arrayBuffer());
  expect(bytes.byteLength === multipartBytes.byteLength, `size is ${bytes.byteLength}`);
  expect(sha256(bytes) === sha256(multipartBytes), "content differs");
  const disposition = download.headers.get("content-disposition") ?? "";
  expect(disposition.startsWith("attachment"), `content-disposition is "${disposition}"`);
});

const neverUploaded = await createSingle({
  session: userA,
  filename: "never.jpg",
  contentType: "image/jpeg",
  size: jpeg.byteLength,
  access: "public",
});

for (const [name, file] of [
  ["public image", publicImage],
  ["private image", privateImage],
  ["PDF", pdfFile],
  ["multipart file", multipart],
] as const) {
  await check(`status of the ${name} becomes uploaded`, async () => {
    await waitForStatus({ session: userA, identifier: file.identifier, status: "uploaded" });
  });
}

await check("status stays pending for an upload that never happened", async () => {
  const response = await api({
    session: userA,
    path: `/api/files/${neverUploaded.identifier}/status`,
  });
  const body = (await response.json()) as { status: string };
  expect(body.status === "pending", `status is ${body.status}`);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);

async function check(name: string, body: () => Promise<void>): Promise<void> {
  try {
    await body();
    passed++;
    console.log(`ok   ${name}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    failures.push(`${name}: ${message}`);
    console.log(`FAIL ${name}: ${message}`);
  }
}

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

function expectStatusIn(props: { response: Response; statuses: Array<number> }): void {
  expect(
    props.statuses.includes(props.response.status),
    `status ${props.response.status}, expected ${props.statuses.join(" or ")}`,
  );
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function signIn(emailAddress: string): Promise<Session> {
  const request = await postJson({ path: "/auth/signInRequest", body: { emailAddress } });
  expect(request.ok, `signInRequest failed with ${request.status}`);
  const { token } = (await request.json()) as { token: string };
  const code = await readSignInCode(emailAddress);
  const complete = await postJson({ path: "/auth/signInComplete", body: { token, code } });
  expect(complete.ok, `signInComplete failed with ${complete.status}`);
  const cookie = complete.headers
    .getSetCookie()
    .map((header) => header.split(";")[0])
    .join("; ");
  expect(cookie.includes("__Host-SID="), "no session cookie returned");
  return { cookie };
}

async function readSignInCode(emailAddress: string): Promise<string> {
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

async function resolveDevCodesTableName(): Promise<string> {
  const explicit = process.argv[3] ?? process.env.FILE_STORAGE_DEV_CODES_TABLE;
  if (explicit != null) return explicit;
  const outputs = Bun.file("file-storage-outputs.json");
  if (await outputs.exists()) {
    const stacks = (await outputs.json()) as Record<string, Record<string, string> | undefined>;
    const name =
      stacks[process.env.FILE_STORAGE_STACK_NAME ?? "SamplesFileStorage"]?.DevCodesTableName;
    if (name != null) return name;
  }
  throw new Error("Pass the DevCodesTableName stack output as the second argument");
}

function postJson(props: { path: string; body: unknown; cookie?: string }): Promise<Response> {
  return fetch(`${baseUrl}${props.path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(props.cookie == null ? {} : { Cookie: props.cookie }),
    },
    body: JSON.stringify(props.body),
  });
}

function api(props: { session: Session; path: string; body?: unknown }): Promise<Response> {
  if (props.body === undefined) {
    return fetch(`${baseUrl}${props.path}`, {
      headers: { Cookie: props.session.cookie, Accept: "application/json" },
    });
  }
  return postJson({ path: props.path, body: props.body, cookie: props.session.cookie });
}

async function apiJson<T>(props: { session: Session; path: string; body?: unknown }): Promise<T> {
  const response = await api(props);
  if (!response.ok) throw new Error(`${props.path} failed with ${response.status}`);
  return (await response.json()) as T;
}

interface CreateProps {
  session: Session;
  filename: string;
  contentType: string;
  size: number;
  access: "public" | "private";
  partSizeBytes?: number;
  initialParts?: number;
}

async function createSingle(props: CreateProps): Promise<CreatedSingle> {
  const created = await apiJson<CreatedSingle | CreatedMultipart>({
    session: props.session,
    path: "/api/uploads",
    body: {
      filename: props.filename,
      contentType: props.contentType,
      size: props.size,
      access: props.access,
    },
  });
  if (created.mode !== "single") throw new Error("expected a single upload");
  return created;
}

interface UploadProps {
  session: Session;
  filename: string;
  contentType: string;
  bytes: Uint8Array<ArrayBuffer>;
  access: "public" | "private";
}

async function upload(props: UploadProps): Promise<UploadedFile> {
  const created = await createSingle({ ...props, size: props.bytes.byteLength });
  const response = await fetch(created.uploadRequest.url, {
    method: "PUT",
    headers: created.uploadRequest.headers,
    body: new Blob([props.bytes]),
  });
  if (!response.ok) throw new Error(`PUT of ${props.filename} failed with ${response.status}`);
  return { identifier: created.identifier, size: props.bytes.byteLength };
}

async function uploadMultipart(
  props: UploadProps,
): Promise<UploadedFile & { partCount: number; initialParts: number }> {
  const created = await apiJson<CreatedMultipart | CreatedSingle>({
    session: props.session,
    path: "/api/uploads",
    body: {
      filename: props.filename,
      contentType: props.contentType,
      size: props.bytes.byteLength,
      access: props.access,
      partSizeBytes: 5 * mebibyte,
      initialParts: 1,
    },
  });
  if (created.mode !== "multipart") throw new Error("expected a multipart upload");
  const { identifier, upload: details } = created;

  const urls: Record<number, MultipartPart> = {};
  for (const part of details.parts) urls[part.partNumber] = part;
  const missing = Array.from({ length: details.partCount }, (_, index) => index + 1).filter(
    (partNumber) => urls[partNumber] == null,
  );
  const signed = await apiJson<{ parts: Array<MultipartPart> }>({
    session: props.session,
    path: `/api/uploads/${identifier}/parts`,
    body: { partNumbers: missing },
  });
  for (const part of signed.parts) urls[part.partNumber] = part;

  const parts: Array<{ partNumber: number; etag: string }> = [];
  for (let partNumber = 1; partNumber <= details.partCount; partNumber++) {
    const part = urls[partNumber];
    if (part == null) throw new Error(`no URL for part ${partNumber}`);
    const response = await fetch(part.url, {
      method: "PUT",
      body: props.bytes.slice(part.start, part.end),
    });
    const etag = response.headers.get("etag");
    if (!response.ok || etag == null) throw new Error(`part ${partNumber}: ${response.status}`);
    parts.push({ partNumber, etag });
  }
  await apiJson({
    session: props.session,
    path: `/api/uploads/${identifier}/complete`,
    body: { parts },
  });
  return {
    identifier,
    size: props.bytes.byteLength,
    partCount: details.partCount,
    initialParts: details.parts.length,
  };
}

async function fileUrl(props: {
  session: Session;
  file: UploadedFile;
  width?: number;
  crop?: string;
  expiresInSeconds?: number;
}): Promise<FileUrl> {
  const query = new URLSearchParams();
  if (props.width != null) query.set("w", String(props.width));
  if (props.crop != null) query.set("crop", props.crop);
  if (props.expiresInSeconds != null) {
    query.set("expiresInSeconds", String(props.expiresInSeconds));
  }
  return apiJson<FileUrl>({
    session: props.session,
    path: `/api/files/${props.file.identifier}?${query.toString()}`,
  });
}

async function listIdentifiers(session: Session): Promise<Array<string>> {
  const { files } = await apiJson<{ files: Array<{ identifier: string }> }>({
    session,
    path: "/api/files",
  });
  return files.map((file) => file.identifier);
}

async function waitForStatus(props: {
  session: Session;
  identifier: string;
  status: string;
}): Promise<void> {
  const deadline = Date.now() + 60_000;
  let last = "";
  while (Date.now() < deadline) {
    const body = await apiJson<{ status: string }>({
      session: props.session,
      path: `/api/files/${props.identifier}/status`,
    });
    last = body.status;
    if (last === props.status) return;
    await Bun.sleep(1000);
  }
  throw new Error(`status is still ${last} after 60s`);
}

async function storedSize(props: {
  session: Session;
  identifier: string;
}): Promise<{ width: number; height: number } | undefined> {
  const { files } = await apiJson<{
    files: Array<{ identifier: string; width?: number; height?: number }>;
  }>({ session: props.session, path: "/api/files" });
  const file = files.find((candidate) => candidate.identifier === props.identifier);
  if (file?.width == null || file.height == null) return undefined;
  return { width: file.width, height: file.height };
}

async function waitForDimensions(props: { session: Session; identifier: string }): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if ((await storedSize(props)) != null) return;
    await Bun.sleep(1000);
  }
  throw new Error(`no stored size for ${props.identifier} after 60s`);
}

async function fetchedSize(url: string): Promise<{ width: number; height: number }> {
  const response = await fetch(url, { headers: { accept: imageAccept } });
  expectStatusIn({ response, statuses: [200] });
  const size = parseImageDimensions(new Uint8Array(await response.arrayBuffer()));
  if (size == null) throw new Error("the response is not a readable image");
  return size;
}

function insertExifOrientation(props: {
  jpeg: Uint8Array<ArrayBuffer>;
  orientation: number;
}): Uint8Array<ArrayBuffer> {
  const tiff = [
    0x49,
    0x49,
    0x2a,
    0x00,
    8,
    0,
    0,
    0,
    1,
    0,
    0x12,
    0x01,
    3,
    0,
    1,
    0,
    0,
    0,
    props.orientation,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
  ];
  const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const length = payload.length + 2;
  const segment = [0xff, 0xe1, length >> 8, length & 0xff, ...payload];
  return new Uint8Array([...props.jpeg.slice(0, 2), ...segment, ...props.jpeg.slice(2)]);
}
