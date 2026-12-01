const maxFilenameLength = 255;
const extensionPattern = /^[a-z0-9]{1,10}$/;

/** Removes control characters, quotes and path separators, caps the length at 255, empty becomes `file`. */
export function sanitizeFilename(filename: string): string {
  const cleaned = filename
    // oxlint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f"\\/]/g, "")
    .replace(/\u2028|\u2029/g, "")
    .trim();
  const capped = cleaned.slice(0, maxFilenameLength).toWellFormed().trim();
  if (capped === "" || capped === "." || capped === "..") return "file";
  return capped;
}

/** RFC 6266 `Content-Disposition` with an ASCII fallback and a percent-encoded UTF-8 `filename*`. */
export function contentDisposition(props: { filename: string; inline: boolean }): string {
  const filename = sanitizeFilename(props.filename);
  const fallback = filename.replace(/[^\x20-\x7e]/g, "_").replace(/%/g, "_");
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  const disposition = props.inline ? "inline" : "attachment";
  return `${disposition}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

/** Lowercase extension of the filename when it matches `^[a-z0-9]{1,10}$`, otherwise `undefined`. */
export function extensionFromFilename(filename: string): string | undefined {
  const base = sanitizeFilename(filename);
  const dotIndex = base.lastIndexOf(".");
  if (dotIndex <= 0) return undefined;
  const extension = base.slice(dotIndex + 1).toLowerCase();
  return extensionPattern.test(extension) ? extension : undefined;
}
