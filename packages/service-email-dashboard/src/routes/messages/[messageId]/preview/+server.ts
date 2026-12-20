import { requireUser } from "@beesolve/dashboard-kit/server/httpErrors.ts";
import { error } from "@sveltejs/kit";
import type { RequestHandler } from "@sveltejs/kit";

const previewCsp =
  "default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; base-uri 'none'; form-action 'none'; sandbox; frame-ancestors 'self'";

export const GET: RequestHandler = async ({ locals, params }) => {
  requireUser(locals.user);

  if (params.messageId == null) error(404, "Message body not found");

  const request = await locals.services.requests.get({ messageId: params.messageId });
  if (request == null) error(404, "Message body not found");

  return new Response(
    `<!doctype html><html><head><meta charset="utf-8"></head><body>${request.html}</body></html>`,
    {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": previewCsp,
        "x-content-type-options": "nosniff",
        "cache-control": "no-store",
      },
    },
  );
};
