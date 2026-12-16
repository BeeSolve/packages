import { realpath, stat } from "node:fs/promises";
import { extname, join, sep } from "node:path";

const contentTypes: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

export interface ResolveLocalPathProps {
  folder: string;
  /** Key from the request, relative to `folder`. */
  path: string;
}

export type ResolvedLocalPath =
  | { status: "ok"; file: string; contentType: string; size: number; mtimeMs: number }
  | { status: "missing" }
  | { status: "rejected" };

/**
 * Maps the key of a request to an image file inside `folder`. Anything that is not a plain
 * relative path to a jpg, jpeg, png, webp or gif file whose real location (after following
 * symlinks) stays inside the real folder is `rejected`.
 */
export async function resolveLocalPath(props: ResolveLocalPathProps): Promise<ResolvedLocalPath> {
  const { path } = props;
  if (path === "" || path.includes("\0") || path.includes("\\") || path.startsWith("/")) {
    return { status: "rejected" };
  }
  if (path.split("/").some((segment) => segment === "..")) return { status: "rejected" };

  const contentType = contentTypes[extname(path).toLowerCase()];
  if (contentType == null) return { status: "rejected" };

  const folder = await realpath(props.folder);
  const file = await realpathOrUndefined(join(folder, path));
  if (file == null) return { status: "missing" };
  if (!file.startsWith(folder + sep)) return { status: "rejected" };

  const info = await stat(file);
  if (!info.isFile()) return { status: "missing" };
  return { status: "ok", file, contentType, size: info.size, mtimeMs: info.mtimeMs };
}

async function realpathOrUndefined(path: string): Promise<string | undefined> {
  try {
    return await realpath(path);
  } catch (error) {
    if (isErrorWithCode(error) && (error.code === "ENOENT" || error.code === "ENOTDIR")) {
      return undefined;
    }
    throw error;
  }
}

function isErrorWithCode(error: unknown): error is { code: string } {
  return typeof error === "object" && error != null && "code" in error;
}
