import { beforeAll, describe, expect, it } from "bun:test";
import { runInNewContext } from "node:vm";

import { buildEdgeFunction, cloudFrontFunctionMaxBytes } from "../build";
import { handler } from "../src/edge";
import type { CloudFrontEvent, CloudFrontRequest, CloudFrontResponse } from "../src/edge";

const chromeAccept = "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8";

interface EventProps {
  uri?: string;
  querystring?: CloudFrontRequest["querystring"];
  headers?: CloudFrontRequest["headers"];
}

function event(props: EventProps = {}): CloudFrontEvent {
  return {
    request: {
      method: "GET",
      uri: props.uri ?? "/assets/photos/cat.jpg",
      querystring: props.querystring ?? {},
      headers: props.headers ?? {},
    },
  };
}

function clone(input: CloudFrontEvent): CloudFrontEvent {
  return JSON.parse(JSON.stringify(input));
}

function isResponse(result: CloudFrontRequest | CloudFrontResponse): result is CloudFrontResponse {
  return "statusCode" in result;
}

function requestOf(result: CloudFrontRequest | CloudFrontResponse): CloudFrontRequest {
  if (isResponse(result)) throw new Error(`Expected a request, got ${result.statusCode}`);
  return result;
}

function responseOf(result: CloudFrontRequest | CloudFrontResponse): CloudFrontResponse {
  if (!isResponse(result)) throw new Error("Expected a response");
  return result;
}

describe("handler", () => {
  it("drops CloudFront signed URL parameters from the canonical query", () => {
    const request = requestOf(
      handler(
        event({
          querystring: {
            w: { value: "300" },
            Policy: { value: "p" },
            Signature: { value: "s" },
            "Key-Pair-Id": { value: "K1" },
            Expires: { value: "1893456000" },
          },
        }),
      ),
    );

    expect(request.querystring).toBe("w=300");
  });

  it("keeps hyphenated focal point keys and canonicalizes them", () => {
    const request = requestOf(
      handler(
        event({
          querystring: {
            w: { value: "100" },
            h: { value: "100" },
            fit: { value: "crop" },
            crop: { value: "focalpoint" },
            "FP-X": { value: "0.250" },
            "fp-y": { value: "0.5" },
            "fp-z": { value: "2.0" },
          },
        }),
      ),
    );

    expect(request.querystring).toBe("crop=focalpoint&fit=crop&fp-x=0.25&fp-z=2&h=100&w=100");
  });

  it("keeps crop=entropy and answers 400 for entropy with fp-* or without fit=crop", () => {
    const entropy = { w: { value: "100" }, h: { value: "100" }, crop: { value: "entropy" } };
    const request = requestOf(
      handler(event({ querystring: { ...entropy, fit: { value: "crop" } } })),
    );
    expect(request.querystring).toBe("crop=entropy&fit=crop&h=100&w=100");
    const withoutFit = handler(event({ querystring: entropy }));
    expect("statusCode" in withoutFit && withoutFit.statusCode).toBe(400);
    const withPoint = handler(
      event({ querystring: { ...entropy, fit: { value: "crop" }, "fp-x": { value: "0.2" } } }),
    );
    expect("statusCode" in withPoint && withPoint.statusCode).toBe(400);
  });

  it("answers 400 for focal point parameters without crop=focalpoint", () => {
    const response = handler(
      event({ querystring: { w: { value: "1" }, h: { value: "1" }, "fp-x": { value: "0.2" } } }),
    );
    expect("statusCode" in response && response.statusCode).toBe(400);
  });

  it("rewrites the query string in canonical order", () => {
    const request = requestOf(
      handler(event({ querystring: { w: { value: "300" }, h: { value: "200" } } })),
    );

    expect(request.querystring).toBe("h=200&w=300");
  });

  it("gives equal cache keys for reordered, differently cased and default-carrying queries", () => {
    const first = requestOf(
      handler(event({ querystring: { h: { value: "2" }, w: { value: "1" } } })),
    ).querystring;
    const second = requestOf(
      handler(
        event({ querystring: { W: { value: "1" }, fit: { value: "CLIP" }, H: { value: "2" } } }),
      ),
    ).querystring;

    expect(second).toBe(first);
  });

  it("drops unknown parameters", () => {
    const request = requestOf(
      handler(
        event({
          querystring: { utm_source: { value: "x" }, w: { value: "100" }, fbclid: { value: "1" } },
        }),
      ),
    );

    expect(request.querystring).toBe("w=100");
  });

  it("keeps the last value of duplicated parameters", () => {
    const request = requestOf(
      handler(
        event({
          querystring: {
            w: { value: "1", multiValue: [{ value: "1" }, { value: "2" }, { value: "3" }] },
          },
        }),
      ),
    );

    expect(request.querystring).toBe("w=3");
  });

  it("decodes percent-encoded values", () => {
    const request = requestOf(handler(event({ querystring: { w: { value: "3%30%30" } } })));

    expect(request.querystring).toBe("w=300");
  });

  it("accepts a query string value as well as an object", () => {
    const request = requestOf(handler(event({ querystring: "w=300&h=200&utm=x" })));

    expect(request.querystring).toBe("h=200&w=300");
  });

  it("sets an empty query for a request without parameters", () => {
    const request = requestOf(handler(event()));

    expect(request.querystring).toEqual({});
  });

  it("keeps and normalizes rect, and answers 400 for a malformed one", () => {
    const kept = requestOf(
      handler(event({ querystring: { rect: { value: "0,010,200,100" }, w: { value: "100" } } })),
    );
    expect(kept.querystring).toBe("rect=0,10,200,100&w=100");
    const bad = responseOf(handler(event({ querystring: { rect: { value: "0.5,0,10,0.0" } } })));
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toContain("rect");
  });

  it("keeps fractions and full, and canonicalizes their decimals", () => {
    const kept = requestOf(
      handler(
        event({ querystring: { rect: { value: "0.250,0.5,FULL,1.00" }, w: { value: "100" } } }),
      ),
    );
    expect(kept.querystring).toBe("rect=0.25,0.5,full,1.0&w=100");
  });

  it("keeps the rect position keywords and rejects them on the wrong axis", () => {
    const kept = requestOf(
      handler(event({ querystring: { rect: { value: "Right,MIDDLE,0.5,1.0" } } })),
    );
    expect(kept.querystring).toBe("rect=right,middle,0.5,1.0");
    const bad = responseOf(handler(event({ querystring: { rect: { value: "top,left,5,5" } } })));
    expect(bad.statusCode).toBe(400);
  });

  it("keeps original=1 and answers 400 when it is combined", () => {
    const kept = requestOf(
      handler(event({ querystring: { original: { value: "1" }, utm: { value: "x" } } })),
    );
    expect(kept.querystring).toBe("original=1");
    const bad = responseOf(
      handler(event({ querystring: { original: { value: "1" }, w: { value: "100" } } })),
    );
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toContain("original");
  });

  it("answers 400 for unsupported parameters", () => {
    const crop = responseOf(handler(event({ querystring: { crop: { value: "faces" } } })));
    const blur = responseOf(handler(event({ querystring: { blur: { value: "5" } } })));
    const fit = responseOf(handler(event({ querystring: { fit: { value: "crop" } } })));

    for (const response of [crop, blur, fit]) {
      expect(response.statusCode).toBe(400);
      expect(response.statusDescription).toBe("Bad Request");
      expect(response.headers["cache-control"]?.value).toBe("no-store");
    }
    expect(crop.body).toContain("crop");
  });

  it("answers 400 for invalid values", () => {
    const response = responseOf(handler(event({ querystring: { w: { value: "abc" } } })));

    expect(response.statusCode).toBe(400);
    expect(response.body).toContain("w");
  });

  it("normalizes Accept to image/webp for browsers that accept it", () => {
    const request = requestOf(handler(event({ headers: { accept: { value: chromeAccept } } })));

    expect(request.headers.accept).toEqual({ value: "image/webp" });
  });

  it("normalizes Accept to */* otherwise", () => {
    const variants: Array<CloudFrontRequest["headers"]> = [
      { accept: { value: "*/*" } },
      { accept: { value: "image/png,image/jpeg" } },
      { accept: { value: "image/webp;q=0" } },
      {},
    ];
    for (const headers of variants) {
      expect(requestOf(handler(event({ headers }))).headers.accept).toEqual({ value: "*/*" });
    }
  });

  it("joins multiple Accept header values", () => {
    const request = requestOf(
      handler(
        event({
          headers: {
            accept: {
              value: "image/png",
              multiValue: [{ value: "image/png" }, { value: "image/webp" }],
            },
          },
        }),
      ),
    );

    expect(request.headers.accept).toEqual({ value: "image/webp" });
  });

  it("keeps the uri, method and other headers", () => {
    const request = requestOf(
      handler(event({ uri: "/assets/a%20b.jpg", headers: { host: { value: "cdn.example.com" } } })),
    );

    expect(request.uri).toBe("/assets/a%20b.jpg");
    expect(request.method).toBe("GET");
    expect(request.headers.host).toEqual({ value: "cdn.example.com" });
  });

  it("answers 400 for path traversal, plain and encoded", () => {
    for (const uri of [
      "/assets/../secret.jpg",
      "/assets/%2e%2e/secret.jpg",
      "/assets/%2E%2E/secret.jpg",
      "/assets/photos/./cat.jpg",
      "/assets/photos%2F..%2Fcat.jpg",
      "/assets/a%2Fb.jpg",
      "/assets/%E0%A4%A.jpg",
    ]) {
      expect(responseOf(handler(event({ uri }))).statusCode).toBe(400);
    }
  });

  it("allows dots inside file names", () => {
    expect(isResponse(handler(event({ uri: "/assets/my..photo.v2.jpg" })))).toBe(false);
    expect(isResponse(handler(event({ uri: "/assets/.hidden/cat.jpg" })))).toBe(false);
  });
});

describe("built function", () => {
  let code = "";

  beforeAll(async () => {
    code = await buildEdgeFunction();
  });

  it("is a script without imports and exports", () => {
    expect(code).toContain("function handler(");
    expect(code).not.toMatch(/^\s*(import|export)\b/m);
    expect(code).not.toMatch(/\bimport\s*\(/);
  });

  it("is below the CloudFront Function size limit", () => {
    expect(cloudFrontFunctionMaxBytes).toBe(10 * 1024);
    expect(new TextEncoder().encode(code).length).toBeLessThan(cloudFrontFunctionMaxBytes);
  });

  it("avoids syntax the CloudFront JavaScript runtime 2.0 does not list", () => {
    expect(code).not.toMatch(/\bfor\s*\([^)]*\bof\b/);
    expect(code).not.toContain("...");
    expect(code).not.toContain("?.");
    expect(code).not.toContain("??");
    expect(code).not.toMatch(/\bclass\s+\w/);
    expect(code).not.toMatch(/\bfunction\s*\*/);
    expect(code).not.toMatch(/\bcatch\s*\{/);
    expect(code).not.toMatch(/\b(const|let|var)\s*[{[]/);
  });

  it("behaves like the source handler", () => {
    const built = runInNewContext(`${code}\nhandler`, {});

    const events: Array<CloudFrontEvent> = [
      event(),
      event({ querystring: { w: { value: "300" }, h: { value: "200" } } }),
      event({ querystring: { W: { value: "0300" }, fit: { value: "MAX" }, utm: { value: "x" } } }),
      event({
        querystring: { w: { value: "1", multiValue: [{ value: "1" }, { value: "9" }] } },
      }),
      event({ querystring: { crop: { value: "faces" } } }),
      event({
        querystring: {
          w: { value: "9" },
          h: { value: "9" },
          fit: { value: "crop" },
          crop: { value: "focalpoint" },
          "fp-x": { value: "0.33333" },
          "fp-z": { value: "1.50004" },
        },
      }),
      event({ querystring: { "fp-z": { value: "5" } } }),
      event({ querystring: { rect: { value: "CENTER,middle,0.50,full" } } }),
      event({ querystring: { rect: { value: "middle,center,1,1" } } }),
      event({ querystring: { w: { value: "abc" } } }),
      event({ uri: "/assets/%2e%2e/x.jpg" }),
      event({ headers: { accept: { value: chromeAccept } } }),
      event({ headers: { accept: { value: "*/*" } } }),
      event({ querystring: "w=100&h=50&q=75" }),
    ];

    for (const input of events) {
      const fromBuilt = JSON.parse(JSON.stringify(built(clone(input))));
      const fromSource = JSON.parse(JSON.stringify(handler(clone(input))));
      expect(fromBuilt).toEqual(fromSource);
    }
  });
});
