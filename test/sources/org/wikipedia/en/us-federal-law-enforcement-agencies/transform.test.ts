import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { stringify as stringifyYaml } from "yaml";
import { afterEach, describe, it, expect } from "vitest";
import { transform } from "../../../../../../sources/org/wikipedia/en/us-federal-law-enforcement-agencies/transform.js";
import { readXlsx } from "../../../../../../src/cli/transform/read-xlsx.js";
import { FederalAgencySpec } from "../../../../../../src/shared/io/index.js";

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true })));
});

const orgs = {
  agencies: [
    { slug: "fbi", name: "Federal Bureau of Investigation (FBI)" },
    { slug: "dea", name: "Drug Enforcement Administration (DEA)" },
  ],
};

async function runWithState(
  orgsFile: unknown = orgs,
  extraFiles: Record<string, unknown> = {},
) {
  const dir = await mkdtemp(path.join(tmpdir(), "federal-le-"));
  tempDirs.push(dir);
  await writeFile(
    path.join(dir, "federal-agencies.yaml"),
    stringifyYaml(orgsFile),
  );
  for (const [file, contents] of Object.entries(extraFiles))
    await writeFile(path.join(dir, file), stringifyYaml(contents));
  return transform({
    paths: [],
    readXlsx,
    state: dir,
    emit: async () => {},
    logger: { info: () => {} },
  });
}

describe("org/wikipedia/en/us-federal-law-enforcement-agencies run", () => {
  it("emits only federal agencies", async () => {
    const manifest = await runWithState();
    expect(manifest.artifacts.map((a) => a.kind)).toEqual(["FederalAgencies"]);
    const [{ records }] = manifest.artifacts;
    expect(Object.keys(records).sort()).toEqual(["dea", "fbi"]);
    expect(records.fbi.spec).toEqual({
      name: "Federal Bureau of Investigation (FBI)",
      slug: "fbi",
    });
  });

  it("ignores an offices.yaml left in state", async () => {
    const manifest = await runWithState(orgs, {
      "offices.yaml": {
        offices: [{ federal_agency: "fbi", slug: "fbi-hq", name: "FBI HQ" }],
      },
    });
    expect(manifest.artifacts.map((a) => a.kind)).toEqual(["FederalAgencies"]);
    expect(manifest.accounting.map((entry) => entry.input)).toEqual([
      "federal-agencies.yaml",
    ]);
  });

  it("emits records that satisfy the generated spec", async () => {
    const manifest = await runWithState();
    for (const record of Object.values(manifest.artifacts[0].records))
      expect(FederalAgencySpec.parse(record.spec)).toBeTruthy();
  });

  it("accounts for every agency it reads", async () => {
    const manifest = await runWithState();
    expect(manifest.accounting).toEqual([
      {
        input: "federal-agencies.yaml",
        read: 2,
        emitted: 2,
        reported: 0,
        notSelected: {},
      },
    ]);
  });

  it("throws for a repeated agency slug", async () => {
    await expect(
      runWithState({
        agencies: [...orgs.agencies, { slug: "fbi", name: "Other" }],
      }),
    ).rejects.toThrow(
      "org/wikipedia/en/us-federal-law-enforcement-agencies: federal-agencies.yaml repeats slug fbi",
    );
  });
});
