export const defaultInlineContentTypes: ReadonlyArray<string> = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "application/pdf",
  "video/mp4",
  "video/webm",
  "audio/mpeg",
  "audio/mp4",
  "audio/ogg",
  "audio/wav",
  "audio/webm",
  "audio/aac",
  "audio/flac",
  "video/ogg",
  "video/quicktime",
];

const contentTypePattern = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/;

const extensions: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
  "image/svg+xml": "svg",
  "image/heic": "heic",
  "image/tiff": "tiff",
  "image/bmp": "bmp",
  "application/pdf": "pdf",
  "application/zip": "zip",
  "application/json": "json",
  "application/gzip": "gz",
  "application/xml": "xml",
  "text/plain": "txt",
  "text/csv": "csv",
  "text/html": "html",
  "text/markdown": "md",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "video/ogg": "ogv",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/webm": "weba",
  "audio/aac": "aac",
  "audio/flac": "flac",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
};

/** Lowercases, strips parameters (`; charset=utf-8`) and validates the `type/subtype` shape. */
export function normalizeContentType(contentType: string): string {
  const normalized = (contentType.split(";")[0] ?? "").trim().toLowerCase();
  if (!contentTypePattern.test(normalized)) {
    throw new Error(`Invalid content type: ${JSON.stringify(contentType)}`);
  }
  return normalized;
}

/** Extension for a normalized content type, `undefined` when the type is not in the built-in table. */
export function extensionForContentType(contentType: string): string | undefined {
  return extensions[contentType];
}

export function matchesContentType(props: {
  contentType: string;
  patterns: ReadonlyArray<string>;
}): boolean {
  return props.patterns.some((pattern) => {
    const normalizedPattern = pattern.trim().toLowerCase();
    if (normalizedPattern.endsWith("/*")) {
      return props.contentType.startsWith(normalizedPattern.slice(0, -1));
    }
    return props.contentType === normalizedPattern;
  });
}

export function assertContentTypeAllowed(props: {
  contentType: string;
  allowedContentTypes?: ReadonlyArray<string> | undefined;
}): void {
  if (props.allowedContentTypes == null) return;
  if (matchesContentType({ contentType: props.contentType, patterns: props.allowedContentTypes })) {
    return;
  }
  throw new Error(`Content type not allowed: ${props.contentType}`);
}
