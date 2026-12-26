import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";

const renames: { from: string; to: string }[] = [];
let failRename = false;

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    rename: async (from: string, to: string) => {
      renames.push({ from, to });
      if (failRename) throw new Error("rename failed");
      return actual.rename(from, to);
    },
  };
});

const { INTAKE_API_VERSION } =
  await import("../../../src/shared/io/import-types.js");
const { ResolvedProperty } =
  await import("../../../src/cli/state/resolved-property/ResolvedProperty.js");

function envelope(value: string) {
  return ResolvedProperty.new({
    metadata: { name: "example:Agency:agency-1:slug", namespace: "intake" },
    spec: {
      subject: {
        apiVersion: INTAKE_API_VERSION,
        kind: "Agency",
        name: "agency-1",
      },
      targetProperty: "slug",
      entries: [{ value }],
    },
  });
}

describe("ResolvedProperty.write", () => {
  beforeEach(() => {
    renames.length = 0;
    failRename = false;
  });

  test("a failed rename leaves the earlier envelope whole", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "intake-rp-write-"));
    const { path: filePath } = await ResolvedProperty.write(
      directory,
      envelope("first"),
    );
    const earlier = await readFile(filePath, "utf8");

    failRename = true;
    await expect(
      ResolvedProperty.write(directory, envelope("second")),
    ).rejects.toThrow("rename failed");

    expect(await readFile(filePath, "utf8")).toBe(earlier);
    expect((await ResolvedProperty.read(filePath)).spec.entries[0].value).toBe(
      "first",
    );
    expect(await readdir(directory)).toEqual([path.basename(filePath)]);
  });

  test("two writers never share a temporary name", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "intake-rp-write-"));

    const [{ path: filePath }] = await Promise.all([
      ResolvedProperty.write(directory, envelope("one")),
      ResolvedProperty.write(directory, envelope("one")),
    ]);

    expect(renames).toHaveLength(2);
    expect(renames.every((entry) => entry.to === filePath)).toBe(true);
    expect(renames[0].from).not.toBe(renames[1].from);
    for (const { from } of renames)
      expect(path.basename(from)).toMatch(
        new RegExp(
          `^${path.basename(filePath).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.${process.pid}\\.[a-z0-9]+\\.tmp$`,
        ),
      );
    expect(await readdir(directory)).toEqual([path.basename(filePath)]);
  });
});
