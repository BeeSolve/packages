import { lookup } from "node:dns/promises";
import { once } from "node:events";
import type { IncomingMessage } from "node:http";
import { get } from "node:https";
import { BlockList, isIP } from "node:net";

const timeoutInMilliseconds = 10_000;

const privateRanges = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const) {
  privateRanges.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  privateRanges.addSubnet(network, prefix, "ipv6");
}

/**
 * Whether the address is routable on the public internet. Loopback, private,
 * link-local, carrier-grade NAT, multicast and reserved ranges are not.
 */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return false;
  return !privateRanges.check(address, family === 4 ? "ipv4" : "ipv6");
}

/**
 * Downloads an `https:` URL whose host resolves only to public addresses.
 * The validated address is the one connected to, redirects are not followed,
 * and the body is read with a byte cap regardless of `content-length`.
 */
export async function fetchPublicAttachment(props: {
  readonly url: string;
  readonly maxBytes: number;
}): Promise<Buffer> {
  const url = new URL(props.url);
  if (url.protocol !== "https:") {
    throw new Error("Attachment URL must use https.");
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = await lookup(hostname, { all: true });
  if (addresses.length === 0 || addresses.some((entry) => !isPublicAddress(entry.address))) {
    throw new Error("Attachment URL must resolve to public addresses only.");
  }

  const [first] = addresses;
  if (first == null) {
    throw new Error("Attachment URL did not resolve.");
  }

  const request = get(url, {
    signal: AbortSignal.timeout(timeoutInMilliseconds),
    lookup: (_hostname, options, callback) => {
      if (options.all) {
        callback(null, addresses);
        return;
      }
      callback(null, first.address, first.family);
    },
  });
  const [response] = await once(request, "response");
  return readBody({ response, maxBytes: props.maxBytes });
}

/**
 * Reads a successful (2xx) response body, aborting as soon as more than
 * `maxBytes` have arrived. `content-length` is not trusted.
 */
export async function readBody(props: {
  readonly response: IncomingMessage;
  readonly maxBytes: number;
}): Promise<Buffer> {
  const { response, maxBytes } = props;

  const status = response.statusCode ?? 0;
  if (status < 200 || status > 299) {
    response.destroy();
    throw new Error(`Attachment download failed with status ${status}.`);
  }

  const chunks: Array<Buffer> = [];
  let received = 0;
  for await (const chunk of response) {
    received += chunk.length;
    if (received > maxBytes) {
      response.destroy();
      throw new Error(`Attachment exceeds size limit (${maxBytes} bytes)`);
    }
    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
}
