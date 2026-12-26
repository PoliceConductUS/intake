import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it, expect, vi } from "vitest";
import { describeKind } from "../../../../../sources/org/policeconduct/manual/entity-model.js";
import {
  appendEntry,
  readLatest,
} from "../../../../../sources/org/policeconduct/manual/chain.js";
import { acquire } from "../../../../../sources/org/policeconduct/manual/acquire.js";
import { source } from "../../../../../sources/org/policeconduct/manual/intake.source.js";
import { unusedServiceClients } from "../../../../shared/services/harness.js";
const { transform, produces } = source;

const prompts: string[] = [];
let answers: string[] = [];
vi.mock("node:readline/promises", () => ({
  createInterface: () => ({
    question: async (prompt: string) => {
      prompts.push(prompt);
      return answers.shift() ?? "";
    },
    close: () => {},
  }),
}));

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true })));
});
async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "manual-"));
  tempDirs.push(dir);
  return dir;
}

describe("describeKind (model-driven, from the shared specs)", () => {
  it("reports LocationPathAlias's identity, fields, and FK target", () => {
    const model = describeKind("LocationPathAlias");
    expect(model.identity).toBe("alias_path");
    const fk = model.fields.find((f) => f.name === "location_path_id");
    // location_path_id is a foreign key to LocationPath — from FK_REFERENCES, not
    // hand-coded.
    expect(fk?.targetKind).toBe("LocationPath");
    expect(model.fields.map((f) => f.name)).toContain("alias_path");
  });
});

describe("manual chain", () => {
  it("dedupes by (kind + identity) so a repeated record updates its value", async () => {
    const state = await tempDir();
    await appendEntry(
      state,
      {
        kind: "LocationPathAlias",
        record: { alias_path: "/a/b/c/", location_path_id: "/wrong/" },
      },
      "alias_path",
    );
    const updated = await appendEntry(
      state,
      {
        kind: "LocationPathAlias",
        record: { alias_path: "/a/b/c/", location_path_id: "/a/b/canonical/" },
      },
      "alias_path",
    );
    expect(updated.entries).toHaveLength(1);
    expect(updated.entries[0].record.location_path_id).toBe("/a/b/canonical/");
    expect(updated.previous).not.toBeNull();
  });
});

describe("acquire -> run (env-driven, non-interactive)", () => {
  it("acquires a licensing authority with a stable source identity and emits its state reference", async () => {
    const state = await tempDir();
    const record = {
      id: "state-licensing-authority-ca",
      name: "Commission on Peace Officer Standards and Training",
      abbreviation: "POST",
      website: "https://post.ca.gov/",
      location_path_id: "ca",
    };
    await acquire({
      clients: unusedServiceClients(),
      sourceDir: state,
      state,
      env: {
        MANUAL_KIND: "LicensingAuthority",
        MANUAL_RECORD: JSON.stringify(record),
      },
      data: {} as never,
    });
    expect((await readLatest(state)).entries).toEqual([
      { kind: "LicensingAuthority", record },
    ]);
    const manifest = await transform({
      paths: [],
      state,
      emit: async () => {},
    } as never);
    expect(manifest.artifacts).toEqual([
      {
        kind: "LicensingAuthorities",
        records: { "state-licensing-authority-ca": { spec: record } },
      },
    ]);
  });

  it("rejects a manual authority without its required state reference", async () => {
    const state = await tempDir();
    await expect(
      acquire({
        clients: unusedServiceClients(),
        sourceDir: state,
        state,
        env: {
          MANUAL_KIND: "LicensingAuthority",
          MANUAL_RECORD: JSON.stringify({ id: "no-state", name: "Authority" }),
        },
        data: {} as never,
      }),
    ).rejects.toThrow(/location_path_id/);
    expect((await readLatest(state)).entries).toEqual([]);
  });

  it("interviews a LocationPathAlias into the chain and emits it as an artifact", async () => {
    const state = await tempDir();
    await acquire({
      clients: unusedServiceClients(),
      sourceDir: await tempDir(),
      state,
      env: {
        MANUAL_KIND: "LocationPathAlias",
        MANUAL_RECORD: JSON.stringify({
          alias_path: "/mn/ramsey-county/st-paul/",
          location_path_id: "/mn/ramsey-county/saint-paul/",
        }),
      },
      data: {} as never,
    });

    expect((await readLatest(state)).entries).toHaveLength(1);

    const manifest = await transform({
      paths: [],
      readXlsx: async () => [],
      state,
      emit: async () => {},
    } as never);
    const [artifact] = manifest.artifacts;
    expect(artifact.kind).toBe("LocationPathAliases");
    // Keyed by the record's identity column (alias_path), from the shared model.
    expect(artifact.records["/mn/ramsey-county/st-paul/"]).toEqual({
      spec: {
        alias_path: "/mn/ramsey-county/st-paul/",
        location_path_id: "/mn/ramsey-county/saint-paul/",
      },
    });
  });

  it("rejects a record whose fields violate the shared spec", async () => {
    const state = await tempDir();
    await expect(
      acquire({
        clients: unusedServiceClients(),
        sourceDir: await tempDir(),
        state,
        env: {
          MANUAL_KIND: "LocationPathAlias",
          // Missing the required location_path_id.
          MANUAL_RECORD: JSON.stringify({ alias_path: "/a/b/c/" }),
        },
        data: {} as never,
      }),
    ).rejects.toThrow();
  });
});

describe("manual review restoration", () => {
  it("rejects an incident timestamp without a timezone before acquiring the report", async () => {
    const state = await tempDir();
    await expect(
      acquire({
        clients: unusedServiceClients(),
        sourceDir: state,
        state,
        env: {
          MANUAL_KIND: "Review",
          MANUAL_RECORD: JSON.stringify({
            id: "report",
            title: "Report title",
            incident_date: "2023-12-04",
          }),
        },
        data: {} as never,
      }),
    ).rejects.toThrow(/timezone/i);
    expect((await readLatest(state)).entries).toEqual([]);
  });

  it("acquires and emits a report and its personnel relationship unchanged", async () => {
    const state = await tempDir();
    const entries = [
      {
        kind: "Review",
        record: {
          id: "published-review",
          title: "Original title",
          description: "Original prose.\n\nSecond paragraph.",
          slug: "original-published-slug",
          incident_date: "2023-12-04T08:00:00Z",
          location_path_id: "place-id",
          latitude: 32.89,
          longitude: -96.96,
        },
      },
      {
        kind: "ReviewPersonnel",
        record: {
          id: "published-link",
          review_id: "published-review",
          agency_personnel_id: "roster-source-id",
        },
      },
    ];
    for (const entry of entries)
      await acquire({
        clients: unusedServiceClients(),
        sourceDir: state,
        state,
        env: {
          MANUAL_KIND: entry.kind,
          MANUAL_RECORD: JSON.stringify(entry.record),
        },
        data: {} as never,
      });
    const manifest = await transform({
      paths: [],
      readXlsx: async () => [],
      state,
      emit: async () => {},
    } as never);
    expect(
      manifest.artifacts.find((a) => a.kind === "Reviews")?.records[
        "published-review"
      ],
    ).toEqual({ spec: entries[0].record });
    expect(
      manifest.artifacts.find((a) => a.kind === "ReviewPersonnel")?.records[
        "published-link"
      ],
    ).toEqual({ spec: entries[1].record });
  });
});

it("declares both coverage artifact kinds emitted from saved manual state", async () => {
  const state = await tempDir();
  const entries = [
    {
      kind: "CoverageLink",
      record: {
        id: "article",
        url: "https://example.com/article",
        normalized_url: "https://example.com/article",
        title: "Article",
      },
    },
    {
      kind: "CoverageLinkAgencyPersonnel",
      record: {
        id: "association",
        coverage_link_id: "article",
        agency_personnel_id: "assignment",
        confidence: "confirmed",
      },
    },
  ];
  for (const entry of entries) await appendEntry(state, entry, "id");
  const manifest = await transform({
    paths: [],
    state,
    emit: async () => {},
  } as never);
  expect(manifest.artifacts).toHaveLength(2);
  expect(manifest.artifacts).toEqual(
    expect.arrayContaining(
      entries.map((entry) => ({
        kind:
          entry.kind === "CoverageLink"
            ? "CoverageLinks"
            : "CoverageLinkAgencyPersonnel",
        records: { [entry.record.id]: { spec: entry.record } },
      })),
    ),
  );
  for (const artifact of manifest.artifacts)
    expect(produces).toContain(artifact.kind);
});

it("acquires coverage articles and emits their existing personnel references unchanged", async () => {
  const state = await tempDir();
  const article = {
    id: "manual-article",
    url: "https://example.org/news/officer-report",
    normalized_url: "https://example.org/news/officer-report",
    title: "Officer report",
    source_name: "Example News",
    published_at: "2026-10-25",
    notes: "Source reports allegations; no finding inferred.",
  };
  const relationship = {
    id: "manual-article-personnel",
    coverage_link_id: "manual-article",
    agency_personnel_id: "existing-roster-source-reference",
    confidence: "confirmed",
    notes:
      "Existing agency personnel identified by the supplied source reference.",
  };
  const entries = [
    { kind: "CoverageLink", record: article },
    { kind: "CoverageLinkAgencyPersonnel", record: relationship },
  ];
  for (const entry of entries)
    await acquire({
      clients: unusedServiceClients(),
      sourceDir: state,
      state,
      env: {
        MANUAL_KIND: entry.kind,
        MANUAL_RECORD: JSON.stringify(entry.record),
      },
      data: {} as never,
    });
  expect((await readLatest(state)).entries).toHaveLength(2);
  expect((await readLatest(state)).entries).toEqual(
    expect.arrayContaining(entries),
  );
  const manifest = await transform({
    state,
    paths: [],
    emit: async () => {},
  } as never);
  expect(
    Object.fromEntries(
      manifest.artifacts.map((artifact) => [artifact.kind, artifact.records]),
    ),
  ).toEqual({
    CoverageLinks: { "manual-article": { spec: article } },
    CoverageLinkAgencyPersonnel: {
      "manual-article-personnel": { spec: relationship },
    },
  });
});

it("creates and updates native annotations through the normal manual chain", async () => {
  const state = await tempDir();
  const record = {
    id: "manual-finding",
    subject_kind: "Agency",
    subject_id: "agency-source-id",
    producer_namespace: "org/policeconduct/manual",
    producer_record_id: "manual-finding",
    source_namespace: "source.provider",
    source_record_id: "record-1",
    type: "warning",
    field: "name",
    value: "Reported agency name",
    message: "Name needs review against the attached source.",
    evidence: [{ ref: "source-page-1" }],
    status: "active",
  };
  for (const status of ["active", "resolved"]) {
    await acquire({
      clients: unusedServiceClients(),
      sourceDir: state,
      state,
      env: {
        MANUAL_KIND: "DataAnnotation",
        MANUAL_RECORD: JSON.stringify({ ...record, status }),
      },
      data: {} as never,
    });
    expect((await readLatest(state)).entries).toEqual([
      { kind: "DataAnnotation", record: { ...record, status } },
    ]);
    const manifest = await transform({
      paths: [],
      state,
      emit: async () => {},
    } as never);
    expect(produces).toContain("DataAnnotations");
    expect(manifest.artifacts).toEqual([
      {
        kind: "DataAnnotations",
        records: { "manual-finding": { spec: { ...record, status } } },
      },
    ]);
  }
});

it("acquires the six income bands and emits them as HouseholdIncomeBands", async () => {
  const state = await tempDir();
  const bands = [
    {
      id: "under-25000",
      label: "Under $25,000",
      lower_limit: 0,
      upper_limit: 25000,
    },
    {
      id: "25000-49999",
      label: "$25,000–$49,999",
      lower_limit: 25000,
      upper_limit: 50000,
    },
    {
      id: "50000-74999",
      label: "$50,000–$74,999",
      lower_limit: 50000,
      upper_limit: 75000,
    },
    {
      id: "75000-99999",
      label: "$75,000–$99,999",
      lower_limit: 75000,
      upper_limit: 100000,
    },
    {
      id: "100000-149999",
      label: "$100,000–$149,999",
      lower_limit: 100000,
      upper_limit: 150000,
    },
    {
      id: "150000-or-more",
      label: "$150,000 or more",
      lower_limit: 150000,
      upper_limit: null,
    },
  ];
  for (const record of bands)
    await acquire({
      clients: unusedServiceClients(),
      sourceDir: state,
      state,
      env: {
        MANUAL_KIND: "HouseholdIncomeBand",
        MANUAL_RECORD: JSON.stringify(record),
      },
      data: {} as never,
    });
  expect(produces).toContain("HouseholdIncomeBands");
  const manifest = await transform({
    paths: [],
    state,
    emit: async () => {},
  } as never);
  expect(manifest.artifacts).toEqual([
    {
      kind: "HouseholdIncomeBands",
      records: Object.fromEntries(
        bands.map((record) => [record.id, { spec: record }]),
      ),
    },
  ]);
});

it("rejects a kind that is not handled before it asks for any field", async () => {
  const state = await tempDir();
  prompts.length = 0;
  answers = ["Agency"];
  await expect(
    acquire({
      clients: unusedServiceClients(),
      sourceDir: state,
      state,
      env: {},
      data: {} as never,
    }),
  ).rejects.toThrow(/kind Agency is not handled/);
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toMatch(/^Kind /);
  expect((await readLatest(state)).entries).toEqual([]);
});

describe("row accounting", () => {
  it("states no rows for an empty chain", async () => {
    const manifest = await transform({
      paths: [],
      state: await tempDir(),
      emit: async () => {},
    } as never);
    expect(manifest.artifacts).toEqual([]);
    expect(manifest.accounting).toEqual([
      {
        input: "manual records",
        read: 0,
        emitted: 0,
        reported: 0,
        notSelected: {},
      },
    ]);
  });

  it("counts every record in the chain as read and emitted", async () => {
    const state = await tempDir();
    await appendEntry(
      state,
      { kind: "CoverageLink", record: { id: "one", url: "https://a.example" } },
      "id",
    );
    await appendEntry(
      state,
      { kind: "CoverageLink", record: { id: "two", url: "https://b.example" } },
      "id",
    );
    await appendEntry(
      state,
      {
        kind: "LocationPathAlias",
        record: { alias_path: "/a/b/", location_path_id: "/a/c/" },
      },
      "alias_path",
    );
    const manifest = await transform({
      paths: [],
      state,
      emit: async () => {},
    } as never);
    expect(manifest.accounting).toEqual([
      {
        input: "manual records",
        read: 3,
        emitted: 3,
        reported: 0,
        notSelected: {},
      },
    ]);
  });
});
