import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it, expect } from "vitest";
import { source } from "../../../../../../sources/com/courtlistener/www/api/intake.source.js";
import { transform } from "../../../../../../sources/com/courtlistener/www/api/transform.js";
import { readXlsx } from "../../../../../../src/cli/transform/read-xlsx.js";
import type {
  PersonnelQuery,
  PersonnelResult,
  TransformDataContext,
} from "../../../../../../src/cli/transform/source-transform.js";
import { personnelResolver } from "../../../../personnel-resolver.js";

const SOURCE = "com/courtlistener/www/api";

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true })));
});

type Docket = Record<string, unknown>;

function docket(id: number, overrides: Docket = {}): Docket {
  return {
    id: String(id),
    case_name: `Doe ${id} v. City`,
    docket_number: `3:23-cv-${id}`,
    court: "txnd",
    date_filed: "2023-04-01",
    date_terminated: null,
    cause: "42:1983 Civil Rights Act",
    absolute_url: `/docket/${id}/doe-v-city/`,
    parties: ["City of Irving", "John Smith"],
    ...overrides,
  };
}

const irving = { id: "a1", name: "Irving Police Department", state: "TX" };

function fakeData(
  resolved: Record<string, string | PersonnelResult[]> = {
    "John Smith": "ao-1",
  },
  agencyOf: Record<string, string> = {},
) {
  const calls: PersonnelQuery[] = [];
  return {
    calls,
    resolvePersonnel: personnelResolver((query) => {
      calls.push(query);
      return resolved[query.text];
    }),
    // Every linked row is at agency a1 unless the test says otherwise.
    agencyOfPersonnel: async (agencyPersonnelId: string) =>
      agencyOf[agencyPersonnelId] ?? "a1",
  };
}

async function run(
  files: Record<string, unknown>,
  data: TransformDataContext = fakeData(),
  paths?: (dir: string) => string[],
) {
  const dir = await mkdtemp(path.join(tmpdir(), "courtlistener-"));
  tempDirs.push(dir);
  for (const [name, content] of Object.entries(files)) {
    await writeFile(
      path.join(dir, name),
      typeof content === "string" ? content : JSON.stringify(content),
    );
  }
  const lines: string[] = [];
  const manifest = await transform({
    paths: paths?.(dir) ?? [dir],
    readXlsx,
    state: dir,
    emit: async () => {},
    data,
    logger: { info: (line) => lines.push(line) },
  });
  return {
    dir,
    lines,
    manifest,
    byKind: Object.fromEntries(
      manifest.artifacts.map((a) => [a.kind, a.records]),
    ),
  };
}

describe("com/courtlistener/www/api transform", () => {
  it("resolves the person party to an officer source id and emits the case", async () => {
    const data = fakeData();
    const { byKind } = await run(
      {
        "a1.dockets.json": {
          agency: irving,
          dockets: [docket(123, { date_terminated: "2023-11-20" })],
        },
      },
      data,
    );

    const caseId = "txnd:3:23-cv-123";
    expect(byKind.CivilCases).toEqual({
      [caseId]: {
        spec: {
          id: caseId,
          title: "Doe 123 v. City",
          cause_number: "3:23-cv-123",
          court: "txnd",
          filed_date: "2023-04-01",
          claims_summary: "42:1983 Civil Rights Act",
          slug: "doe-123-v-city-txnd-3-23-cv-123",
          outcome: null,
          primary_source_url:
            "https://www.courtlistener.com/docket/123/doe-v-city/",
          date_terminated: "2023-11-20",
          location_path_id: "tx",
        },
      },
    });
    expect(data.calls).toEqual([
      {
        record: "123",
        agencyIds: ["a1"],
        text: "City of Irving",
        recordDate: { value: "2023-04-01", kind: "filed" },
      },
      {
        record: "123",
        agencyIds: ["a1"],
        text: "John Smith",
        recordDate: { value: "2023-04-01", kind: "filed" },
      },
    ]);
    expect(byKind.CivilCasePersonnel).toEqual({
      [`${caseId}|ao-1`]: {
        spec: { civil_case_id: caseId, agency_personnel_id: "ao-1" },
      },
    });
    expect(byKind.CivilCaseLinks).toEqual({
      [`${caseId}|courtlistener`]: {
        spec: {
          civil_case_id: caseId,
          url: "https://www.courtlistener.com/docket/123/doe-v-city/",
          title: "CourtListener docket",
        },
      },
    });
  });

  it("does not supply the complaint summary fields, even when a dockets file carries them", async () => {
    const { byKind } = await run({
      "a1.dockets.json": {
        agency: irving,
        dockets: [
          docket(123, {
            ai_complaint_summary: {
              summary: "A summary made during an old acquire.",
              source: { sourcePage: "https://www.courtlistener.com/x/" },
            },
            complaint_summary_unavailability: null,
          }),
        ],
      },
    });

    const spec = byKind.CivilCases["txnd:3:23-cv-123"].spec as object;
    expect(spec).not.toHaveProperty("ai_complaint_summary");
    expect(spec).not.toHaveProperty("complaint_summary_unavailability");
  });

  it.each([
    ["too few", (answers: unknown[]) => answers.slice(1)],
    ["too many", (answers: unknown[]) => [...answers, []]],
  ])(
    "stops when the officer matcher gives %s answers",
    async (_label, change) => {
      const data = fakeData();
      const resolvePersonnel = data.resolvePersonnel;
      await expect(
        run(
          {
            "a1.dockets.json": { agency: irving, dockets: [docket(123)] },
          },
          {
            ...data,
            resolvePersonnel: async (queries: PersonnelQuery[]) =>
              change(await resolvePersonnel(queries)) as Awaited<
                ReturnType<typeof resolvePersonnel>
              >,
          },
        ),
      ).rejects.toThrow(
        /^com\/courtlistener\/www\/api: \d+ officer answer\(s\) for \d+ queries \(invariant broken\)\.$/,
      );
    },
  );

  it("produces LicensingAuthorities", () => {
    expect(source.produces).toEqual([
      "CivilCases",
      "CivilCasePersonnel",
      "CivilCaseLinks",
      "LicensingAuthorities",
    ]);
  });

  it("does not link an officer the case only mentions and who is not a party", async () => {
    const data = fakeData();
    const { byKind } = await run(
      {
        "a1.dockets.json": {
          agency: irving,
          dockets: [
            docket(127, {
              case_name: "Doe v. City of Irving (Officer John Smith)",
              cause: "42:1983 Civil Rights Act (John Smith)",
              parties: ["City of Irving"],
            }),
          ],
        },
      },
      data,
    );

    expect(data.calls.map(({ text }) => text)).toEqual(["City of Irving"]);
    expect(byKind.CivilCasePersonnel ?? {}).toEqual({});
    expect(byKind.CivilCases ?? {}).toEqual({});
  });

  it("leaves out a docket whose parties are only blank, with no name found", async () => {
    const { byKind, lines } = await run({
      "a1.dockets.json": {
        agency: irving,
        dockets: [docket(126, { parties: ["", "  "] })],
      },
    });

    expect(byKind.CivilCases ?? {}).toEqual({});
    expect(lines).toContain(
      `${SOURCE}: docket 126 (https://www.courtlistener.com/docket/126/doe-v-city/) left out: no officer linked: no name found.`,
    );
  });

  it("leaves out a docket with no officer linked, logs the docket, its URL and the reason, and counts it", async () => {
    const data = fakeData();
    const { byKind, lines, manifest } = await run(
      {
        "a1.dockets.json": {
          agency: irving,
          dockets: [
            docket(123),
            // A party text repeated in one case is counted once.
            docket(124, {
              parties: ["City of Irving", "Jane Roe", "City of Irving"],
            }),
            docket(125, { parties: [] }),
          ],
        },
      },
      data,
    );

    expect(
      data.calls
        .filter(({ record }) => record === "124")
        .map(({ text }) => text),
    ).toEqual(["City of Irving", "Jane Roe"]);
    expect(Object.keys(byKind.CivilCases)).toEqual(["txnd:3:23-cv-123"]);
    expect(lines).toContain(
      `${SOURCE}: docket 124 (https://www.courtlistener.com/docket/124/doe-v-city/) left out: no officer linked: no-officer 2.`,
    );
    expect(lines).toContain(
      `${SOURCE}: docket 125 (https://www.courtlistener.com/docket/125/doe-v-city/) left out: no officer linked: no name found.`,
    );
    expect(manifest.accounting).toEqual([
      {
        input: "dockets",
        read: 3,
        emitted: 1,
        reported: 0,
        notSelected: { "no officer linked": 2 },
      },
    ]);
    // A case in one agency's file with no officer linked has no finding.
    expect(byKind.LicensingAuthorities.tx!.metadata!.defects).toEqual([]);
    expect(lines.at(-1)).toBe(
      `${SOURCE}: 1 cases written, 1 case-personnel links, 1 source links; dockets left out: 2 with no officer linked, 0 that cannot build a case, 0 found for several agencies with no officer linked.`,
    );
  });

  it("reports two dockets of one state that name an officer but lack a title or a filing date on that state's licensing authority, and writes no case for them", async () => {
    const { byKind, lines, manifest } = await run({
      "a1.dockets.json": {
        agency: irving,
        dockets: [
          docket(123),
          docket(201, { date_filed: null }),
          docket(202, { case_name: "  " }),
          docket(203, { case_name: "", date_filed: "April 2023" }),
          docket(204, { date_filed: null, parties: ["Jane Roe"] }),
          docket(205, { date_filed: "2023-02-30" }),
          docket(206, { date_filed: "2023-13-01" }),
        ],
      },
    });

    expect(Object.keys(byKind.CivilCases)).toEqual(["txnd:3:23-cv-123"]);
    expect(Object.keys(byKind.CivilCasePersonnel)).toEqual([
      "txnd:3:23-cv-123|ao-1",
    ]);
    const finding = (
      id: number,
      missing: string,
      value: Record<string, unknown>,
    ) => ({
      code: "docket-not-buildable",
      type: "warning",
      field: "civil_cases",
      value,
      message: `A court record naming an officer of Irving Police Department is left out of this site because CourtListener, a free website of court records, lists it without ${missing}. You can see the record here: https://www.courtlistener.com/docket/${id}/doe-v-city/`,
      evidence: [
        { url: `https://www.courtlistener.com/docket/${id}/doe-v-city/` },
      ],
      source_namespace: SOURCE,
      source_record_id: String(id),
    });
    expect(byKind.LicensingAuthorities).toEqual({
      tx: {
        metadata: {
          action: "PATCH",
          selector: { location_path: { path: "/tx/" } },
          defects: [
            finding(201, "a filing date", {
              case_name: "Doe 201 v. City",
              date_filed: null,
            }),
            finding(202, "a title", {
              case_name: "  ",
              date_filed: "2023-04-01",
            }),
            finding(
              203,
              'a title and a filing date that is a real day (it gives "April 2023")',
              {
                case_name: "",
                date_filed: "April 2023",
              },
            ),
            finding(
              205,
              'a filing date that is a real day (it gives "2023-02-30")',
              {
                case_name: "Doe 205 v. City",
                date_filed: "2023-02-30",
              },
            ),
            finding(
              206,
              'a filing date that is a real day (it gives "2023-13-01")',
              {
                case_name: "Doe 206 v. City",
                date_filed: "2023-13-01",
              },
            ),
          ],
        },
        spec: {},
      },
    });
    expect(lines).toContain(
      `${SOURCE}: docket 201 (https://www.courtlistener.com/docket/201/doe-v-city/) left out: names an officer (ao-1) but has no filing date; reported on the licensing authority of TX.`,
    );
    expect(lines).toContain(
      `${SOURCE}: docket 205 (https://www.courtlistener.com/docket/205/doe-v-city/) left out: names an officer (ao-1) but has no filing date that is a real day (it gives "2023-02-30"); reported on the licensing authority of TX.`,
    );
    expect(lines).toContain(
      `${SOURCE}: docket 202 (https://www.courtlistener.com/docket/202/doe-v-city/) left out: names an officer (ao-1) but has no title; reported on the licensing authority of TX.`,
    );
    expect(lines).toContain(
      `${SOURCE}: docket 203 (https://www.courtlistener.com/docket/203/doe-v-city/) left out: names an officer (ao-1) but has no title and filing date that is a real day (it gives "April 2023"); reported on the licensing authority of TX.`,
    );
    expect(manifest.accounting).toEqual([
      {
        input: "dockets",
        read: 7,
        emitted: 1,
        reported: 5,
        notSelected: { "no officer linked": 1 },
      },
    ]);
  });

  it("emits the licensing authority of every state processed with an empty list when no docket is left out, so an earlier annotation is resolved", async () => {
    const { byKind } = await run({
      "a1.dockets.json": { agency: irving, dockets: [docket(123)] },
      "m1.dockets.json": {
        agency: { id: "m1", name: "Edina Police Department", state: "mn" },
        dockets: [],
      },
    });

    expect(byKind.LicensingAuthorities).toEqual({
      tx: {
        metadata: {
          action: "PATCH",
          selector: { location_path: { path: "/tx/" } },
          defects: [],
        },
        spec: {},
      },
      mn: {
        metadata: {
          action: "PATCH",
          selector: { location_path: { path: "/mn/" } },
          defects: [],
        },
        spec: {},
      },
    });
  });

  it("states zero rows when there is no dockets file", async () => {
    const { manifest } = await run({});
    expect(manifest.accounting).toEqual([
      {
        input: "dockets",
        read: 0,
        emitted: 0,
        reported: 0,
        notSelected: { "no officer linked": 0 },
      },
    ]);
  });

  it("throws on an input path that cannot be read", async () => {
    await expect(
      run({}, fakeData(), (dir) => [path.join(dir, "absent")]),
    ).rejects.toThrow(
      /^com\/courtlistener\/www\/api: cannot read input path .*\/absent: ENOENT/,
    );
  });

  it("throws on a dockets file that cannot be read as JSON", async () => {
    await expect(run({ "a1.dockets.json": "{ not json" })).rejects.toThrow(
      /^com\/courtlistener\/www\/api: cannot read .*\/a1\.dockets\.json: /,
    );
  });

  it("throws on a dockets file that is a directory", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "courtlistener-"));
    tempDirs.push(dir);
    await mkdir(path.join(dir, "a1.dockets.json"));
    await expect(
      transform({
        paths: [dir],
        readXlsx,
        state: dir,
        emit: async () => {},
        data: fakeData(),
      }),
    ).rejects.toThrow(
      /^com\/courtlistener\/www\/api: cannot read .*\/a1\.dockets\.json: EISDIR/,
    );
  });

  it.each([
    ["ID", { name: "Irving Police Department", state: "TX" }],
    ["name", { id: "a1", name: " ", state: "TX" }],
    ["state", { id: "a1", name: "Irving Police Department" }],
  ])("throws on a file whose agency has no %s", async (_missing, agency) => {
    await expect(
      run({ "a1.dockets.json": { agency, dockets: [docket(123)] } }),
    ).rejects.toThrow(
      /^com\/courtlistener\/www\/api: .*\/a1\.dockets\.json has no agency ID, name or state\.$/,
    );
  });

  it.each([
    [
      "an agency ID that is a number",
      { agency: { ...irving, id: 7 }, dockets: [] },
      "agency.id",
    ],
    [
      "dockets that are not a list",
      { agency: irving, dockets: "none" },
      "dockets",
    ],
  ])(
    "throws naming the field on a file with %s",
    async (_kind, file, field) => {
      await expect(run({ "a1.dockets.json": file as never })).rejects.toThrow(
        new RegExp(
          String.raw`a1\.dockets\.json does not have the expected shape \(${field.replace(".", "\\.")}: `,
        ),
      );
    },
  );

  it("throws on a file with no agency and on a file with no list of dockets", async () => {
    await expect(run({ "a1.dockets.json": { dockets: [] } })).rejects.toThrow(
      /a1\.dockets\.json has no agency ID, name or state\.$/,
    );
    await expect(
      run({ "a1.dockets.json": { agency: irving } }),
    ).rejects.toThrow(/a1\.dockets\.json has no list of dockets\.$/);
  });

  it.each([
    ["no ID", { id: " " }, /a1\.dockets\.json docket 1 has no ID\.$/],
    [
      "no address",
      { absolute_url: "" },
      /a1\.dockets\.json docket 123 has no address\.$/,
    ],
    [
      "no court",
      { court: "" },
      /a1\.dockets\.json docket 123 names an officer but has no court or no docket number\.$/,
    ],
    [
      "no docket number",
      { docket_number: " " },
      /a1\.dockets\.json docket 123 names an officer but has no court or no docket number\.$/,
    ],
    [
      "a termination date that is not a date",
      { date_terminated: "pending" },
      /a1\.dockets\.json docket 123 has a termination date that is not a date: "pending"\.$/,
    ],
    [
      "parties that are a string",
      { parties: "John Smith" as unknown as string[] },
      /a1\.dockets\.json docket 123 has parties that are not a list of names: "John Smith"\.$/,
    ],
    [
      "a party that is not a name",
      { parties: ["John Smith", 5] as unknown as string[] },
      /a1\.dockets\.json docket 123 has parties that are not a list of names: \["John Smith",5\]\.$/,
    ],
    [
      "a termination date that is not a real day",
      { date_terminated: "2023-02-30" },
      /a1\.dockets\.json docket 123 has a termination date that is not a date: "2023-02-30"\.$/,
    ],
    ...(
      [
        ["an ID that is an object", { id: { n: 1 } }],
        ["a case name that is a number", { case_name: 5 }],
        ["a docket number that is a number", { docket_number: 123 }],
        ["a court that is a list", { court: ["txnd"] }],
        ["a filing date that is a number", { date_filed: 20230401 }],
        ["a termination date that is a number", { date_terminated: 20231120 }],
        ["a cause that is an object", { cause: {} }],
        ["an address that is a number", { absolute_url: 5 }],
      ] as const
    ).map(
      ([kind, fields]) =>
        [
          kind,
          fields as unknown as Docket,
          // The message names the field of the wrong type.
          new RegExp(
            String.raw`a1\.dockets\.json docket 1 does not have the expected shape \(.*\b${Object.keys(fields)[0]}\b.*\) \(invariant broken\)\.$`,
          ),
        ] as const,
    ),
    [
      "a termination date in month 13",
      { date_terminated: "2023-13-01" },
      /a1\.dockets\.json docket 123 has a termination date that is not a date: "2023-13-01"\.$/,
    ],
  ] as [string, Docket, RegExp][])(
    "throws on a docket with %s",
    async (_problem, overrides, message) => {
      await expect(
        run({
          "a1.dockets.json": {
            agency: irving,
            dockets: [docket(123, overrides)],
          },
        }),
      ).rejects.toThrow(message);
    },
  );

  it("passes the filing date as it is, with a time or blank", async () => {
    const data = fakeData();
    await run(
      {
        "a1.dockets.json": {
          agency: irving,
          dockets: [
            docket(1, { date_filed: "2023-12-04T08:00:00Z" }),
            docket(2, { date_filed: null, parties: [" ", "John Smith"] }),
          ],
        },
      },
      data,
    );
    expect(
      data.calls.map(({ text, recordDate }) => [text, recordDate]),
    ).toEqual([
      ["City of Irving", { value: "2023-12-04T08:00:00Z", kind: "filed" }],
      ["John Smith", { value: "2023-12-04T08:00:00Z", kind: "filed" }],
      ["John Smith", null],
    ]);
  });

  it("keeps each docket's parties apart from those of the dockets beside it", async () => {
    const { byKind } = await run(
      {
        "a1.dockets.json": {
          agency: irving,
          dockets: [
            docket(1, { parties: ["Nobody"] }),
            docket(2, { parties: ["John Smith", "Nobody"] }),
            docket(3, { parties: [] }),
            docket(4, { parties: ["Ann Lee"] }),
          ],
        },
      },
      fakeData({ "John Smith": "ao-1", "Ann Lee": "ao-2" }),
    );
    expect(Object.keys(byKind.CivilCasePersonnel)).toEqual([
      "txnd:3:23-cv-2|ao-1",
      "txnd:3:23-cv-4|ao-2",
    ]);
  });

  it("links a match also when another person in the text has none, and logs each reason of a case with no link", async () => {
    const { byKind, lines } = await run(
      {
        "a1.dockets.json": {
          agency: irving,
          dockets: [
            docket(1, { parties: ["Robert and Mary Smith"] }),
            docket(2, { parties: ["Bob Smith", "Acme", "Nobody"] }),
          ],
        },
      },
      fakeData({
        "Robert and Mary Smith": [
          { agencyPersonnelId: "ao-1" },
          { reason: "no-officer", name: "Mary Smith" },
        ],
        "Bob Smith": [{ reason: "name-unknown" }],
      }),
    );
    expect(Object.keys(byKind.CivilCasePersonnel)).toEqual([
      "txnd:3:23-cv-1|ao-1",
    ]);
    expect(lines).toContain(
      `${SOURCE}: docket 2 (https://www.courtlistener.com/docket/2/doe-v-city/) left out: no officer linked: name-unknown 1, no-officer 2.`,
    );
  });

  it("uses the case title as the claims summary when the docket has no cause", async () => {
    const { byKind } = await run({
      "a1.dockets.json": {
        agency: irving,
        dockets: [docket(123, { cause: "" })],
      },
    });
    expect(byKind.CivilCases["txnd:3:23-cv-123"].spec).toMatchObject({
      claims_summary: "Doe 123 v. City",
    });
  });

  // A second Texas agency: a docket's agencies are all in one state.
  const federal = { id: "d1", name: "Federal Protective Service", state: "TX" };

  it("matches a case in several files once, at the agency it names as a party", async () => {
    const data = fakeData();
    const parties = ["Irving Police Department", "John Smith"];
    const { byKind, manifest } = await run(
      {
        "d1.dockets.json": {
          agency: federal,
          dockets: [docket(123, { parties })],
        },
        "a1.dockets.json": {
          agency: irving,
          dockets: [docket(123, { parties })],
        },
      },
      data,
    );
    expect(data.calls.map(({ text, agencyIds }) => [text, agencyIds])).toEqual([
      ["Irving Police Department", ["a1"]],
      ["John Smith", ["a1"]],
    ]);
    expect(byKind.LicensingAuthorities.tx!.metadata!.defects).toEqual([]);
    expect(Object.keys(byKind.CivilCases)).toEqual(["txnd:3:23-cv-123"]);
    expect(Object.keys(byKind.CivilCasePersonnel)).toEqual([
      "txnd:3:23-cv-123|ao-1",
    ]);
    expect(manifest.accounting[0]).toMatchObject({ read: 1, emitted: 1 });
  });

  it("counts a case in several files with no link once, with one line in the log and one finding", async () => {
    const { byKind, lines, manifest } = await run(
      {
        "a1.dockets.json": { agency: irving, dockets: [docket(7)] },
        "d1.dockets.json": { agency: federal, dockets: [docket(7)] },
      },
      fakeData({}),
    );
    expect(
      lines.filter(
        (line) => line.includes("docket 7 ") && line.includes("left out"),
      ),
    ).toEqual([
      `${SOURCE}: docket 7 (https://www.courtlistener.com/docket/7/doe-v-city/) left out: no officer linked: no-officer 2; found for 2 agencies, so reported on the licensing authority of TX.`,
    ]);
    expect(manifest.accounting[0]).toMatchObject({
      read: 1,
      emitted: 0,
      reported: 1,
      notSelected: { "no officer linked": 0 },
    });
    expect(byKind.LicensingAuthorities.tx!.metadata!.defects).toHaveLength(1);
    expect(lines.at(-1)).toBe(
      `${SOURCE}: 0 cases written, 0 case-personnel links, 0 source links; dockets left out: 0 with no officer linked, 0 that cannot build a case, 1 found for several agencies with no officer linked.`,
    );
  });

  describe("a case found for several agencies (design decision 24; owner, 2026-12-24)", () => {
    const sheriff = {
      id: "s1",
      name: "Dallas County Sheriff's Office",
      state: "TX",
    };
    // Officers by agency and text. As the matcher does, it links a text only
    // when officers fit at one of the agencies given and no other.
    function officers(at: Record<string, Record<string, string>>) {
      const calls: PersonnelQuery[] = [];
      return {
        calls,
        resolvePersonnel: personnelResolver((query) => {
          calls.push(query);
          const found = query.agencyIds.flatMap((agencyId) => {
            const id = at[agencyId]?.[query.text];
            return id === undefined ? [] : [id];
          });
          return found.length === 1 ? found[0] : undefined;
        }),
        agencyOfPersonnel: async (agencyPersonnelId: string) =>
          Object.entries(at).find(([, texts]) =>
            Object.values(texts).includes(agencyPersonnelId),
          )![0],
      };
    }
    const everywhere = {
      a1: { "John Smith": "ao-irving" },
      s1: { "John Smith": "ao-sheriff" },
    };
    const inBoth = (parties: string[], more: Record<string, unknown> = {}) => ({
      "a1.dockets.json": {
        agency: { ...irving, ...more },
        dockets: [docket(123, { parties })],
      },
      "s1.dockets.json": {
        agency: sheriff,
        dockets: [docket(123, { parties })],
      },
    });
    const url = "https://www.courtlistener.com/docket/123/doe-v-city/";
    const finding = (agencies: number) => ({
      code: "docket-no-officer-linked",
      type: "warning",
      field: "civil_cases",
      value: { case_name: "Doe 123 v. City" },
      message: `A court record found in searches for ${agencies} agencies is left out of this site because no officer is linked to it. An officer is linked to such a record only at a department that the record names as a party. You can see the record here: ${url}`,
      evidence: [{ url }],
      source_namespace: SOURCE,
      source_record_id: "123",
    });

    it("links the officer of the department the case names as a party, though an officer fits at another agency of the case", async () => {
      const data = officers(everywhere);
      const { byKind } = await run(
        inBoth([
          "City of Dallas",
          "Dallas County Sheriff's Office",
          "John Smith",
        ]),
        data,
      );
      expect(data.calls.map(({ agencyIds }) => agencyIds)).toEqual([
        ["s1"],
        ["s1"],
        ["s1"],
      ]);
      expect(Object.keys(byKind.CivilCasePersonnel)).toEqual([
        "txnd:3:23-cv-123|ao-sheriff",
      ]);
      expect(byKind.LicensingAuthorities.tx!.metadata!.defects).toEqual([]);
    });

    it.each([
      ["with abbreviations, capitals and punctuation", "IRVING POLICE DEPT."],
      ["by a name the agency's file lists", "Irving PD"],
    ])("reads a department named %s", async (_how, party) => {
      const data = officers(everywhere);
      await run(
        inBoth([party, "John Smith"], {
          names: ["Irving Police Department", "Irving Police", "Irving PD"],
        }),
        data,
      );
      expect(data.calls.map(({ agencyIds }) => agencyIds)).toEqual([
        ["a1"],
        ["a1"],
      ]);
    });

    it.each([
      "City of Irving",
      "Irving",
      "Dallas County",
      "Dallas County Jail",
      "Irving Police Department Officer John Smith",
      "Sheriff, Dallas County",
      // A short form counts only when the agency's file lists it.
      "Irving PD",
    ])(
      "links nobody and records one finding when the only other party is %s, which names no department",
      async (party) => {
        const data = officers(everywhere);
        const { byKind, lines, manifest } = await run(
          inBoth([party, "John Smith", "Jane Roe"]),
          data,
        );
        // Every text is still asked, with no agency, so a saved match returns.
        expect(
          data.calls.map(({ text, agencyIds }) => [text, agencyIds]),
        ).toEqual([
          [party, []],
          ["John Smith", []],
          ["Jane Roe", []],
        ]);
        expect(byKind.CivilCases ?? {}).toEqual({});
        expect(byKind.CivilCasePersonnel ?? {}).toEqual({});
        expect(byKind.LicensingAuthorities.tx!.metadata!.defects).toEqual([
          finding(2),
        ]);
        expect(manifest.accounting[0]).toMatchObject({
          read: 1,
          emitted: 0,
          reported: 1,
          notSelected: { "no officer linked": 0 },
        });
        expect(lines).toContain(
          `${SOURCE}: docket 123 (${url}) left out: no officer linked: no-officer 3; found for 2 agencies, so reported on the licensing authority of TX.`,
        );
      },
    );

    it("links nobody and records one finding when the named department has no officer who fits", async () => {
      const data = officers({ s1: { "John Smith": "ao-sheriff" } });
      const { byKind } = await run(
        inBoth(["Irving Police Department", "John Smith"]),
        data,
      );
      expect(data.calls.map(({ agencyIds }) => agencyIds)).toEqual([
        ["a1"],
        ["a1"],
      ]);
      expect(byKind.CivilCasePersonnel ?? {}).toEqual({});
      expect(byKind.LicensingAuthorities.tx!.metadata!.defects).toEqual([
        finding(2),
      ]);
    });

    const bothNamed = [
      "Irving Police Department",
      "Dallas County Sheriff's Office",
      "John Smith",
    ];

    it("tries each of two named departments and links the officer of the one where an officer fits", async () => {
      const data = officers({ s1: { "John Smith": "ao-sheriff" } });
      const { byKind } = await run(inBoth(bothNamed), data);
      expect(data.calls.map(({ agencyIds }) => agencyIds)).toEqual([
        ["a1", "s1"],
        ["a1", "s1"],
        ["a1", "s1"],
      ]);
      expect(Object.keys(byKind.CivilCasePersonnel)).toEqual([
        "txnd:3:23-cv-123|ao-sheriff",
      ]);
      expect(byKind.LicensingAuthorities.tx!.metadata!.defects).toEqual([]);
    });

    it("links nobody and records one finding when officers fit at both of two named departments", async () => {
      const { byKind } = await run(inBoth(bothNamed), officers(everywhere));
      expect(byKind.CivilCasePersonnel ?? {}).toEqual({});
      expect(byKind.LicensingAuthorities.tx!.metadata!.defects).toEqual([
        finding(2),
      ]);
    });

    it("keeps a saved match of a case that names no department, with no finding", async () => {
      // The matcher returns a saved match whatever agencies it is given.
      const data = fakeData({ "John Smith": "ao-1" });
      const { byKind } = await run(
        inBoth(["City of Irving", "John Smith"]),
        data,
      );
      expect(data.calls.map(({ agencyIds }) => agencyIds)).toEqual([[], []]);
      expect(Object.keys(byKind.CivilCasePersonnel)).toEqual([
        "txnd:3:23-cv-123|ao-1",
      ]);
      expect(byKind.LicensingAuthorities.tx!.metadata!.defects).toEqual([]);
    });

    it("matches a case in one agency's file at that agency, whoever its parties are, with no finding when nobody is linked", async () => {
      const data = officers({});
      const { byKind, manifest } = await run(
        {
          "a1.dockets.json": {
            agency: irving,
            dockets: [
              docket(123, {
                parties: ["Dallas County Sheriff's Office", "John Smith"],
              }),
            ],
          },
          "s1.dockets.json": { agency: sheriff, dockets: [] },
        },
        data,
      );
      expect(data.calls.map(({ agencyIds }) => agencyIds)).toEqual([
        ["a1"],
        ["a1"],
      ]);
      expect(byKind.LicensingAuthorities.tx!.metadata!.defects).toEqual([]);
      expect(manifest.accounting[0]).toMatchObject({
        reported: 0,
        notSelected: { "no officer linked": 1 },
      });
    });

    it("counts the agencies of the case, each once, in the finding", async () => {
      const parties = ["City of Irving", "John Smith"];
      const { byKind } = await run(
        {
          ...inBoth(parties),
          "d1.dockets.json": {
            agency: federal,
            dockets: [docket(123, { parties }), docket(123, { parties })],
          },
        },
        officers(everywhere),
      );
      expect(byKind.LicensingAuthorities.tx!.metadata!.defects).toEqual([
        finding(3),
      ]);
    });
  });

  it("reads the files sorted by name, whatever order they are given in", async () => {
    const data = fakeData();
    await run(
      {
        "d1.dockets.json": { agency: federal, dockets: [docket(1)] },
        "a1.dockets.json": { agency: irving, dockets: [docket(2)] },
      },
      data,
      (dir) => [
        path.join(dir, "d1.dockets.json"),
        path.join(dir, "a1.dockets.json"),
      ],
    );
    expect([...new Set(data.calls.map(({ record }) => record))]).toEqual([
      "2",
      "1",
    ]);
  });

  it("stops when a later file has a different record of the same docket, naming both files (owner, 2026-12-21)", async () => {
    await expect(
      run({
        "a1.dockets.json": { agency: irving, dockets: [docket(123)] },
        "d1.dockets.json": {
          agency: federal,
          dockets: [docket(123, { cause: "Other" })],
        },
      }),
    ).rejects.toThrow(
      /^com\/courtlistener\/www\/api: docket 123 in .*\/d1\.dockets\.json is different from the same docket in .*\/a1\.dockets\.json\.$/,
    );
  });

  // Copies of one docket are compared without their parties: parties are
  // expected to change (owner, 2026-12-22).
  it("keeps one case, with both agencies and the first file's party order, when two copies list the same parties in a different order (owner, 2026-12-22)", async () => {
    const data = fakeData();
    const { byKind } = await run(
      {
        "d1.dockets.json": {
          agency: federal,
          dockets: [docket(123, { parties: ["City of Irving", "John Smith"] })],
        },
        "a1.dockets.json": {
          agency: irving,
          dockets: [docket(123, { parties: ["John Smith", "City of Irving"] })],
        },
      },
      data,
    );
    expect(data.calls.map(({ text, agencyIds }) => [text, agencyIds])).toEqual([
      ["John Smith", []],
      ["City of Irving", []],
    ]);
    expect(Object.keys(byKind.CivilCases)).toEqual(["txnd:3:23-cv-123"]);
  });

  for (const [what, first, later, names] of [
    [
      "a party's name changed",
      ["JODI BALSAM", "City of Irving"],
      ["JODI S. BALSAM", "City of Irving"],
      ["JODI BALSAM", "City of Irving", "JODI S. BALSAM"],
    ],
    [
      "a party added",
      ["John Smith", "City of Irving"],
      ["Jane Roe", "John Smith", "City of Irving"],
      ["John Smith", "City of Irving", "Jane Roe"],
    ],
    [
      "a party missing",
      ["John Smith", "City of Irving"],
      ["City of Irving"],
      ["John Smith", "City of Irving"],
    ],
    [
      "a repeated name counted differently",
      ["John Smith", "City of Irving"],
      ["John Smith", "City of Irving", "John Smith"],
      ["John Smith", "City of Irving"],
    ],
    ["no parties list and the other an empty one", undefined, [], []],
    [
      "no parties list and the other names",
      undefined,
      ["John Smith"],
      ["John Smith"],
    ],
  ] as const) {
    it(`keeps one case with every distinct name of every copy, the first file's names first, when a later copy has ${what} (owner, 2026-12-22)`, async () => {
      const data = fakeData({});
      const { manifest } = await run(
        {
          "a1.dockets.json": {
            agency: irving,
            dockets: [docket(123, { parties: first })],
          },
          "d1.dockets.json": {
            agency: federal,
            dockets: [docket(123, { parties: later })],
          },
          "e1.dockets.json": {
            agency: { id: "e1", name: "Dallas Police Department", state: "TX" },
            dockets: [docket(123, { parties: ["Ann Lee", ...(later ?? [])] })],
          },
        },
        data,
      );
      expect(
        data.calls.map(({ text, agencyIds }) => [text, agencyIds]),
      ).toEqual(
        // The third file adds "Ann Lee", a name no earlier copy has.
        // The case names none of its three agencies as a party.
        [...names, "Ann Lee"].map((name) => [name, []]),
      );
      expect(manifest.accounting[0]).toMatchObject({ read: 1 });
    });
  }

  it("stops when two copies list different parties and another field differs (owner, 2026-12-22)", async () => {
    await expect(
      run({
        "a1.dockets.json": { agency: irving, dockets: [docket(123)] },
        "d1.dockets.json": {
          agency: federal,
          dockets: [
            docket(123, {
              parties: ["John Smyth", "City of Irving"],
              cause: "Other",
            }),
          ],
        },
      }),
    ).rejects.toThrow(
      /^com\/courtlistener\/www\/api: docket 123 in .*\/d1\.dockets\.json is different from the same docket in .*\/a1\.dockets\.json\.$/,
    );
  });

  it("links a personnel record to only the first party of a case that matches it; a later party matching the same record goes unmatched (owner, 2026-12-22)", async () => {
    const { byKind } = await run(
      {
        "a1.dockets.json": {
          agency: irving,
          dockets: [docket(69152069, { parties: ["JODI BALSAM"] })],
        },
        "d1.dockets.json": {
          agency: federal,
          dockets: [docket(69152069, { parties: ["JODI S. BALSAM"] })],
        },
      },
      fakeData({ "JODI BALSAM": "ao-1", "JODI S. BALSAM": "ao-1" }),
    );
    expect(Object.values(byKind.CivilCasePersonnel)).toEqual([
      {
        spec: {
          civil_case_id: "txnd:3:23-cv-69152069",
          agency_personnel_id: "ao-1",
        },
      },
    ]);
  });

  it("names a personnel record once when two names of a case match it, in the line of a case that cannot be built (owner, 2026-12-22)", async () => {
    const { lines } = await run(
      {
        "a1.dockets.json": {
          agency: irving,
          dockets: [docket(124, { case_name: "", parties: ["JODI BALSAM"] })],
        },
        "d1.dockets.json": {
          agency: federal,
          dockets: [
            docket(124, { case_name: "", parties: ["JODI S. BALSAM"] }),
          ],
        },
      },
      fakeData({ "JODI BALSAM": "ao-1", "JODI S. BALSAM": "ao-1" }),
    );
    expect(lines).toContain(
      `${SOURCE}: docket 124 (https://www.courtlistener.com/docket/124/doe-v-city/) left out: names an officer (ao-1) but has no title; reported on the licensing authority of TX.`,
    );
  });

  it("stops on a later copy whose parties are not a list of names, naming that file and docket", async () => {
    await expect(
      run({
        "a1.dockets.json": { agency: irving, dockets: [docket(123)] },
        "d1.dockets.json": {
          agency: federal,
          dockets: [docket(123, { parties: ["John Smith", 5] })],
        },
      }),
    ).rejects.toThrow(
      /^com\/courtlistener\/www\/api: .*\/d1\.dockets\.json docket 123 has parties that are not a list of names: \["John Smith",5\]\.$/,
    );
  });

  it("links both personnel records when two names of a case match different records (owner, 2026-12-22)", async () => {
    const { byKind } = await run(
      {
        "a1.dockets.json": {
          agency: irving,
          dockets: [docket(123, { parties: ["John Smith"] })],
        },
        "d1.dockets.json": {
          agency: federal,
          dockets: [docket(123, { parties: ["Ann Lee"] })],
        },
      },
      fakeData({ "John Smith": "ao-1", "Ann Lee": "ao-2" }),
    );
    expect(Object.keys(byKind.CivilCasePersonnel)).toEqual([
      "txnd:3:23-cv-123|ao-1",
      "txnd:3:23-cv-123|ao-2",
    ]);
  });

  it("stops when a docket with a linked officer is in the files of agencies in different states, naming the docket and the states (owner, 2026-12-22)", async () => {
    await expect(
      run({
        "a1.dockets.json": { agency: irving, dockets: [docket(123)] },
        "d1.dockets.json": {
          agency: { ...federal, state: "DC" },
          dockets: [docket(123)],
        },
      }),
    ).rejects.toThrow(
      "com/courtlistener/www/api: docket 123 is in the files of agencies in different states: TX, DC.",
    );
  });

  it("leaves out, with the no-officer log line and a finding on each state's licensing authority, a docket in the files of agencies in different states when no party is linked, and completes (owner, 2026-12-22)", async () => {
    const data = fakeData({});
    const { byKind, lines } = await run(
      {
        "a1.dockets.json": {
          agency: irving,
          dockets: [docket(123), docket(124)],
        },
        "d1.dockets.json": {
          agency: { ...federal, state: "DC" },
          dockets: [docket(123)],
        },
      },
      data,
    );
    expect(byKind.CivilCases ?? {}).toEqual({});
    expect(lines).toContain(
      `${SOURCE}: docket 123 (https://www.courtlistener.com/docket/123/doe-v-city/) left out: no officer linked: no-officer 2; found for 2 agencies, so reported on the licensing authority of TX and DC.`,
    );
    expect(
      ["tx", "dc"].map((state) =>
        (
          byKind.LicensingAuthorities[state]!.metadata!.defects as {
            source_record_id: string;
          }[]
        ).map(({ source_record_id }) => source_record_id),
      ),
    ).toEqual([["123"], ["123"]]);
    // The two-state docket names neither agency as a party.
    expect(
      data.calls
        .filter(({ record }) => record === "123")
        .map(({ agencyIds }) => agencyIds),
    ).toEqual([[], []]);
  });

  it("keeps one case, with the first docket's link, when two dockets give the same record apart from their own page (owner, 2026-12-22)", async () => {
    const { byKind } = await run({
      "a1.dockets.json": {
        agency: irving,
        dockets: [
          docket(123),
          docket(124, {
            case_name: "Doe 123 v. City",
            docket_number: "3:23-cv-123",
          }),
        ],
      },
    });
    const cases = Object.values(byKind.CivilCases ?? {}).map(
      (record) => (record as { spec: { primary_source_url: string } }).spec,
    );
    expect(cases).toHaveLength(1);
    expect(cases[0]!.primary_source_url).toMatch(/\/docket\/123\//);
    expect(
      Object.values(byKind.CivilCaseLinks ?? {}).map(
        (record) => (record as { spec: { url: string } }).spec.url,
      ),
    ).toEqual([expect.stringMatching(/\/docket\/123\//)]);
  });

  const caseSpecs = (byKind: Record<string, Record<string, unknown>>) =>
    Object.values(byKind.CivilCases ?? {}).map(
      (record) =>
        (
          record as {
            spec: {
              title: string;
              claims_summary: string;
              date_terminated: string | null;
              slug: string;
              primary_source_url: string;
            };
          }
        ).spec,
    );

  const older = docket(123, { date_terminated: "2020-08-19" });
  const newer = docket(124, {
    docket_number: "3:23-cv-123",
    case_name: "Doe v. City of Irving",
    cause: "28:1331 Fed. Question",
    date_terminated: "2024-06-11",
  });

  for (const [order, dockets] of [
    ["the later end date first", [newer, older]],
    ["the later end date last", [older, newer]],
  ] as const) {
    it(`takes end date, cause and title from the docket with the latest end date, ${order} in one file (owner, 2026-12-22)`, async () => {
      const { byKind } = await run({
        "a1.dockets.json": { agency: irving, dockets: [...dockets] },
      });
      const cases = caseSpecs(byKind);
      expect(cases).toHaveLength(1);
      expect(cases[0]).toMatchObject({
        title: "Doe v. City of Irving",
        claims_summary: "28:1331 Fed. Question",
        date_terminated: "2024-06-11",
        slug: "doe-v-city-of-irving-txnd-3-23-cv-123",
      });
    });

    it(`takes end date, cause and title from the docket with the latest end date, ${order} across files (owner, 2026-12-22)`, async () => {
      const { byKind } = await run({
        "a1.dockets.json": { agency: irving, dockets: [dockets[0]] },
        "a2.dockets.json": { agency: irving, dockets: [dockets[1]] },
      });
      const cases = caseSpecs(byKind);
      expect(cases).toHaveLength(1);
      expect(cases[0]).toMatchObject({
        title: "Doe v. City of Irving",
        claims_summary: "28:1331 Fed. Question",
        date_terminated: "2024-06-11",
      });
    });
  }

  for (const [order, dockets] of [
    ["first", (open: Docket, closed: Docket) => [open, closed]],
    ["last", (open: Docket, closed: Docket) => [closed, open]],
  ] as const) {
    it(`takes the case from a docket with no end date over one with an end date, the open docket ${order} (owner, 2026-12-22)`, async () => {
      const open = docket(124, {
        docket_number: "3:23-cv-123",
        cause: "",
        date_terminated: null,
      });
      const closed = docket(123, { date_terminated: "2024-06-11" });
      const { byKind } = await run({
        "a1.dockets.json": { agency: irving, dockets: dockets(open, closed) },
      });
      const cases = caseSpecs(byKind);
      expect(cases).toHaveLength(1);
      expect(cases[0]).toMatchObject({
        title: "Doe 124 v. City",
        claims_summary: "Doe 124 v. City",
        date_terminated: null,
      });
    });
  }

  it("keeps the first docket's page and link and links every docket's officers when a later docket supplies the case (owner, 2026-12-22)", async () => {
    const { byKind } = await run(
      {
        "a1.dockets.json": {
          agency: irving,
          dockets: [
            older,
            { ...newer, parties: ["City of Irving", "Jane Roe"] },
          ],
        },
      },
      fakeData({ "John Smith": "ao-1", "Jane Roe": "ao-2" }),
    );
    expect(caseSpecs(byKind)[0]!.primary_source_url).toMatch(/\/docket\/123\//);
    expect(
      Object.values(byKind.CivilCaseLinks ?? {}).map(
        (record) => (record as { spec: { url: string } }).spec.url,
      ),
    ).toEqual([expect.stringMatching(/\/docket\/123\//)]);
    expect(Object.keys(byKind.CivilCasePersonnel ?? {}).sort()).toEqual([
      "txnd:3:23-cv-123|ao-1",
      "txnd:3:23-cv-123|ao-2",
    ]);
  });

  for (const end of ["2022-07-27", null]) {
    for (const [order, filledFirst] of [
      ["filled-in cause first", true],
      ["blank cause first", false],
    ] as const) {
      it(`takes the filled-in cause when two dockets with the same end date (${end ?? "blank"}) differ only in cause, ${order} (owner, 2026-12-22)`, async () => {
        const filled = docket(123, { date_terminated: end });
        const blank = docket(124, {
          docket_number: "3:23-cv-123",
          case_name: "Doe 123 v. City",
          cause: "",
          date_terminated: end,
        });
        const { byKind } = await run({
          "a1.dockets.json": {
            agency: irving,
            dockets: filledFirst ? [filled, blank] : [blank, filled],
          },
        });
        const cases = caseSpecs(byKind);
        expect(cases).toHaveLength(1);
        expect(cases[0]).toMatchObject({
          title: "Doe 123 v. City",
          claims_summary: "42:1983 Civil Rights Act",
          date_terminated: end,
        });
      });
    }
  }

  it("stops when two dockets with the same end date differ in title (owner, 2026-12-22)", async () => {
    await expect(
      run({
        "a1.dockets.json": {
          agency: irving,
          dockets: [
            docket(123, { date_terminated: "2022-07-27" }),
            docket(124, {
              docket_number: "3:23-cv-123",
              date_terminated: "2022-07-27",
            }),
          ],
        },
      }),
    ).rejects.toThrow(
      /^com\/courtlistener\/www\/api: case txnd:3:23-cv-123 from docket 124 in .*\/a1\.dockets\.json is different from the same case from docket 123 in .*\/a1\.dockets\.json\.$/,
    );
  });

  it("stops when two dockets with the same end date have two different filled-in causes (owner, 2026-12-22)", async () => {
    await expect(
      run({
        "a1.dockets.json": {
          agency: irving,
          dockets: [
            docket(123),
            docket(124, {
              docket_number: "3:23-cv-123",
              case_name: "Doe 123 v. City",
              cause: "28:1331 Fed. Question",
            }),
          ],
        },
      }),
    ).rejects.toThrow(/is different from the same case from docket 123/);
  });

  const permutations = <T>(items: readonly T[]): T[][] =>
    items.length <= 1
      ? [[...items]]
      : items.flatMap((item, i) =>
          permutations([...items.slice(0, i), ...items.slice(i + 1)]).map(
            (rest) => [item, ...rest],
          ),
        );
  const sameCase = (id: number, overrides: Docket) =>
    docket(id, {
      docket_number: "3:23-cv-123",
      case_name: "Doe 123 v. City",
      ...overrides,
    });
  const ids = (dockets: Docket[]) => dockets.map(({ id }) => id).join(", ");

  for (const order of permutations([
    sameCase(123, { date_terminated: "2020-01-01", cause: "Cause X" }),
    sameCase(124, {
      date_terminated: "2021-01-01",
      cause: "Cause B",
      case_name: "Doe v. City of Irving",
    }),
    sameCase(125, { date_terminated: "2020-01-01", cause: "Cause Y" }),
  ])) {
    it(`takes the case from the docket with the latest end date whatever the order, and lets the other dockets differ in end date, cause and title (${ids(order)}) (owner, 2026-12-22)`, async () => {
      const { byKind } = await run({
        "a1.dockets.json": { agency: irving, dockets: order },
      });
      const cases = caseSpecs(byKind);
      expect(cases).toHaveLength(1);
      expect(cases[0]).toMatchObject({
        title: "Doe v. City of Irving",
        claims_summary: "Cause B",
        date_terminated: "2021-01-01",
        primary_source_url: expect.stringContaining(`/docket/${order[0]!.id}/`),
      });
    });
  }

  for (const order of permutations([
    sameCase(123, { date_terminated: "2024-06-11", cause: "Cause X" }),
    sameCase(124, { date_terminated: "2020-01-01", cause: "Cause B" }),
    sameCase(125, { date_terminated: "2024-06-11", cause: "Cause Y" }),
  ])) {
    it(`stops in every order when the dockets with the latest end date have different filled-in causes, naming those two (${ids(order)}) (owner, 2026-12-22)`, async () => {
      await expect(
        run({ "a1.dockets.json": { agency: irving, dockets: order } }),
      ).rejects.toThrow(
        /^com\/courtlistener\/www\/api: case txnd:3:23-cv-123 from docket (123|125) in .*\/a1\.dockets\.json is different from the same case from docket (123|125) in .*\/a1\.dockets\.json\.$/,
      );
    });
  }

  it("names the two dockets that conflict, not the first docket of the case (owner, 2026-12-22)", async () => {
    await expect(
      run({
        "a1.dockets.json": {
          agency: irving,
          dockets: [
            sameCase(123, { date_terminated: "2020-01-01" }),
            sameCase(124, { date_terminated: "2024-06-11", cause: "Cause X" }),
          ],
        },
        "a2.dockets.json": {
          agency: irving,
          dockets: [
            sameCase(125, { date_terminated: "2024-06-11", cause: "Cause Y" }),
          ],
        },
      }),
    ).rejects.toThrow(
      /^com\/courtlistener\/www\/api: case txnd:3:23-cv-123 from docket 125 in .*\/a2\.dockets\.json is different from the same case from docket 124 in .*\/a1\.dockets\.json\.$/,
    );
  });

  it("stops when a cause that is the same as the title and a different cause have the same end date (owner, 2026-12-22)", async () => {
    await expect(
      run({
        "a1.dockets.json": {
          agency: irving,
          dockets: [
            sameCase(123, { cause: "Doe 123 v. City" }),
            sameCase(124, { cause: "Cause X" }),
          ],
        },
      }),
    ).rejects.toThrow(/is different from the same case from docket 123/);
  });

  it("takes the case from the kept docket when a docket with a later end date has no title, and says only that record is left out (owner, 2026-12-22)", async () => {
    const { byKind } = await run({
      "a1.dockets.json": {
        agency: irving,
        dockets: [
          sameCase(123, { date_terminated: "2020-08-19" }),
          sameCase(124, { case_name: "", date_terminated: null }),
        ],
      },
    });
    const cases = caseSpecs(byKind);
    expect(cases).toHaveLength(1);
    expect(cases[0]).toMatchObject({
      title: "Doe 123 v. City",
      claims_summary: "42:1983 Civil Rights Act",
      date_terminated: "2020-08-19",
      primary_source_url: expect.stringContaining("/docket/123/"),
    });
    const tx = byKind.LicensingAuthorities?.tx as {
      metadata: { defects: { source_record_id: string; message: string }[] };
    };
    expect(
      tx.metadata.defects.map(({ source_record_id, message }) => ({
        source_record_id,
        message,
      })),
    ).toEqual([
      {
        source_record_id: "124",
        message:
          "A court record naming an officer of Irving Police Department is left out of this site because CourtListener, a free website of court records, lists it without a title. You can see the record here: https://www.courtlistener.com/docket/124/doe-v-city/",
      },
    ]);
  });

  it("does not stop when a left-out docket of the case has a different filed date (owner, 2026-12-22)", async () => {
    const { byKind } = await run({
      "a1.dockets.json": {
        agency: irving,
        dockets: [
          sameCase(123, {}),
          sameCase(124, { date_filed: "2023-02-30", date_terminated: null }),
        ],
      },
    });
    const cases = caseSpecs(byKind);
    expect(cases).toHaveLength(1);
    expect(cases[0]).toMatchObject({
      filed_date: "2023-04-01",
      primary_source_url: expect.stringContaining("/docket/123/"),
    });
  });

  const dallas = { id: "a2", name: "Dallas Police Department", state: "TX" };
  const findingMessages = (byKind: Record<string, Record<string, unknown>>) =>
    (
      byKind.LicensingAuthorities?.tx as {
        metadata: { defects: { message: string }[] };
      }
    ).metadata.defects.map(({ message }) => message);

  it("names the agency of the linked officer, not the first agency of the docket, in the left-out record finding (owner, 2026-12-22)", async () => {
    const { byKind } = await run(
      {
        "a1.dockets.json": {
          agency: irving,
          dockets: [docket(201, { case_name: "" })],
        },
        "a2.dockets.json": {
          agency: dallas,
          dockets: [docket(201, { case_name: "" })],
        },
      },
      fakeData({ "John Smith": "ao-2" }, { "ao-2": "a2" }),
    );
    expect(findingMessages(byKind)).toEqual([
      "A court record naming an officer of Dallas Police Department is left out of this site because CourtListener, a free website of court records, lists it without a title. You can see the record here: https://www.courtlistener.com/docket/201/doe-v-city/",
    ]);
  });

  it("names each agency of the linked officers in the left-out record finding (owner, 2026-12-22)", async () => {
    const { byKind } = await run(
      {
        "a1.dockets.json": {
          agency: irving,
          dockets: [
            docket(201, {
              case_name: "",
              parties: ["City of Irving", "John Smith", "Jane Roe"],
            }),
          ],
        },
        "a2.dockets.json": {
          agency: dallas,
          dockets: [
            docket(201, {
              case_name: "",
              parties: ["City of Irving", "John Smith", "Jane Roe"],
            }),
          ],
        },
      },
      fakeData(
        { "John Smith": "ao-1", "Jane Roe": "ao-2" },
        { "ao-1": "a1", "ao-2": "a2" },
      ),
    );
    expect(findingMessages(byKind)).toEqual([
      "A court record naming officers of Irving Police Department and Dallas Police Department is left out of this site because CourtListener, a free website of court records, lists it without a title. You can see the record here: https://www.courtlistener.com/docket/201/doe-v-city/",
    ]);
  });

  it("names one agency once when its file lists the docket twice (owner, 2026-12-22)", async () => {
    const { byKind } = await run({
      "a1.dockets.json": {
        agency: irving,
        dockets: [
          docket(201, { case_name: "" }),
          docket(201, { case_name: "" }),
        ],
      },
    });
    expect(findingMessages(byKind)).toEqual([
      "A court record naming an officer of Irving Police Department is left out of this site because CourtListener, a free website of court records, lists it without a title. You can see the record here: https://www.courtlistener.com/docket/201/doe-v-city/",
    ]);
  });

  it("names three agencies of the linked officers with commas and and (owner, 2026-12-22)", async () => {
    const plano = { id: "a3", name: "Plano Police Department", state: "TX" };
    const parties = ["City of Irving", "John Smith", "Jane Roe", "Sam Poe"];
    const { byKind } = await run(
      {
        "a1.dockets.json": {
          agency: irving,
          dockets: [docket(201, { case_name: "", parties })],
        },
        "a2.dockets.json": {
          agency: dallas,
          dockets: [docket(201, { case_name: "", parties })],
        },
        "a3.dockets.json": {
          agency: plano,
          dockets: [docket(201, { case_name: "", parties })],
        },
      },
      fakeData(
        { "John Smith": "ao-1", "Jane Roe": "ao-2", "Sam Poe": "ao-3" },
        { "ao-1": "a1", "ao-2": "a2", "ao-3": "a3" },
      ),
    );
    expect(findingMessages(byKind)).toEqual([
      "A court record naming officers of Irving Police Department, Dallas Police Department and Plano Police Department is left out of this site because CourtListener, a free website of court records, lists it without a title. You can see the record here: https://www.courtlistener.com/docket/201/doe-v-city/",
    ]);
  });

  it("stops when a linked officer's row is at an agency that is not one of the docket's (owner, 2026-12-22)", async () => {
    await expect(
      run(
        {
          "a1.dockets.json": {
            agency: irving,
            dockets: [docket(201, { case_name: "" })],
          },
        },
        fakeData({ "John Smith": "ao-1" }, { "ao-1": "a9" }),
      ),
    ).rejects.toThrow(
      `${SOURCE}: docket 201: agency_personnel row ao-1 is at agency a9, which is not one of the docket's agencies (invariant broken).`,
    );
  });

  it("stops when the transform data context has no agencyOfPersonnel and a record is left out (owner, 2026-12-22)", async () => {
    const { agencyOfPersonnel: _left, ...data } = fakeData();
    await expect(
      run(
        {
          "a1.dockets.json": {
            agency: irving,
            dockets: [docket(201, { case_name: "" })],
          },
        },
        data,
      ),
    ).rejects.toThrow(
      `${SOURCE}: the transform data context has no agencyOfPersonnel.`,
    );
  });

  it("does not stop when a docket of the case with no officer linked has different data, and keeps the kept docket's values (owner, 2026-12-22)", async () => {
    const { byKind } = await run({
      "a1.dockets.json": {
        agency: irving,
        dockets: [
          sameCase(123, { date_terminated: "2020-08-19" }),
          sameCase(124, {
            case_name: "Roe v. Someone Else",
            date_filed: "2019-01-01",
            cause: "Cause X",
            date_terminated: null,
            parties: ["Nobody Known"],
          }),
        ],
      },
    });
    const cases = caseSpecs(byKind);
    expect(cases).toHaveLength(1);
    expect(cases[0]).toMatchObject({
      title: "Doe 123 v. City",
      filed_date: "2023-04-01",
      claims_summary: "42:1983 Civil Rights Act",
      date_terminated: "2020-08-19",
      primary_source_url: expect.stringContaining("/docket/123/"),
    });
  });

  it("stops when two dockets of one case differ in a field other than end date, cause and title (owner, 2026-12-22)", async () => {
    await expect(
      run({
        "a1.dockets.json": {
          agency: irving,
          dockets: [
            docket(123),
            docket(124, {
              docket_number: "3:23-cv-123",
              date_filed: "2023-05-01",
              date_terminated: "2024-06-11",
            }),
          ],
        },
      }),
    ).rejects.toThrow(
      /^com\/courtlistener\/www\/api: case txnd:3:23-cv-123 from docket 124 in .*\/a1\.dockets\.json is different from the same case from docket 123 in .*\/a1\.dockets\.json\.$/,
    );
  });

  it("stops when a later docket gives a different record of the same case, naming both dockets and files (owner, 2026-12-22)", async () => {
    await expect(
      run({
        "a1.dockets.json": {
          agency: irving,
          dockets: [docket(123), docket(124, { docket_number: "3:23-cv-123" })],
        },
      }),
    ).rejects.toThrow(
      /^com\/courtlistener\/www\/api: case txnd:3:23-cv-123 from docket 124 in .*\/a1\.dockets\.json is different from the same case from docket 123 in .*\/a1\.dockets\.json\.$/,
    );
  });
});
