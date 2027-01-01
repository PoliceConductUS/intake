import { execFile } from "node:child_process";
import { glob, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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
  /** Visits every page of a release whose path starts with `prefix`. */
  eachPage(
    releaseId: string,
    prefix: string,
    visit: (path: string, html: string) => void,
  ): Promise<void>;
  /** The page as the website serves it now. */
  readPage(releaseId: string, path: string): Promise<Stored<string>>;
  /** Replaces the page unless it changed since it was read. */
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
  // The job's private files sit below one prefix of the private bucket.
  const privateBucket = required("NEWS_PRIVATE_BUCKET", process.env),
    privatePrefix = required("NEWS_PRIVATE_PREFIX", process.env),
    siteBucket = required("NEWS_SITE_BUCKET", process.env);
  async function get(bucket: string, key: string) {
    return withFile(async (file) => {
      try {
        const meta = await aws([
          "s3api",
          "get-object",
          "--bucket",
          bucket,
          "--key",
          key,
          file,
        ]);
        return {
          value: await readFile(file, "utf8"),
          etag: String(meta.ETag),
          redirect: Boolean(meta.Metadata?.["redirect-location"]),
        };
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
  return {
    async readJson<T>(key: string) {
      const object = await get(privateBucket, privatePrefix + key);
      return object
        ? { etag: object.etag, value: JSON.parse(object.value) as T }
        : null;
    },
    async writeJson(key, value, etag) {
      return put(
        privateBucket,
        privatePrefix + key,
        JSON.stringify(value),
        "application/json",
        etag,
      );
    },
    async eachPage(id, prefix, visit) {
      const key = pageKey(id, "page", prefix);
      const dir = await mkdtemp(join(tmpdir(), "news-pages-"));
      try {
        await run("aws", [
          "s3",
          "sync",
          `s3://${siteBucket}/${dirname(key)}/`,
          dir,
          "--exclude",
          "*",
          "--include",
          "*index.html",
          "--only-show-errors",
        ]);
        for await (const file of glob("**/index.html", { cwd: dir })) {
          const html = await readFile(join(dir, file), "utf8");
          // A redirect is an empty file at its old path.
          if (html) visit(prefix + file.slice(0, -"index.html".length), html);
        }
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    async readPage(id, path) {
      const key = pageKey(id, "page", path);
      const object = await get(siteBucket, key);
      if (!object) throw new Error("Missing release page: " + key);
      if (object.redirect)
        throw new Error("Release path is a redirect: " + key);
      return { value: object.value, etag: object.etag };
    },
    async writePage(id, path, html, etag) {
      return put(
        siteBucket,
        pageKey(id, "page", path),
        html,
        "text/html; charset=utf-8",
        etag,
        ["--cache-control", "no-cache"],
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
