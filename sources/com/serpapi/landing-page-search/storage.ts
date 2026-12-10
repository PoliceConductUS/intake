import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { required } from "./providers.js";

export type Stored<T> = { value: T; etag: string };
export interface NewsStorage {
  readJson<T>(key: string): Promise<Stored<T> | null>;
  writeJson(
    key: string,
    value: unknown,
    previousEtag: string | null,
  ): Promise<boolean>;
  readOriginal(releaseId: string, path: string): Promise<string>;
  readPageEtag(releaseId: string, path: string): Promise<string>;
  /** Replaces the page in place. S3 keeps the built page as an earlier version. */
  writePage(
    releaseId: string,
    path: string,
    html: string,
    previousEtag: string,
  ): Promise<boolean>;
  makeVisible(releaseId: string, path: string): Promise<void>;
}
export function pageKey(id: string, kind: "page" | "data", path: string) {
  if (
    !id ||
    id === "." ||
    id === ".." ||
    /[\\/]/.test(id) ||
    Array.from(id).some(
      (character) =>
        character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    ) ||
    !path.startsWith("/") ||
    !path.endsWith("/") ||
    new URL(path, "https://local.invalid").pathname !== path ||
    path.startsWith("//") ||
    /[?#\\]/.test(path)
  )
    throw new Error("Invalid release or canonical page path");
  return kind === "data"
    ? `builds/${id}/data${path}index.json`
    : `${id}${path}index.html`;
}
/** Metadata that names the S3 version holding the page the build wrote. */
const ORIGINAL = "original-version-id";
type Page = {
  etag: string;
  originalVersion: string;
  cacheControl: string;
  metadata: Record<string, string>;
};
const run = promisify(execFile);
async function aws(args: string[]) {
  const { stdout } = await run(
    "aws",
    [...args, "--output", "json", "--no-cli-pager"],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  return stdout.trim() ? JSON.parse(stdout) : {};
}
async function withFile<T>(callback: (path: string) => Promise<T>) {
  const dir = await mkdtemp(join(tmpdir(), "news-storage-"));
  try {
    return await callback(join(dir, "body"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
function awsError(error: unknown, codes: string[]) {
  const stderr = (error as { stderr?: string }).stderr ?? "";
  return codes.some((code) => stderr.includes("(" + code + ")"));
}
export function createNewsStorage(): NewsStorage {
  const privateBucket = required("NEWS_PRIVATE_BUCKET", process.env),
    siteBucket = required("NEWS_SITE_BUCKET", process.env);
  async function get(bucket: string, key: string, version?: string) {
    return withFile(async (file) => {
      try {
        const meta = await aws([
          "s3api",
          "get-object",
          "--bucket",
          bucket,
          "--key",
          key,
          ...(version === undefined ? [] : ["--version-id", version]),
          file,
        ]);
        return { value: await readFile(file, "utf8"), etag: String(meta.ETag) };
      } catch (error) {
        if (awsError(error, ["NoSuchKey", "404"])) return null;
        throw error;
      }
    });
  }
  async function put(
    bucket: string,
    key: string,
    value: string,
    type: string,
    etag: string | null,
    options: string[] = [],
  ) {
    return withFile(async (file) => {
      await writeFile(file, value);
      try {
        await aws([
          "s3api",
          "put-object",
          "--bucket",
          bucket,
          "--key",
          key,
          "--content-type",
          type,
          "--body",
          file,
          ...options,
          ...(etag === null ? ["--if-none-match", "*"] : ["--if-match", etag]),
        ]);
        return true;
      } catch (error) {
        if (
          awsError(error, [
            "PreconditionFailed",
            "ConditionalRequestConflict",
            "409",
            "412",
          ])
        )
          return false;
        throw error;
      }
    });
  }
  async function headPage(id: string, path: string): Promise<Page> {
    const key = pageKey(id, "page", path);
    let head;
    try {
      head = await aws([
        "s3api",
        "head-object",
        "--bucket",
        siteBucket,
        "--key",
        key,
      ]);
    } catch (error) {
      if (awsError(error, ["404", "NotFound"]))
        throw new Error("Missing release page: " + key);
      throw error;
    }
    const metadata: Record<string, string> = head.Metadata ?? {};
    if (metadata["redirect-location"])
      throw new Error("Release path is a redirect: " + key);
    const originalVersion = metadata[ORIGINAL] ?? head.VersionId;
    if (!originalVersion || originalVersion === "null")
      throw new Error("Site bucket keeps no versions: " + siteBucket);
    return {
      etag: String(head.ETag),
      originalVersion,
      cacheControl: head.CacheControl ?? "no-cache",
      metadata,
    };
  }
  return {
    async readJson<T>(key: string) {
      const object = await get(privateBucket, key);
      return object
        ? { etag: object.etag, value: JSON.parse(object.value) as T }
        : null;
    },
    async writeJson(key, value, etag) {
      return put(
        privateBucket,
        key,
        JSON.stringify(value),
        "application/json",
        etag,
      );
    },
    async readOriginal(id, path) {
      const { originalVersion } = await headPage(id, path);
      const object = await get(
        siteBucket,
        pageKey(id, "page", path),
        originalVersion,
      );
      if (!object) throw new Error("Missing release original: " + path);
      return object.value;
    },
    async readPageEtag(id, path) {
      return (await headPage(id, path)).etag;
    },
    async writePage(id, path, html, etag) {
      const page = await headPage(id, path);
      if (page.etag !== etag) return false;
      return put(
        siteBucket,
        pageKey(id, "page", path),
        html,
        "text/html; charset=utf-8",
        etag,
        [
          "--cache-control",
          page.cacheControl,
          "--metadata",
          JSON.stringify({
            ...page.metadata,
            [ORIGINAL]: page.originalVersion,
          }),
        ],
      );
    },
    async makeVisible(releaseId, path) {
      const invalidationId = await withFile(async (file) => {
        const meta = await aws([
          "lambda",
          "invoke",
          "--function-name",
          required("NEWS_RELEASE_FUNCTION", process.env),
          "--cli-binary-format",
          "raw-in-base64-out",
          "--payload",
          JSON.stringify({ operation: "publish-page", releaseId, path }),
          file,
        ]);
        const result = JSON.parse(await readFile(file, "utf8"));
        if (meta.FunctionError || typeof result.invalidationId !== "string")
          throw new Error(
            "Release publication failed: " + JSON.stringify(result),
          );
        return result.invalidationId;
      });
      await aws([
        "cloudfront",
        "wait",
        "invalidation-completed",
        "--distribution-id",
        required("NEWS_DISTRIBUTION_ID", process.env),
        "--id",
        invalidationId,
      ]);
    },
  };
}
