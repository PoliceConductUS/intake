import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createNewsStorage,
  pageKey,
} from "../../../../../sources/com/serpapi/landing-page-search/storage.js";

describe("storage environment", () => {
  afterEach(() => vi.unstubAllEnvs());
  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["blank", "   "],
  ])("requires a bucket name that is not %s", (_label, value) => {
    vi.stubEnv("NEWS_PRIVATE_BUCKET", value);
    vi.stubEnv("NEWS_PRIVATE_PREFIX", "production/daily-search/");
    vi.stubEnv("NEWS_SITE_BUCKET", "site");
    expect(() => createNewsStorage()).toThrow(
      "NEWS_PRIVATE_BUCKET is required",
    );
  });
  it("requires the prefix of its private files", () => {
    vi.stubEnv("NEWS_PRIVATE_BUCKET", "private");
    vi.stubEnv("NEWS_SITE_BUCKET", "site");
    expect(() => createNewsStorage()).toThrow(
      "NEWS_PRIVATE_PREFIX is required",
    );
  });
});

describe("deployment folder paths", () => {
  it("writes pages where the website serves them and keeps data private", () => {
    expect(pageKey("prod-temp", "page", "/personnel/example/")).toBe(
      "prod-temp/personnel/example/index.html",
    );
    expect(pageKey("prod-temp", "data", "/personnel/example/")).toBe(
      "builds/prod-temp/data/personnel/example/index.json",
    );
    expect(pageKey("release 1", "page", "/")).toBe("release 1/index.html");
  });
  it.each(["", ".", "..", "../prod", "a/b", "a\\b", "a\n"])(
    "rejects unsafe folder %j",
    (folder) => {
      expect(() => pageKey(folder, "page", "/")).toThrow("Invalid release");
    },
  );
});

describe("replacing a page in place", () => {
  let dir: string;
  // A bucket with one file, behind the same AWS CLI calls.
  const FAKE = `#!/usr/bin/env node
const fs = require("node:fs");
const state = process.env.FAKE_S3;
const args = process.argv.slice(2);
const option = (name) => args[args.indexOf(name) + 1];
const fail = (code) => { process.stderr.write("An error occurred (" + code + ")"); process.exit(254); };
const file = JSON.parse(fs.readFileSync(state, "utf8"));
if (args[0] === "s3" && args[1] === "sync") {
  if (args[2] !== "s3://site/r1/personnel/") fail("NoSuchKey");
  if (args.slice(4, 8).join(" ") !== "--exclude * --include *index.html") fail("Filter");
  for (const [name, body] of [["", "list"], ["example/", "profile"], ["old-name/", ""]]) {
    fs.mkdirSync(args[3] + "/" + name, { recursive: true });
    fs.writeFileSync(args[3] + "/" + name + "index.html", body);
  }
} else if (args[1] === "get-object") {
  if (!file || file.key !== option("--key")) fail("NoSuchKey");
  fs.writeFileSync(args[args.indexOf("--key") + 2], file.body);
  console.log(JSON.stringify({ ETag: file.ETag, Metadata: file.Metadata }));
} else if (args[1] === "put-object") {
  if (option("--if-match") !== file.ETag) fail("PreconditionFailed");
  fs.writeFileSync(state, JSON.stringify({ key: option("--key"), ETag: file.ETag + "+", CacheControl: option("--cache-control"), body: fs.readFileSync(option("--body"), "utf8") }));
  console.log("{}");
}
`;
  const path = "/personnel/example/";
  const built = {
    key: "r1/personnel/example/index.html",
    ETag: "e1",
    body: "built",
  };
  const state = () =>
    JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) as unknown;
  function bucket(file: object | null) {
    dir = mkdtempSync(join(tmpdir(), "news-storage-test-"));
    writeFileSync(join(dir, "aws"), FAKE, { mode: 0o755 });
    writeFileSync(join(dir, "state.json"), JSON.stringify(file));
    vi.stubEnv("PATH", dir + delimiter + process.env.PATH);
    vi.stubEnv("FAKE_S3", join(dir, "state.json"));
    vi.stubEnv("NEWS_PRIVATE_BUCKET", "private");
    vi.stubEnv("NEWS_PRIVATE_PREFIX", "production/daily-search/");
    vi.stubEnv("NEWS_SITE_BUCKET", "site");
    return createNewsStorage();
  }
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  it("reads back the latest page after each update", async () => {
    const storage = bucket(built);
    for (const [before, after] of [
      ["built", "first"],
      ["first", "second"],
    ]) {
      const page = await storage.readPage("r1", path);
      expect(page.value).toBe(before);
      expect(await storage.writePage("r1", path, after!, page.etag)).toBe(true);
    }
    expect(state()).toMatchObject({
      key: built.key,
      body: "second",
      CacheControl: "no-cache",
    });
  });
  it("keeps its private files below the prefix", async () => {
    const key = "production/daily-search/builds/r1/data/roster.json";
    const storage = bucket({ key, ETag: "e1", body: '{"a":1}' });
    const stored = await storage.readJson<{ a: number }>(
      "builds/r1/data/roster.json",
    );
    expect(stored).toEqual({ etag: "e1", value: { a: 1 } });
    expect(
      await storage.writeJson("builds/r1/data/roster.json", { a: 2 }, "e1"),
    ).toBe(true);
    expect(state()).toMatchObject({ key, body: '{"a":2}' });
  });
  it("visits each page under a path and skips redirects", async () => {
    const storage = bucket(null);
    const seen: Record<string, string> = {};
    await storage.eachPage("r1", "/personnel/", (p, html) => {
      seen[p] = html;
    });
    expect(seen).toEqual({
      "/personnel/": "list",
      "/personnel/example/": "profile",
    });
  });
  it("refuses a write over a page that changed", async () => {
    const storage = bucket(built);
    expect(await storage.writePage("r1", path, "late", "e0")).toBe(false);
    expect(state()).toEqual(built);
  });
  it.each([
    ["has no page", null, "Missing release page"],
    [
      "is a redirect",
      { ...built, Metadata: { "redirect-location": "/new/" } },
      "Release path is a redirect",
    ],
  ])("stops when the path %s", async (_label, file, message) => {
    const storage = bucket(file);
    await expect(storage.readPage("r1", path)).rejects.toThrow(message);
  });
});
