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
    vi.stubEnv("NEWS_SITE_BUCKET", "site");
    expect(() => createNewsStorage()).toThrow(
      "NEWS_PRIVATE_BUCKET is required",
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
  // A versioned bucket with one file, behind the same AWS CLI calls.
  const FAKE = `#!/usr/bin/env node
const fs = require("node:fs");
const state = process.env.FAKE_S3;
const args = process.argv.slice(2);
const option = (name) => args[args.indexOf(name) + 1];
const fail = (code) => { process.stderr.write("An error occurred (" + code + ")"); process.exit(254); };
const versions = JSON.parse(fs.readFileSync(state, "utf8"));
const latest = versions.at(-1);
if (args[1] === "head-object") {
  if (!latest || latest.key !== option("--key")) fail("404");
  const { body, key, ...head } = latest;
  console.log(JSON.stringify(head));
} else if (args[1] === "get-object") {
  const found = versions.find((v) => v.VersionId === option("--version-id"));
  if (!found) fail("NoSuchKey");
  fs.writeFileSync(args[args.indexOf("--version-id") + 2], found.body);
  console.log(JSON.stringify({ ETag: found.ETag }));
} else if (args[1] === "put-object") {
  if (option("--if-match") !== latest.ETag) fail("PreconditionFailed");
  const n = versions.length + 1;
  versions.push({ key: option("--key"), ETag: "e" + n, VersionId: "v" + n, CacheControl: option("--cache-control"), Metadata: JSON.parse(option("--metadata")), body: fs.readFileSync(option("--body"), "utf8") });
  fs.writeFileSync(state, JSON.stringify(versions));
  console.log("{}");
}
`;
  const path = "/personnel/example/";
  const built = {
    key: "r1/personnel/example/index.html",
    ETag: "e1",
    VersionId: "v1",
    CacheControl: "no-cache",
    Metadata: { "build-commit": "r1" },
    body: "built",
  };
  const state = () =>
    JSON.parse(
      readFileSync(join(dir, "state.json"), "utf8"),
    ) as (typeof built)[];
  function bucket(...versions: object[]) {
    dir = mkdtempSync(join(tmpdir(), "news-storage-test-"));
    writeFileSync(join(dir, "aws"), FAKE, { mode: 0o755 });
    writeFileSync(join(dir, "state.json"), JSON.stringify(versions));
    vi.stubEnv("PATH", dir + delimiter + process.env.PATH);
    vi.stubEnv("FAKE_S3", join(dir, "state.json"));
    vi.stubEnv("NEWS_PRIVATE_BUCKET", "private");
    vi.stubEnv("NEWS_SITE_BUCKET", "site");
    return createNewsStorage();
  }
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  it("keeps the built page readable through every update", async () => {
    const storage = bucket(built);
    for (const html of ["first", "second"]) {
      const etag = await storage.readPageEtag("r1", path);
      expect(await storage.writePage("r1", path, html, etag)).toBe(true);
      expect(await storage.readOriginal("r1", path)).toBe("built");
    }
    expect(state().at(-1)).toMatchObject({
      key: built.key,
      body: "second",
      CacheControl: "no-cache",
      Metadata: { "build-commit": "r1", "original-version-id": "v1" },
    });
  });
  it("refuses a write over a page that changed", async () => {
    const storage = bucket(built);
    expect(await storage.writePage("r1", path, "late", "e0")).toBe(false);
    expect(state()).toHaveLength(1);
  });
  it("reads the new built page after a rebuild replaced an update", async () => {
    const storage = bucket(built, {
      ...built,
      VersionId: "v2",
      body: "rebuilt",
    });
    expect(await storage.readOriginal("r1", path)).toBe("rebuilt");
  });
  it.each([
    ["has no page", [], "Missing release page"],
    [
      "is a redirect",
      [{ ...built, Metadata: { "redirect-location": "/new/" } }],
      "Release path is a redirect",
    ],
    [
      "is in a bucket without versions",
      [{ ...built, VersionId: "null" }],
      "Site bucket keeps no versions",
    ],
  ])("stops when the path %s", async (_label, versions, message) => {
    const storage = bucket(...versions);
    await expect(storage.readPageEtag("r1", path)).rejects.toThrow(message);
  });
});
