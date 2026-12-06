import * as v from "valibot";

const notFoundNames: ReadonlyArray<string> = ["NotFound", "NoSuchKey"];

const s3ErrorSchema = v.object({
  name: v.optional(v.string()),
  $metadata: v.optional(v.object({ httpStatusCode: v.optional(v.number()) })),
});

export function isNotFound(error: unknown): boolean {
  const parsed = v.safeParse(s3ErrorSchema, error);
  if (!parsed.success) return false;
  if (parsed.output.name != null && notFoundNames.includes(parsed.output.name)) return true;
  return parsed.output.$metadata?.httpStatusCode === 404;
}

export function isPreconditionFailed(error: unknown): boolean {
  const parsed = v.safeParse(s3ErrorSchema, error);
  if (!parsed.success) return false;
  return parsed.output.$metadata?.httpStatusCode === 412;
}
