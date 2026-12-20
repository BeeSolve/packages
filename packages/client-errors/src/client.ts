export interface ReportClientErrorsProps {
  /** Endpoint path or absolute URL. Must match the construct's `reportPath`. @default "/report-error" */
  readonly endpoint?: string;
  /** Free form version string stored with each report. */
  readonly release?: string;
  /** Max reports sent per page load. @default 10 */
  readonly maxReportsPerPage?: number;
  /** Return false to drop an error (extension noise, expected errors). */
  readonly filter?: (error: unknown) => boolean;
}

interface Config {
  readonly endpoint: string;
  readonly release: string | undefined;
  readonly maxReportsPerPage: number;
  readonly filter: ((error: unknown) => boolean) | undefined;
}

type Source = "window" | "unhandledrejection" | "manual";

const limits = {
  message: 1000,
  stack: 4000,
  url: 500,
  release: 100,
  viewport: 30,
  language: 35,
};

let config: Config | undefined;
let unregister: (() => void) | undefined;
let sent = 0;
const seen = new Set<string>();

/** Registers window `error` and `unhandledrejection` listeners. Idempotent. Returns an unregister function. */
export function reportClientErrors(props: ReportClientErrorsProps = {}): () => void {
  if (unregister != null) return unregister;

  config = {
    endpoint: props.endpoint ?? "/report-error",
    release: props.release,
    maxReportsPerPage: props.maxReportsPerPage ?? 10,
    filter: props.filter,
  };

  const onError = (event: ErrorEvent): void => {
    if (event.error == null && event.message === "Script error.") return;
    send("window", event.error ?? event.message);
  };
  const onRejection = (event: PromiseRejectionEvent): void => {
    send("unhandledrejection", event.reason);
  };
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);

  const current = (): void => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
    config = undefined;
    unregister = undefined;
  };
  unregister = current;

  return current;
}

/** Manual report for React error boundaries or SvelteKit `handleError`. Uses the config from `reportClientErrors`. */
export function reportError(error: unknown): void {
  send("manual", error);
}

function send(source: Source, error: unknown): void {
  try {
    if (config == null || sent >= config.maxReportsPerPage) return;
    if (config.filter != null && !config.filter(error)) return;

    const message = describeError(error);
    const stack = error instanceof Error ? error.stack : undefined;
    const key = `${message}\n${stack ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    sent += 1;

    const body = {
      source,
      message: message.slice(0, limits.message),
      stack: stack?.slice(0, limits.stack),
      url: location.href.slice(0, limits.url),
      release: config.release?.slice(0, limits.release),
      clientTime: Date.now(),
      viewport: `${window.innerWidth}x${window.innerHeight}`.slice(0, limits.viewport),
      language: navigator.language?.slice(0, limits.language),
    };

    fetch(config.endpoint, {
      method: "POST",
      credentials: "same-origin",
      keepalive: true,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => undefined);
  } catch {
    return;
  }
}

function describeError(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  if (typeof error !== "object" || error == null) return String(error);

  const status = "status" in error && typeof error.status === "number" ? error.status : undefined;
  const body = "body" in error ? error.body : undefined;
  const bodyMessage =
    typeof body === "object" && body != null && "message" in body
      ? String(body.message)
      : undefined;
  if (status != null) return `HttpError ${status}: ${bodyMessage ?? ""}`.trim();

  try {
    return JSON.stringify(error);
  } catch {
    return Object.prototype.toString.call(error);
  }
}
