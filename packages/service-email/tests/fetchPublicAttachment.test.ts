import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { once } from "node:events";
import type { Server } from "node:http";
import { createServer, get } from "node:http";

import { fetchPublicAttachment, isPublicAddress, readBody } from "../src/fetchPublicAttachment";

describe("isPublicAddress", () => {
  it.each(["8.8.8.8", "93.184.216.34", "2606:4700:4700::1111"])("accepts %s", (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.170.2",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "::",
    "fe80::1",
    "fd00::1",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
    "not-an-ip",
  ])("rejects %s", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

describe("fetchPublicAttachment", () => {
  const maxBytes = 1024;

  it("rejects non-https URLs", async () => {
    expect(fetchPublicAttachment({ url: "http://example.com/a", maxBytes })).rejects.toThrow(
      "https",
    );
  });

  it("rejects IP literals in private ranges", async () => {
    expect(
      fetchPublicAttachment({ url: "https://169.254.169.254/latest", maxBytes }),
    ).rejects.toThrow("public addresses");
    expect(fetchPublicAttachment({ url: "https://[::1]/", maxBytes })).rejects.toThrow(
      "public addresses",
    );
  });

  it("rejects hostnames that resolve to loopback", async () => {
    expect(fetchPublicAttachment({ url: "https://localhost/a", maxBytes })).rejects.toThrow(
      "public addresses",
    );
  });
});

describe("readBody", () => {
  let server: Server;
  let port: number;

  beforeAll(async () => {
    server = createServer((request, response) => {
      if (request.url === "/missing") {
        response.writeHead(404).end("not found");
        return;
      }
      if (request.url === "/chunked-big") {
        response.write("a".repeat(600));
        response.write("a".repeat(600));
        response.end();
        return;
      }
      response.writeHead(200).end("hello");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (address == null || typeof address === "string") throw new Error("No port.");
    port = address.port;
  });

  afterAll(() => {
    server.close();
  });

  const read = async (path: string, maxBytes: number) => {
    const request = get(`http://127.0.0.1:${port}${path}`);
    const [response] = await once(request, "response");
    return readBody({ response, maxBytes });
  };

  it("returns the body of a 200 response", async () => {
    expect((await read("/ok", 1024)).toString()).toBe("hello");
  });

  it("rejects a non-2xx response", async () => {
    expect(read("/missing", 1024)).rejects.toThrow("status 404");
  });

  it("rejects a chunked body over the cap without content-length", async () => {
    expect(read("/chunked-big", 1024)).rejects.toThrow("size limit");
  });
});
