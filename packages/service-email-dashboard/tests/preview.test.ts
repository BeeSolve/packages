import { describe, expect, it } from "bun:test";

import { GET } from "../src/routes/messages/[messageId]/preview/+server.ts";

type PreviewEvent = Parameters<typeof GET>[0];

function makeEvent(props: {
  user: { email: string; type: "admin" | "user" } | null;
  html?: string;
}) {
  const requests = {
    get: async ({ messageId }: { messageId: string }) =>
      props.html == null
        ? null
        : { id: messageId, recipients: [], subject: "Hello", html: props.html },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test double of the request event
  return {
    locals: { user: props.user, services: { requests } },
    params: { messageId: "message-1" },
  } as unknown as PreviewEvent;
}

const user = { email: "admin@example.com", type: "admin" as const };

describe("message preview route", () => {
  it("serves the stored html with a sandboxing CSP and no-store caching", async () => {
    const response = await callGet(makeEvent({ user, html: "<p style='color:red'>Hi</p>" }));

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-security-policy")).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; base-uri 'none'; form-action 'none'; sandbox; frame-ancestors 'self'",
    );
    expect(await response.text()).toContain("<p style='color:red'>Hi</p>");
  });

  it("rejects a request without a user", () => {
    return expect(callGet(makeEvent({ user: null, html: "<p>Hi</p>" }))).rejects.toMatchObject({
      status: 401,
    });
  });

  it("answers 404 when the body is not stored", () => {
    return expect(callGet(makeEvent({ user }))).rejects.toMatchObject({ status: 404 });
  });
});

function callGet(event: PreviewEvent): Promise<Response> {
  return Promise.resolve(GET(event));
}
