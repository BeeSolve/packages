import type { ImageOptimizerConfig } from "./config";
import { handleRequest } from "./handleRequest";
import type { IntermediateStore } from "./intermediates";
import { sessionPattern } from "./localProtocol";
import type { Native } from "./native";
import { sourceBytesMessage } from "./pipeline";
import { textResponse } from "./responses";
import { LocalSourceError } from "./source";
import type { ImageSource } from "./source";

const localPrefix = "/_local/";
const servedExtensions = new Set(["jpg", "jpeg", "png", "webp", "gif"]);

export interface HandleLocalRequestProps {
  request: Request;
  config: ImageOptimizerConfig;
  /** Source of the normal S3 bucket, used for requests outside `/_local/`. */
  source: ImageSource;
  store: IntermediateStore;
  native?: Native | undefined;
  /** Creates the source that asks the local client of `session` for files. */
  createLocalSource: (session: string) => ImageSource;
}

/**
 * Handler of the dev variant of the image optimizer Lambda. `/_local/<session>/<key>` is served
 * from the local client of that session, everything else like the production Lambda. Local
 * responses are never cached, a changed file must show up on the next load.
 */
export async function handleLocalRequest(props: HandleLocalRequestProps): Promise<Response> {
  const url = new URL(props.request.url);
  if (!url.pathname.startsWith(localPrefix)) return handleRequest(props);

  const rest = url.pathname.slice(localPrefix.length);
  const separator = rest.indexOf("/");
  const session = separator === -1 ? rest : rest.slice(0, separator);
  const key = separator === -1 ? "" : rest.slice(separator);
  if (!sessionPattern.test(session) || !hasServedExtension(key)) {
    return textResponse(404, "Not Found");
  }

  const rewritten = new URL(props.request.url);
  rewritten.pathname = key;
  try {
    const response = await handleRequest({
      ...props,
      request: new Request(rewritten, props.request),
      source: props.createLocalSource(session),
    });
    return noStore(response);
  } catch (error) {
    if (error instanceof LocalSourceError) return localErrorResponse(error, props.config);
    throw error;
  }
}

function hasServedExtension(path: string): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 && servedExtensions.has(name.slice(dot + 1).toLowerCase());
}

function noStore(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function localErrorResponse(error: LocalSourceError, config: ImageOptimizerConfig): Response {
  if (error.code === "not_connected") {
    return textResponse(
      503,
      "Local image client is not connected. Run: bunx @beesolve/image-optimizer-local serve --stack <stack> --folder <dir>",
    );
  }
  if (error.code === "timeout")
    return textResponse(504, "Local image client did not answer in time");
  if (error.code === "too_large") {
    return textResponse(422, sourceBytesMessage(config.maxSourceBytes));
  }
  return textResponse(502, `Local image client failed: ${error.message}`);
}
