export function textResponse(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** Answer for a file whose upload still waits for the malware scan. Never cached, retry shortly. */
export function pendingScanResponse(): Response {
  return new Response("Pending malware scan", {
    status: 202,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "Retry-After": "2",
      "X-Content-Type-Options": "nosniff",
      "X-Image-Optimizer": "pending-scan",
    },
  });
}
