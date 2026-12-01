export const maxExpiresInSeconds = 604800;

const minimumExpiresInSeconds = 60;
const unknownSizeExpiresInSeconds = 3600;
const assumedBytesPerSecond = 1024 * 1024;

/**
 * Default URL lifetime of a single PUT. The URL must outlive the whole transfer, so with a known
 * `size` it assumes 1 MiB/s (minimum 60 s, maximum 604800 s), without `size` it is 3600 s.
 */
export function defaultUploadExpiry(props: { size?: number | undefined }): number {
  if (props.size == null) return unknownSizeExpiresInSeconds;
  const seconds = Math.ceil(props.size / assumedBytesPerSecond);
  return Math.min(maxExpiresInSeconds, Math.max(minimumExpiresInSeconds, seconds));
}
