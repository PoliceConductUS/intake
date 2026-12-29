import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createEmitSink } from "../../../src/cli/transform/emit-sink.js";
import { transformSource } from "../../../src/cli/transform/index.js";
import {
  type EmittedRecords,
  type SourceManifest,
} from "../../../src/cli/transform/source-transform.js";
import {
  appendExcludedRecord,
  loadExcludedRecords,
} from "../../../src/shared/io/excluded-records.js";

let state: string;
beforeEach(async () => {
  state = await mkdtemp(path.join(tmpdir(), "exclude-links-"));
});
afterEach(async () => {
  await rm(state, { recursive: true, force: true });
});

const links = (parent: string, records: [string, string][]): EmittedRecords =>
  Object.fromEntries(
    records.map(([record, officer]) => [
      `${record}|${officer}`,
      { spec: { [parent]: record, agency_personnel_id: officer } },
    ]),
  );

it.each([
  [
    "CivilCasePersonnel",
    "case-1|officer-1",
    ["case-1|officer-2", "case-2|officer-1"],
    ["case-1", "case-2"],
    ["review-1|officer-1"],
  ],
  [
    "CivilCase",
    "case-1",
    ["case-2|officer-1"],
    ["case-2"],
    ["review-1|officer-1"],
  ],
  [
    "ReviewPersonnel",
    "review-1|officer-1",
    ["case-1|officer-1", "case-1|officer-2", "case-2|officer-1"],
    ["case-1", "case-2"],
    [],
  ],
  [
    "CivilCase",
    "case-9",
    ["case-1|officer-1", "case-1|officer-2", "case-2|officer-1"],
    ["case-1", "case-2"],
    ["review-1|officer-1"],
  ],
])(
  "leaves out %s %s when no licensing authority names the source",
  async (kind, key, caseLinks, cases, reviewLinks) => {
    await appendExcludedRecord(state, { kind, key, reason: "wrong person" });
    const logs: string[] = [];
    let written: SourceManifest | undefined;
    const result = await transformSource("test/links", ["input"], {}, {
      beginCompletion: async () => {},
      complete: async () => {},
      sourcesRoot: state,
      env: {},
      produces: [
        "CivilCases",
        "CivilCasePersonnel",
        "Reviews",
        "ReviewPersonnel",
      ],
      loadSourceModule: async () => async () => ({
        accounting: [],
        artifacts: [
          {
            kind: "CivilCases",
            records: { "case-1": { spec: {} }, "case-2": { spec: {} } },
          },
          {
            kind: "CivilCasePersonnel",
            records: links("civil_case_id", [
              ["case-1", "officer-1"],
              ["case-1", "officer-2"],
              ["case-2", "officer-1"],
            ]),
          },
          { kind: "Reviews", records: { "review-1": { spec: {} } } },
          {
            kind: "ReviewPersonnel",
            records: links("review_id", [["review-1", "officer-1"]]),
          },
        ],
      }),
      readXlsx: async () => [],
      state,
      digest: async () => "digest",
      makeWorkspace: async () => ({
        outputDirectory: state,
        commandId: "command",
        logger: { info: (line: string) => logs.push(line), error: () => {} },
        close: () => {},
      }),
      createEmitSink,
      loadExcludedRecords,
      writeEnvelope: async (_directory, _id, _digest, manifest) => {
        written = manifest;
        return { path: "/artifacts.yaml" };
      },
    } as Parameters<typeof transformSource>[3]);

    expect(result).toEqual({ artifactsPath: "/artifacts.yaml" });
    const keys = (artifact: string) =>
      Object.keys(written!.artifacts.find((a) => a.kind === artifact)!.records);
    expect(keys("CivilCasePersonnel")).toEqual(caseLinks);
    expect(keys("CivilCases")).toEqual(cases);
    expect(keys("ReviewPersonnel")).toEqual(reviewLinks);
    expect(logs[0]).toBe(
      key === "case-9"
        ? "test/links: the exclusion of CivilCase case-9 matched no record"
        : `test/links: excluded ${kind} ${key}: wrong person`,
    );
  },
);
