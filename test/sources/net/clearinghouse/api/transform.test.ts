import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it, expect } from "vitest";
import { transform } from "../../../../../sources/net/clearinghouse/api/transform.js";
import { readXlsx } from "../../../../../src/cli/transform/read-xlsx.js";
import type {
  PersonnelQuery,
  PersonnelResult,
} from "../../../../../src/cli/transform/source-transform.js";
import { personnelResolver } from "../../../personnel-resolver.js";

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true })));
});

const envelope = {
  agency: { id: "a1", name: "Austin Police Department", state: "TX" },
  cases: [
    {
      id: 100,
      name: "Doe v. Austin PD",
      court: "Western District of Texas",
      filing_date: "2023-05-01",
      filing_year: 2023,
      summary: "Excessive force claim.",
      clearinghouse_link: "https://clearinghouse.net/case/100",
      // The main docket carries the court-assigned number the CivilCase is keyed
      // on. court "Western District of Texas" -> court_id "txwd" (same token CL
      // uses natively), docket "1:23-cv-001" -> id "txwd:1:23-cv-001".
      dockets: [
        {
          court: "Western District of Texas",
          is_main_docket: true,
          docket_number_manual: "1:23-cv-001",
          recap_docket_number: "1:23-cv-001",
        },
      ],
      case_defendants: [
        { name: "City of Austin", institution: "Austin Police Department" },
        { name: "John Smith" },
      ],
    },
    // filed before 2022, names the agency, no person defendant -> no officer
    {
      id: 300,
      name: "Old v. Austin",
      filing_year: 2019,
      case_defendants: [{ institution: "Austin Police Department" }],
    },
    // full-text noise: no defendant names this agency -> guard skips
    {
      id: 500,
      name: "Unrelated v. Dallas",
      filing_date: "2023-06-01",
      filing_year: 2023,
      case_defendants: [
        { institution: "Dallas Police Department" },
        { name: "John Smith" },
      ],
    },
    // names the agency, but the person defendant resolves to no officer -> skipped
    {
      id: 600,
      name: "NoOfficer v. Austin",
      filing_date: "2023-07-01",
      filing_year: 2023,
      case_defendants: [
        { institution: "Austin Police Department" },
        { name: "Mary Jones" },
        // A defendant text repeated in one case is counted once.
        { name: "Mary Jones" },
      ],
    },
  ],
};

function fakeData(
  resolved: Record<string, string | PersonnelResult[]> = {
    "John Smith": "ao-1",
  },
) {
  const calls: PersonnelQuery[] = [];
  return {
    calls,
    resolvePersonnel: personnelResolver((query) => {
      calls.push(query);
      return resolved[query.text];
    }),
  };
}

type Envelope = {
  agency: { id?: string; name?: string; state?: string };
  cases: unknown[];
};

async function runFiles(files: Record<string, Envelope>, data = fakeData()) {
  const dir = await mkdtemp(path.join(tmpdir(), "clearinghouse-"));
  tempDirs.push(dir);
  const logs: string[] = [];
  const paths: string[] = [];
  for (const [name, content] of Object.entries(files)) {
    paths.push(path.join(dir, name));
    await writeFile(path.join(dir, name), JSON.stringify(content));
  }
  const manifest = await transform({
    paths,
    readXlsx,
    state: dir,
    emit: async () => {},
    data,
    logger: { info: (message) => logs.push(message) },
  });
  return {
    manifest,
    logs,
    byKind: Object.fromEntries(
      manifest.artifacts.map((a) => [a.kind, a.records]),
    ),
  };
}

async function runWith(data = fakeData()) {
  return (await runFiles({ "a1.cases.json": envelope }, data)).manifest;
}

const austin = { id: "a1", name: "Austin Police Department", state: "TX" };

function austinCase(id: number, fields: Record<string, unknown>) {
  return {
    id,
    court: "Western District of Texas",
    clearinghouse_link: `https://clearinghouse.net/case/${id}`,
    dockets: [
      {
        court: "Western District of Texas",
        is_main_docket: true,
        docket_number_manual: `1:23-cv-${id}`,
      },
    ],
    case_defendants: [
      { name: "City of Austin", institution: "Austin Police Department" },
      { name: "John Smith" },
    ],
    ...fields,
  };
}

describe("net/clearinghouse/api run", () => {
  it("keeps only cases that name the agency and resolve an officer", async () => {
    const data = fakeData();
    const manifest = await runWith(data);
    const byKind = Object.fromEntries(
      manifest.artifacts.map((a) => [a.kind, a.records]),
    );

    // 300 and 600 (no officer) and 500 (guard) all drop; only 100 survives.
    // Its id is the natural docket key (ADR 0028): court_id "txwd" + docket.
    const caseId = "txwd:1:23-cv-001";
    expect(Object.keys(byKind.CivilCases)).toEqual([caseId]);
    expect(byKind.CivilCases[caseId].spec).toMatchObject({
      id: caseId,
      title: "Doe v. Austin PD",
      cause_number: "1:23-cv-001",
      filed_date: "2023-05-01",
      location_path_id: "tx",
      primary_source_url: "https://clearinghouse.net/case/100",
    });

    expect(Object.keys(byKind.CivilCasePersonnel)).toEqual([`${caseId}|ao-1`]);
    expect(byKind.CivilCasePersonnel[`${caseId}|ao-1`].spec).toEqual({
      civil_case_id: caseId,
      agency_personnel_id: "ao-1",
    });
    expect(Object.keys(byKind.CivilCaseLinks)).toEqual([
      `${caseId}|clearinghouse`,
    ]);

    // The guard runs before resolution: case 500 (Dallas) is never resolved, so
    // "John Smith" is only asked for cases 100 and 600 (both name Austin).
    expect(data.calls).toEqual([
      {
        record: "100",
        agencyIds: ["a1"],
        text: "City of Austin",
        recordDate: { value: "2023-05-01", kind: "filed" },
      },
      {
        record: "100",
        agencyIds: ["a1"],
        text: "John Smith",
        recordDate: { value: "2023-05-01", kind: "filed" },
      },
      {
        record: "600",
        agencyIds: ["a1"],
        text: "Mary Jones",
        recordDate: { value: "2023-07-01", kind: "filed" },
      },
    ]);
  });

  it("emits a case filed in 2015 and has no filed-before bucket", async () => {
    const { manifest, byKind } = await runFiles({
      "a1.cases.json": {
        agency: austin,
        cases: [
          austinCase(800, { name: "Old v. Austin", filing_date: "2015-06-01" }),
        ],
      },
    });
    expect(Object.keys(byKind.CivilCases)).toEqual(["txwd:1:23-cv-800"]);
    expect(
      (byKind.CivilCases["txwd:1:23-cv-800"].spec as { filed_date: string })
        .filed_date,
    ).toBe("2015-06-01");
    expect(manifest.accounting[0]).toMatchObject({ read: 1, emitted: 1 });
    expect(Object.keys(manifest.accounting[0].notSelected)).toEqual([
      "no defendant names the agency",
      "no officer linked",
    ]);
  });

  it("accounts for every case read: one emitted, three not selected, each under its reason", async () => {
    const manifest = await runWith();
    expect(manifest.accounting).toEqual([
      {
        input: "cases",
        read: 4,
        emitted: 1,
        reported: 0,
        notSelected: {
          "no defendant names the agency": 1,
          "no officer linked": 2,
        },
      },
    ]);
  });

  it("emits the licensing authority of each state it read agencies for, with no finding when no case was left out", async () => {
    const { byKind } = await runFiles({
      "a1.cases.json": envelope,
      "a2.cases.json": {
        agency: { id: "a2", name: "Duluth Police Department", state: "mn" },
        cases: [],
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

  it("emits no case and reports a finding on the state's licensing authority for a case that names a known officer and has no title or no filing date", async () => {
    const { manifest, byKind, logs } = await runFiles({
      "a1.cases.json": {
        agency: austin,
        cases: [
          austinCase(700, { name: " ", filing_date: "2023-08-01" }),
          austinCase(800, { name: "Roe v. Austin", filing_date: "unknown" }),
          austinCase(900, { clearinghouse_link: "" }),
        ],
      },
    });
    expect(byKind.CivilCases).toEqual({});
    expect(byKind.CivilCasePersonnel).toEqual({});
    expect(byKind.CivilCaseLinks).toEqual({});
    expect(logs).toContain(
      "net/clearinghouse/api: case 700 (https://clearinghouse.net/case/700) left out: names an officer (ao-1) but has no title; reported on the licensing authority of TX.",
    );
    expect(byKind.LicensingAuthorities.tx.metadata?.defects).toEqual([
      {
        code: "civil-case-not-buildable",
        type: "warning",
        field: "civil_cases",
        value: { name: " ", filing_date: "2023-08-01", filing_year: null },
        message:
          "Civil case 700 in the Civil Rights Litigation Clearinghouse names an officer listed here, but the case is not listed because the Clearinghouse gives it no title.",
        evidence: [{ url: "https://clearinghouse.net/case/700" }],
        source_namespace: "net/clearinghouse/api",
        source_record_id: "700",
      },
      {
        code: "civil-case-not-buildable",
        type: "warning",
        field: "civil_cases",
        value: {
          name: "Roe v. Austin",
          filing_date: "unknown",
          filing_year: null,
        },
        message:
          'Civil case 800 (Roe v. Austin) in the Civil Rights Litigation Clearinghouse names an officer listed here, but the case is not listed because the Clearinghouse gives it a filing date that is not a date ("unknown").',
        evidence: [{ url: "https://clearinghouse.net/case/800" }],
        source_namespace: "net/clearinghouse/api",
        source_record_id: "800",
      },
      {
        code: "civil-case-not-buildable",
        type: "warning",
        field: "civil_cases",
        value: { name: null, filing_date: null, filing_year: null },
        message:
          "Civil case 900 in the Civil Rights Litigation Clearinghouse names an officer listed here, but the case is not listed because the Clearinghouse gives it no title and no filing date.",
        evidence: [{ file: "a1.cases.json", case: "900" }],
        source_namespace: "net/clearinghouse/api",
        source_record_id: "900",
      },
    ]);
    expect(manifest.accounting).toEqual([
      {
        input: "cases",
        read: 3,
        emitted: 0,
        reported: 3,
        notSelected: {
          "no defendant names the agency": 0,
          "no officer linked": 0,
        },
      },
    ]);
  });

  it("passes the filing year itself when the filing date cannot be read, and null when there is neither; leaves out and logs each case with no filing date that can be read", async () => {
    const data = fakeData();
    const { byKind, logs } = await runFiles(
      {
        "a1.cases.json": {
          agency: austin,
          cases: [
            austinCase(1, { name: "A", filing_year: 2019 }),
            austinCase(2, {
              name: "B",
              filing_date: "2023-13-01",
              filing_year: 2023,
            }),
            austinCase(3, { name: "C" }),
          ],
        },
      },
      data,
    );
    expect(
      data.calls
        .filter(({ text }) => text === "John Smith")
        .map(({ recordDate }) => recordDate),
    ).toEqual([
      { value: "2019", kind: "filed" },
      { value: "2023", kind: "filed" },
      null,
    ]);
    // No filing date is made up: a case with only a year, or an impossible
    // date, is left out.
    expect(byKind.CivilCases).toEqual({});
    expect(logs).toContain(
      "net/clearinghouse/api: case 1 (https://clearinghouse.net/case/1) left out: names an officer (ao-1) but has only a filing year (2019); reported on the licensing authority of TX.",
    );
    expect(logs).toContain(
      `net/clearinghouse/api: case 2 (https://clearinghouse.net/case/2) left out: names an officer (ao-1) but has a filing date that is not a real day ("2023-13-01"); reported on the licensing authority of TX.`,
    );
    expect(logs).toContain(
      "net/clearinghouse/api: case 3 (https://clearinghouse.net/case/3) left out: names an officer (ao-1) but has no filing date; reported on the licensing authority of TX.",
    );
    expect(
      (
        byKind.LicensingAuthorities.tx.metadata?.defects as {
          code: string;
          message: string;
        }[]
      ).map(({ code, message }) => [code, message]),
    ).toEqual([
      [
        "civil-case-not-buildable",
        "Civil case 1 (A) in the Civil Rights Litigation Clearinghouse names an officer listed here, but the case is not listed because the Clearinghouse gives it only a filing year (2019).",
      ],
      [
        "civil-case-not-buildable",
        'Civil case 2 (B) in the Civil Rights Litigation Clearinghouse names an officer listed here, but the case is not listed because the Clearinghouse gives it a filing date that is not a real day ("2023-13-01").',
      ],
      [
        "civil-case-not-buildable",
        "Civil case 3 (C) in the Civil Rights Litigation Clearinghouse names an officer listed here, but the case is not listed because the Clearinghouse gives it no filing date.",
      ],
    ]);
  });

  it("logs a filing date that cannot be read when it passes the filing year to officer matching, and leaves the case out", async () => {
    const { logs, byKind } = await runFiles(
      {
        "a1.cases.json": {
          agency: austin,
          cases: [
            austinCase(2, {
              name: "B",
              filing_date: "2023-02-30",
              filing_year: 2023,
            }),
          ],
        },
      },
      fakeData(),
    );
    expect(logs).toContain(
      'net/clearinghouse/api: the filing date "2023-02-30" of case 2 is not a date, so its filing year 2023 is used for officer matching only.',
    );
    expect(byKind.CivilCases).toEqual({});
    expect(byKind.CivilCasePersonnel).toEqual({});
    expect(logs).toContain(
      'net/clearinghouse/api: case 2 (https://clearinghouse.net/case/2) left out: names an officer (ao-1) but has a filing date that is not a real day ("2023-02-30"); reported on the licensing authority of TX.',
    );
  });

  it("names truthfully why a filing date that is a year alone, a month, or not a date gives no filing day", async () => {
    const data = fakeData();
    const { byKind, logs } = await runFiles(
      {
        "a1.cases.json": {
          agency: austin,
          cases: [
            austinCase(4, {
              name: "D",
              filing_date: "2023",
              filing_year: 2023,
            }),
            austinCase(5, {
              name: "E",
              filing_date: "2023-05",
              filing_year: 2023,
            }),
            austinCase(6, { name: "F", filing_date: "unknown" }),
          ],
        },
      },
      data,
    );
    expect(
      data.calls
        .filter(({ text }) => text === "John Smith")
        .map(({ recordDate }) => recordDate),
    ).toEqual([
      { value: "2023", kind: "filed" },
      { value: "2023-05", kind: "filed" },
      null,
    ]);
    expect(byKind.CivilCases).toEqual({});
    expect(logs).toContain(
      'net/clearinghouse/api: the filing date "unknown" of case 6 is not a date, and the case has no filing year, so officer matching uses no date.',
    );
    expect(
      (
        byKind.LicensingAuthorities.tx.metadata?.defects as {
          message: string;
        }[]
      ).map(({ message }) => message.replace(/^.* gives it /, "")),
    ).toEqual([
      'a filing date that is a year alone ("2023").',
      'a filing date with no day ("2023-05").',
      'a filing date that is not a date ("unknown").',
    ]);
    expect(logs).toContain(
      'net/clearinghouse/api: case 5 (https://clearinghouse.net/case/5) left out: names an officer (ao-1) but has a filing date with no day ("2023-05"); reported on the licensing authority of TX.',
    );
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
        runFiles(
          { "a1.cases.json": envelope },
          {
            ...data,
            resolvePersonnel: async (queries: PersonnelQuery[]) =>
              change(await resolvePersonnel(queries)) as Awaited<
                ReturnType<typeof resolvePersonnel>
              >,
          },
        ),
      ).rejects.toThrow(
        /^net\/clearinghouse\/api: \d+ officer answer\(s\) for \d+ queries \(invariant broken\)\.$/,
      );
    },
  );

  it("logs why a case that names the agency has no link", async () => {
    const { logs } = await runFiles({ "a1.cases.json": envelope });
    expect(logs).toContain(
      "net/clearinghouse/api: case 300 left out: no officer linked: no name found.",
    );
    expect(logs).toContain(
      "net/clearinghouse/api: case 600 left out: no officer linked: no-officer 1.",
    );
    // Spec "Left out before names are looked for": no defendant of case 500
    // names the agency, so it gets no line.
    expect(logs.join("\n")).not.toContain("case 500");
  });

  it("reports a case left out of two agencies' files once on the authority and counts it at each file", async () => {
    const untitled = austinCase(700, { name: "", filing_date: "2023-08-01" });
    const { manifest, byKind } = await runFiles({
      "a1.cases.json": { agency: austin, cases: [untitled] },
      "a9.cases.json": {
        agency: { id: "a9", name: "Austin Fire Marshal", state: "TX" },
        cases: [untitled],
      },
    });
    expect(
      byKind.LicensingAuthorities.tx.metadata?.defects?.map(
        (f: { source_record_id: string }) => f.source_record_id,
      ),
    ).toEqual(["700"]);
    expect(manifest.accounting[0]).toMatchObject({ read: 2, reported: 2 });
  });

  it("counts, and does not report, a case with no title and no linked officer", async () => {
    const { manifest, byKind } = await runFiles(
      {
        "a1.cases.json": {
          agency: austin,
          cases: [austinCase(700, { name: "", filing_date: "2023-08-01" })],
        },
      },
      fakeData({}),
    );
    expect(byKind.LicensingAuthorities.tx.metadata?.defects).toEqual([]);
    expect(manifest.accounting[0]).toMatchObject({
      read: 1,
      reported: 0,
      notSelected: { "no officer linked": 1 },
    });
  });

  it.each([
    ["ID", { name: "Austin Police Department", state: "TX" }],
    ["name", { id: "a1", state: "TX" }],
    ["state", { id: "a1", name: "Austin Police Department" }],
  ])("throws naming a file whose agency has no %s", async (_field, agency) => {
    await expect(
      runFiles({ "bad.cases.json": { agency, cases: [] } }),
    ).rejects.toThrow(/bad\.cases\.json has no agency ID, name or state\./);
  });

  it("throws naming a file that has no list of cases", async () => {
    await expect(
      runFiles({
        "bad.cases.json": { agency: austin } as unknown as Envelope,
      }),
    ).rejects.toThrow(/bad\.cases\.json has no list of cases\./);
  });

  it("throws naming a case that has no ID", async () => {
    await expect(
      runFiles({
        "a1.cases.json": {
          agency: austin,
          cases: [
            austinCase(100, {
              name: "Doe v. Austin",
              filing_date: "2023-05-01",
            }),
            { name: "No ID v. Austin", filing_date: "2023-05-01" },
          ],
        },
      }),
    ).rejects.toThrow(/a1\.cases\.json case 2 has no ID\./);
  });

  it.each([
    ["an ID", { id: { n: 7 } }, "id: Invalid input"],
    ["a title", { name: 7 }, "name: Invalid input"],
    ["a court", { court: 7 }, "court: Invalid input"],
    [
      "a termination date",
      { terminating_date: 20230501 },
      "terminating_date: Invalid input",
    ],
    ["a summary", { summary: 7 }, "summary: Invalid input"],
    ["a short summary", { summary_short: 7 }, "summary_short: Invalid input"],
    [
      "a prevailing party",
      { prevailing_party: 7 },
      "prevailing_party: Invalid input",
    ],
    [
      "a Clearinghouse link",
      { clearinghouse_link: 7 },
      "clearinghouse_link: Invalid input",
    ],
    [
      "a defendant list",
      { case_defendants: "Austin" },
      "case_defendants: Invalid input",
    ],
    [
      "a defendant institution",
      { case_defendants: [{ institution: 7 }] },
      "case_defendants.0.institution: Invalid input",
    ],
    [
      "a defendant county",
      { case_defendants: [{ name: "Austin", institution_county: 7 }] },
      "case_defendants.0.institution_county: Invalid input",
    ],
    [
      "a main-docket flag",
      { dockets: [{ is_main_docket: "yes" }] },
      "dockets.0.is_main_docket: Invalid input",
    ],
    [
      "a docket number",
      { dockets: [{ docket_number_manual: 7 }] },
      "dockets.0.docket_number_manual: Invalid input",
    ],
  ])(
    "throws for a case with %s of the wrong type, saved or not: the acquire checks the shape (invariant broken; owner, 2026-12-22)",
    async (_kind, fields, problem) => {
      const thrown = await runFiles({
        "a1.cases.json": {
          agency: austin,
          cases: [
            austinCase(100, {
              name: "Doe v. Austin",
              filing_date: "2023-05-01",
              case_defendants: [],
              ...fields,
            } as never),
          ],
        },
      }).then(
        () => undefined,
        (error: Error) => error,
      );
      expect(thrown?.message).toMatch(
        /a1\.cases\.json case 1, ID .+, does not have the expected shape \(.*\), with .* \(invariant broken\)\.$/,
      );
      expect(thrown?.message).toContain(problem);
    },
  );
  it.each([
    ["a filing date", { filing_date: 20230501 }, "filing_date: Invalid input"],
    ["a filing year", { filing_year: "2023" }, "filing_year: Invalid input"],
  ])(
    "throws for a saved case with %s of the wrong type (invariant broken; owner, 2026-12-22: saved cases only)",
    async (_kind, fields, problem) => {
      const thrown = await runFiles({
        "a1.cases.json": {
          agency: austin,
          cases: [
            austinCase(100, {
              name: "Doe v. Austin",
              filing_date: "2023-05-01",
              ...fields,
            } as never),
          ],
        },
      }).then(
        () => undefined,
        (error: Error) => error,
      );
      expect(thrown?.message).toMatch(
        /a1\.cases\.json case 1, ID 100, does not have the expected shape \(.*\), with .* \(invariant broken\)\.$/,
      );
      expect(thrown?.message).toContain(problem);
    },
  );

  it.each([
    ["names no officer", { filing_date: 20230501, case_defendants: [] }],
    [
      "has a filing year of the wrong type and links no officer",
      {
        filing_year: "2023",
        case_defendants: [
          { institution: "Austin Police Department" },
          { name: "Mary Jones" },
        ],
      },
    ],
    [
      "links an officer but has no title, with a filing date of the wrong type",
      { name: "", filing_date: 20230501 },
    ],
    [
      "has a filing date of the wrong type and does not name the agency",
      {
        filing_date: 20230501,
        case_defendants: [
          { institution: "Dallas Police Department" },
          { name: "John Smith" },
        ],
      },
    ],
  ])(
    "does not check the filing date or year of a case that is not saved: one that %s (owner, 2026-12-22)",
    async (_kind, fields) => {
      const { byKind } = await runFiles({
        "a1.cases.json": {
          agency: austin,
          cases: [
            austinCase(100, { name: "Doe v. Austin", ...fields } as never),
          ],
        },
      });
      expect(byKind.CivilCases).toEqual({});
    },
  );

  it("reports a case that links an officer, has no title and a filing date of the wrong type as not buildable for no title", async () => {
    const { byKind } = await runFiles({
      "a1.cases.json": {
        agency: austin,
        cases: [austinCase(100, { name: "", filing_date: 20230501 } as never)],
      },
    });
    expect(byKind.CivilCases).toEqual({});
    expect(byKind.LicensingAuthorities.tx.metadata?.defects).toEqual([
      {
        code: "civil-case-not-buildable",
        type: "warning",
        field: "civil_cases",
        value: { name: "", filing_date: 20230501, filing_year: null },
        message:
          "Civil case 100 in the Civil Rights Litigation Clearinghouse names an officer listed here, but the case is not listed because the Clearinghouse gives it no title.",
        evidence: [{ url: "https://clearinghouse.net/case/100" }],
        source_namespace: "net/clearinghouse/api",
        source_record_id: "100",
      },
    ]);
  });

  it.each([
    [
      { filing_date: 20230501 },
      "net/clearinghouse/api: case 100 has a filing_date of the wrong type (20230501), so officer matching does not use it.",
    ],
    [
      { filing_date: "2023-05-01", filing_year: "2023" },
      'net/clearinghouse/api: case 100 has a filing_year of the wrong type ("2023"), so officer matching does not use it.',
    ],
  ])(
    "logs a filing date or year of the wrong type on a case that is not saved (%o)",
    async (fields, line) => {
      const { byKind, logs } = await runFiles({
        "a1.cases.json": {
          agency: austin,
          cases: [
            austinCase(100, {
              name: "Doe v. Austin",
              case_defendants: [
                { institution: "Austin Police Department" },
                { name: "Mary Jones" },
              ],
              ...fields,
            } as never),
          ],
        },
      });
      expect(byKind.CivilCases).toEqual({});
      expect(
        logs.filter((message) => message.includes("of the wrong type")),
      ).toEqual([line]);
    },
  );

  it("names the case ID and the value of a filing date of the wrong type (drift 10)", async () => {
    const thrown = await runFiles({
      "a1.cases.json": {
        agency: austin,
        cases: [
          austinCase(100, {
            name: "Doe v. Austin",
            filing_date: 20230501,
          } as never),
        ],
      },
    }).then(
      () => undefined,
      (error: Error) => error,
    );
    expect(thrown?.message).toMatch(
      /a1\.cases\.json case 1, ID 100, does not have the expected shape \(filing_date: .*\), with filing_date 20230501 \(invariant broken\)\.$/,
    );
  });

  it.each([
    [
      "a termination date that is not a real day",
      { filing_date: "2023-05-01", terminating_date: "2023-02-30" },
      'net/clearinghouse/api: <file> case 100 has a termination date that is not a real day: "2023-02-30".',
    ],
    [
      "a termination date that is not a date",
      { filing_date: "2023-05-01", terminating_date: "unknown" },
      'net/clearinghouse/api: <file> case 100 has a termination date that is not a real day: "unknown".',
    ],
  ])(
    "throws naming the file, the case and the value of %s",
    async (_kind, fields, message) => {
      const thrown = await runFiles({
        "a1.cases.json": {
          agency: austin,
          cases: [austinCase(100, { name: "Doe v. Austin", ...fields })],
        },
      }).then(
        () => undefined,
        (error: Error) => error,
      );
      expect(thrown?.message.replace(/ \S*a1\.cases\.json /, " <file> ")).toBe(
        message,
      );
    },
  );

  it.each([
    [
      "a termination date that is not a real day",
      { terminating_date: "unknown" },
    ],
  ])(
    "checks %s only in a case that is saved, not in one that names no defendant of the agency (owner, 2026-12-21)",
    async (_kind, fields) => {
      const { byKind } = await runFiles({
        "a1.cases.json": {
          agency: austin,
          cases: [
            austinCase(100, {
              name: "Doe v. Austin",
              filing_date: "2023-05-01",
              ...fields,
              case_defendants: [],
            }),
          ],
        },
      });
      expect(byKind.CivilCases).toEqual({});
    },
  );

  it.each([
    [
      "a termination date that is not a real day",
      { terminating_date: "unknown" },
    ],
  ])(
    "does not check %s in a linked case that is not written out because it has no title (owner, 2026-12-22)",
    async (_kind, fields) => {
      const { byKind } = await runFiles({
        "a1.cases.json": {
          agency: austin,
          cases: [
            austinCase(100, {
              name: "",
              filing_date: "2023-05-01",
              ...fields,
            }),
          ],
        },
      });
      expect(byKind.CivilCases).toEqual({});
    },
  );

  it("writes a termination date that is a real day as that day", async () => {
    const { byKind } = await runFiles({
      "a1.cases.json": {
        agency: austin,
        cases: [
          austinCase(100, {
            name: "Doe v. Austin",
            filing_date: "2023-05-01",
            terminating_date: "2024-01-31T00:00:00Z",
          }),
        ],
      },
    });
    expect(
      Object.values(byKind.CivilCases).map(
        (record) =>
          (record as { spec: { date_terminated: unknown } }).spec
            .date_terminated,
      ),
    ).toEqual(["2024-01-31"]);
  });

  it("fails when an input folder cannot be read", async () => {
    await expect(
      transform({
        paths: [path.join(tmpdir(), "clearinghouse-no-such-folder")],
        readXlsx,
        state: tmpdir(),
        emit: async () => {},
        data: fakeData(),
      }),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("emits one case for a case found in two agencies' files with the same content", async () => {
    const shared = austinCase(100, {
      name: "Doe v. Austin",
      filing_date: "2023-05-01",
    });
    const { manifest, byKind } = await runFiles({
      "a1.cases.json": { agency: austin, cases: [shared] },
      "a9.cases.json": {
        agency: { id: "a9", name: "Austin Fire Marshal", state: "TX" },
        cases: [shared],
      },
    });
    expect(Object.keys(byKind.CivilCases)).toEqual(["txwd:1:23-cv-100"]);
    expect(manifest.accounting[0]).toMatchObject({ read: 2, emitted: 2 });
  });

  it("matches a case in two agency files against both agencies: a link found only at the second is kept (ruling B)", async () => {
    const shared = austinCase(100, {
      name: "Doe v. Austin",
      filing_date: "2023-05-01",
    });
    const calls: PersonnelQuery[] = [];
    const { byKind } = await runFiles(
      {
        "a1.cases.json": { agency: austin, cases: [shared] },
        "a9.cases.json": {
          agency: { id: "a9", name: "Austin Fire Marshal", state: "TX" },
          cases: [shared],
        },
      },
      {
        calls,
        resolvePersonnel: personnelResolver((query) => {
          calls.push(query);
          return query.text === "John Smith" && query.agencyIds.includes("a9")
            ? "ao-9"
            : undefined;
        }),
      },
    );
    expect(calls.map((query) => query.agencyIds)).toEqual(
      expect.arrayContaining([["a1"], ["a9"]]),
    );
    expect(JSON.stringify(byKind.CivilCasePersonnel ?? {})).toContain("ao-9");
  });

  it("throws naming the case and both files when a case is repeated with different content", async () => {
    await expect(
      runFiles({
        "a1.cases.json": {
          agency: austin,
          cases: [
            austinCase(100, {
              name: "Doe v. Austin",
              filing_date: "2023-05-01",
            }),
          ],
        },
        "a9.cases.json": {
          agency: { id: "a9", name: "Austin Fire Marshal", state: "TX" },
          cases: [
            austinCase(100, {
              name: "Doe v. Austin",
              filing_date: "2023-05-02",
            }),
          ],
        },
      }),
    ).rejects.toThrow(
      /net\/clearinghouse\/api: case txwd:1:23-cv-100 in .*a9\.cases\.json differs from the same case in .*a1\.cases\.json\./,
    );
  });

  it("stops, naming the agency, on an agency whose name has no distinctive word (owner, 2026-11-19)", async () => {
    await expect(
      runFiles({
        "a5.cases.json": {
          agency: {
            id: "a5",
            name: "Department of Public Safety",
            state: "TX",
          },
          cases: [],
        },
      }),
    ).rejects.toThrow(
      "net/clearinghouse/api: agency Department of Public Safety (a5) has no distinctive word in its name, so no case can be matched to it.",
    );
  });

  it("keeps a dotted acronym as one distinctive word: L.C.R.A. is lcra (owner, 2026-11-19)", async () => {
    const lcraCase = (id: number, institution: string) => ({
      id,
      name: `Doe ${id} v. LCRA`,
      court: "Western District of Texas",
      filing_date: "2023-05-01",
      filing_year: 2023,
      dockets: [
        {
          court: "Western District of Texas",
          is_main_docket: true,
          docket_number_manual: `1:23-cv-${id}`,
        },
      ],
      case_defendants: [{ institution }, { name: "John Smith" }],
    });
    const { manifest, byKind } = await runFiles({
      "a6.cases.json": {
        agency: {
          id: "a6",
          name: "L.C.R.A. Public Safety Department",
          state: "TX",
        },
        cases: [
          lcraCase(701, "LCRA"),
          lcraCase(702, "L.C.R.A. Rangers"),
          lcraCase(703, "Austin Police Department"),
        ],
      },
    });
    expect(Object.keys(byKind.CivilCases).sort()).toEqual([
      "txwd:1:23-cv-701",
      "txwd:1:23-cv-702",
    ]);
    expect(manifest.accounting[0]).toEqual({
      input: "cases",
      read: 3,
      emitted: 2,
      reported: 0,
      notSelected: {
        "no defendant names the agency": 1,
        "no officer linked": 0,
      },
    });
  });
});
