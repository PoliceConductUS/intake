import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse } from "csv-parse/sync";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  defaultDatabaseClientFactory,
  type DatabaseClient,
} from "../../../src/cli/database/index.js";
import { buildSourceCallCache } from "../../../src/cli/service-clients.js";
import { createSourceNameToCanonicalIdLedger } from "../../../src/cli/state/source-name-to-canonical-id/index.js";
import {
  arrestOfficerMatchRequest,
  createTransformDataContext,
  matchRequest,
} from "../../../src/cli/transform/personnel-resolver.js";
import type {
  ArrestOfficerEntry,
  ArrestOfficerRole,
} from "../../../src/cli/transform/source-transform.js";
import {
  startIntakeDatabase,
  type IntakeDatabase,
} from "../database/intake-postgres.js";

// The link of arrest officers by TCOLE ID, the plain case of a badge, the
// filling and its saved match (`link-arrests-by-badge` decisions 1 to 3),
// against the real schema, a real source-name mapping and a real call cache.
// Officer names are the ones the design names; every booking is synthetic.

const NAMESPACE = "test/arrests";
const TCOLE = "gov/texas/tcole";

let database: IntakeDatabase;
let client: DatabaseClient;
const workspaces: string[] = [];

beforeAll(async () => {
  database = await startIntakeDatabase();
  await database.query(`
    insert into public.location_path(location_path_id,path,level,display_name,parent_location_path_id,segment,state_code)
      values ('lp-tx','/tx/','state','Texas',null,'tx','TX'),
             ('lp-tx-area','/tx/test-county/','administrative_area','Test County','lp-tx','test-county',null),
             ('lp-tx-place','/tx/test-county/test-city/','place','Test City','lp-tx-area','test-city',null);
  `);
  client = defaultDatabaseClientFactory(database.connectionString);
  await client.connect();
}, 180_000);
afterAll(async () => {
  await client?.end();
  await database?.stop();
  await Promise.all(
    workspaces.map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

type Person = {
  key: string;
  first: string;
  middle?: string;
  last: string;
  /** The `PUBLIC_GUID` in the person's provenance; none when undefined. */
  guid?: string;
  /** False: the TCOLE roster has no `Personnel` record of the person. */
  onRoster?: boolean;
  /** The agency_personnel rows; one that started 2015-01-01 by default. */
  rows?: { key: string; start: string; badge?: string }[];
};

let agencies = 0;

/** An agency with its people, in its own workspace. */
async function agencyWith(people: Person[]) {
  const tag = `a${++agencies}`;
  const workspace = await mkdtemp(path.join(tmpdir(), "arrest-officers-"));
  workspaces.push(workspace);
  const ledger = createSourceNameToCanonicalIdLedger({ rootDir: workspace });
  const cache = buildSourceCallCache({ workspace, namespace: NAMESPACE });
  const agencyRow = `${tag}-agency`;
  await database.query(
    `insert into public.agency(id,name,city,state,address,zip_code,latitude,longitude,slug,location_path_id)
       values ($1,$2,'Test City','TX','1 Test St','00001',1,1,$1,'lp-tx-place')`,
    [agencyRow, `Test Police ${tag}`],
  );
  const agencyId = await ledger.findOrCreate(
    NAMESPACE,
    "Agency",
    `own-${agencyRow}`,
    async () => agencyRow,
  );
  expect(agencyId).toBe(agencyRow);

  async function add(person: Person): Promise<void> {
    const personnelId = `${tag}-p-${person.key}`;
    const provenance =
      person.guid === undefined
        ? {}
        : {
            first_name: {
              value: person.first,
              effective_value: person.first,
              source_namespace: TCOLE,
              source_record_id: person.guid,
            },
          };
    await database.query(
      `insert into public.personnel(id,first_name,middle_name,last_name,slug,data_source_values)
         values ($1,$2,$3,$4,$1,$5)`,
      [
        personnelId,
        person.first,
        person.middle ?? null,
        person.last,
        JSON.stringify(provenance),
      ],
    );
    if (person.guid !== undefined && person.onRoster !== false)
      await ledger.findOrCreate(
        TCOLE,
        "Personnel",
        person.guid,
        async () => personnelId,
      );
    for (const row of person.rows ?? [{ key: person.key, start: "2015-01-01" }])
      await database.query(
        `insert into public.agency_personnel(id,agency_id,personnel_id,title,start_date,badge_number,data_source_values,labels)
           values ($1,$2,$3,'Peace Officer',$4,$5,'{}','[]')`,
        [
          `${tag}-ap-${row.key}`,
          agencyRow,
          personnelId,
          row.start,
          row.badge ?? null,
        ],
      );
  }
  for (const person of people) await add(person);

  const lines: string[] = [];
  /** The source's own ID of an agency_personnel row. */
  const own = (rowKey: string) =>
    ledger.sourceIdFor(NAMESPACE, "AgencyPersonnel", `${tag}-ap-${rowKey}`);

  async function run(entries: ArrestOfficerEntry[]) {
    const data = createTransformDataContext({
      client,
      ledger: createSourceNameToCanonicalIdLedger({ rootDir: workspace }),
      namespace: NAMESPACE,
      readNames: async () => {
        throw new Error("AI is never asked about an arrest officer.");
      },
      logger: { info: (line) => lines.push(line) },
      cache,
      commandId: "transform-1",
      intakeVersion: () => "test",
      now: () => new Date("2026-12-27T00:00:00Z"),
    });
    const result = await data.linkArrestOfficers!({
      agencyId: `own-${agencyRow}`,
      bookings: new Set(entries.map(({ booking }) => booking)).size,
      entries,
    });
    const files = new Map(
      data.stateFiles().map(({ name, content }) => [name, content]),
    );
    return {
      ...result,
      report: JSON.parse(files.get("arrest-badge-report.json")!) as Report,
      csv: files.get("arrest-officer-tcole-ids.csv")!,
      rows: parse(files.get("arrest-officer-tcole-ids.csv")!, {
        columns: true,
      }) as Record<string, string>[],
    };
  }

  /** Every `CallResult` file of the workspace with its SHA-256. */
  async function callResults(): Promise<Record<string, string>> {
    const found: Record<string, string> = {};
    for (const entry of await readdir(workspace, {
      recursive: true,
      withFileTypes: true,
    })) {
      const file = path.join(entry.parentPath, entry.name);
      if (!entry.isFile() || !file.includes(`${path.sep}CallResult${path.sep}`))
        continue;
      found[path.relative(workspace, file)] = createHash("sha256")
        .update(await readFile(file))
        .digest("hex");
    }
    return found;
  }

  /** Saves a name match as the shared name matching saved one. */
  async function saveNameMatch(text: string, rowKey: string): Promise<void> {
    await cache.appendOutcome(matchRequest(`own-${agencyRow}`, text), {
      status: "succeeded",
      startedAt: "2026-12-20T00:00:00.000Z",
      completedAt: "2026-12-20T00:00:01.000Z",
      response: { results: [{ agencyPersonnelId: await own(rowKey) }] },
      commandId: "earlier-transform",
      intakeVersion: "test",
    });
  }

  return {
    tag,
    agencyId: `own-${agencyRow}`,
    agencyRow,
    workspace,
    cache,
    add,
    own,
    run,
    callResults,
    saveNameMatch,
    lines,
  };
}

type Report = {
  totals: Record<string, unknown>;
  badges: { badge: string; kind: string; officer: string | null }[];
  badgeNumbersSet: { officer: string; badgeNumber: string }[];
  badgeNumberIsAnotherValue: {
    officer: string;
    badgeNumber: string;
    plainCaseBadge: string;
  }[];
  entriesWithNoTcoleId: Record<
    string,
    { badge: string; name: string | null; entries: number; reason: string }[]
  >;
  officersWithNoTcoleRecord: { officer: string; entries: number }[];
  fileIdIsNotTheSavedMatch: Record<string, unknown>[];
  loadedLinkIsNotTheRuns: Record<string, unknown>[];
  savedNameMatchIsNotTheRuns: Record<string, unknown>[];
  listForTheAgency: Record<string, unknown>[];
};

let bookings = 0;
const entry = (
  role: ArrestOfficerRole,
  badge: string,
  name: string | null,
  date = "2022-06-01",
  tcolePublicGuid: string | null = null,
): ArrestOfficerEntry => ({
  booking: `B${++bookings}`,
  role,
  badge,
  name,
  date,
  cells: 1,
  tcolePublicGuid,
});

const torres: Person = {
  key: "torres",
  first: "Arturo",
  last: "Torres",
  guid: "1609464",
};
const torresL: Person = {
  key: "torres-l",
  first: "Arturo",
  middle: "L",
  last: "Torres",
  guid: "1551153",
};
const jones: Person = {
  key: "jones",
  first: "Matthew",
  last: "Jones",
  guid: "2004",
};
const kennemur: Person = {
  key: "kennemur",
  first: "Jerrod",
  last: "Kennemur",
  guid: "2003",
};
const foust: Person = {
  key: "foust",
  first: "Sabine",
  middle: "M",
  last: "Foust",
  guid: "1606587",
};
const weinschreider: Person = {
  key: "weinschreider",
  first: "Joshua",
  middle: "G",
  last: "Weinschreider",
  guid: "2002",
};

// Badge 1198 is the plain-case badge of Matthew Jones: his name holds it from
// 2020 to 2026.
const jonesHolds1198 = () => [
  entry("arresting", "1198", "JONES,MATTHEW", "2020-01-01"),
  entry("arresting", "1198", "JONES,MATTHEW", "2026-01-01"),
];

describe("the filling: one test for each row of the table of decision 3", () => {
  test("the badge and the name name one officer: by badge and name", async () => {
    const agency = await agencyWith([torres, torresL]);
    const entries = [
      entry("arresting", "1257", "TORRES,ARTURO"),
      entry("assisting", "1268", "TORRES,ARTURO L"),
    ];
    const { links, rows } = await agency.run(entries);
    expect(links).toEqual([
      {
        tcolePublicGuid: "1609464",
        filledBy: "badge and name",
        agencyPersonnelId: await agency.own("torres"),
      },
      {
        tcolePublicGuid: "1551153",
        filledBy: "badge and name",
        agencyPersonnelId: await agency.own("torres-l"),
      },
    ]);
    expect(rows).toEqual([
      {
        booking_no: entries[0]!.booking,
        role: "arresting",
        badge: "1257",
        name: "TORRES,ARTURO",
        tcole_public_guid: "1609464",
        filled_by: "badge and name",
      },
      {
        booking_no: entries[1]!.booking,
        role: "assisting",
        badge: "1268",
        name: "TORRES,ARTURO L",
        tcole_public_guid: "1551153",
        filled_by: "badge and name",
      },
    ]);
  });

  test("the badge names an officer and the entry has no name: by badge alone", async () => {
    const agency = await agencyWith([torres]);
    const { links } = await agency.run([
      entry("arresting", "1257", "TORRES,ARTURO"),
      entry("booking", "1257", null),
    ]);
    expect(links[1]).toEqual({
      tcolePublicGuid: "1609464",
      filledBy: "badge alone",
      agencyPersonnelId: await agency.own("torres"),
    });
  });

  test("the badge names one officer and the name another: empty, and listed", async () => {
    const agency = await agencyWith([jones, kennemur]);
    const { links, report, rows } = await agency.run([
      ...jonesHolds1198(),
      entry("arresting", "1198", "KENNEMUR,JERROD", "2023-03-03"),
    ]);
    expect(links[2]).toEqual({
      tcolePublicGuid: null,
      filledBy: null,
      agencyPersonnelId: null,
    });
    expect(rows[2]).toMatchObject({ tcole_public_guid: "", filled_by: "" });
    expect(report.entriesWithNoTcoleId.arresting).toEqual([
      {
        badge: "1198",
        name: "KENNEMUR,JERROD",
        entries: 1,
        reason: "the badge is one officer's and the name is another's",
      },
    ]);
    expect(report.totals).toMatchObject({
      emptyBadgeOneOfficerNameAnother: {
        arresting: 1,
        assisting: 0,
        transporting: 0,
      },
    });
  });

  test("the badge names an officer and the name nobody: empty, and listed", async () => {
    const agency = await agencyWith([jones]);
    const { links, report } = await agency.run([
      ...jonesHolds1198(),
      entry("transporting", "1198", "MEHDI", "2023-03-03"),
    ]);
    expect(links[2]).toEqual({
      tcolePublicGuid: null,
      filledBy: null,
      agencyPersonnelId: null,
    });
    expect(report.entriesWithNoTcoleId.transporting).toEqual([
      {
        badge: "1198",
        name: "MEHDI",
        entries: 1,
        reason: "the badge is one officer's and the name is no officer's",
      },
    ]);
  });

  test("the badge names nobody and the name an officer: by name alone", async () => {
    const agency = await agencyWith([foust]);
    const { links } = await agency.run([
      entry("arresting", "1249", "HOPSON,SABINE", "2020-01-03"),
      entry("arresting", "1249", "BROWN,SABINE", "2023-02-01"),
      entry("arresting", "1249", "FOUST,SABINE", "2025-03-02"),
    ]);
    expect(links.map(({ filledBy }) => filledBy)).toEqual([
      null,
      null,
      "name alone",
    ]);
    expect(links[2]).toEqual({
      tcolePublicGuid: "1606587",
      filledBy: "name alone",
      agencyPersonnelId: await agency.own("foust"),
    });
  });

  test("the badge names nobody and the name has a saved name match: by a saved name match", async () => {
    const agency = await agencyWith([weinschreider]);
    await agency.saveNameMatch("JOSH WEINSCHREIDER", "weinschreider");
    const { links } = await agency.run([
      entry("arresting", "1244", "WEINSCHREIDER,JOSH"),
      // The same name as another column writes it.
      entry("assisting", "1244", "WEINSCHREIDER, JOSH"),
    ]);
    expect(links).toEqual([
      {
        tcolePublicGuid: "2002",
        filledBy: "saved name match",
        agencyPersonnelId: await agency.own("weinschreider"),
      },
      {
        tcolePublicGuid: "2002",
        filledBy: "saved name match",
        agencyPersonnelId: await agency.own("weinschreider"),
      },
    ]);
  });

  test("the badge and the name name nobody, or the entry has no name: empty", async () => {
    const agency = await agencyWith([
      {
        key: "stump",
        first: "Kenneth",
        middle: "D",
        last: "Stump",
        guid: "1342670",
      },
    ]);
    const { links, report } = await agency.run([
      entry("arresting", "1020", "STUMP,DAVID"),
      entry("booking", "C1245", null),
    ]);
    expect(links.map(({ tcolePublicGuid }) => tcolePublicGuid)).toEqual([
      null,
      null,
    ]);
    expect(report.entriesWithNoTcoleId.arresting).toEqual([
      {
        badge: "1020",
        name: "STUMP,DAVID",
        entries: 1,
        reason: "the badge and the name are no officer's",
      },
    ]);
    expect(report.entriesWithNoTcoleId.booking).toEqual([
      {
        badge: "C1245",
        name: null,
        entries: 1,
        reason: "the badge is no officer's",
      },
    ]);
  });
});

describe("a saved name match", () => {
  test("is not read for a name that is an officer's by the exact-name rule: badge 1257 with TORRES,ARTURO", async () => {
    const agency = await agencyWith([torres, torresL]);
    await agency.saveNameMatch("ARTURO TORRES", "torres-l");
    const before = await agency.callResults();
    const entries = [
      entry("arresting", "1257", "TORRES,ARTURO"),
      entry("arresting", "1257", "TORRES,ARTURO"),
    ];
    const { links, report } = await agency.run(entries);
    expect(links.map(({ tcolePublicGuid }) => tcolePublicGuid)).toEqual([
      "1609464",
      "1609464",
    ]);
    // The saved name match is listed, and is neither changed nor deleted.
    expect(report.savedNameMatchIsNotTheRuns).toEqual([
      {
        name: "TORRES,ARTURO",
        savedOfficer: await agency.own("torres-l"),
        runOfficers: [await agency.own("torres")],
        entries: 2,
      },
    ]);
    const after = await agency.callResults();
    for (const [file, hash] of Object.entries(before))
      expect(after[file]).toBe(hash);
  });

  test("does not fill an entry whose badge names another officer", async () => {
    const agency = await agencyWith([jones, weinschreider]);
    await agency.saveNameMatch("JOSH WEINSCHREIDER", "weinschreider");
    const { links } = await agency.run([
      ...jonesHolds1198(),
      entry("arresting", "1198", "WEINSCHREIDER,JOSH", "2023-03-03"),
    ]);
    expect(links[2]!.tcolePublicGuid).toBeNull();
  });

  test("of a row that is not at the agency names nobody", async () => {
    const agency = await agencyWith([weinschreider]);
    const other = await agencyWith([
      { key: "elsewhere", first: "Josh", last: "Elsewhere", guid: "3001" },
    ]);
    // A saved name match of this agency's text on another agency's row.
    await agency.cache.appendOutcome(
      matchRequest(agency.agencyId, "JOSH WEINSCHREIDER"),
      {
        status: "succeeded",
        startedAt: "2026-12-20T00:00:00.000Z",
        completedAt: "2026-12-20T00:00:01.000Z",
        response: {
          results: [{ agencyPersonnelId: `${other.tag}-ap-elsewhere` }],
        },
        commandId: "earlier-transform",
        intakeVersion: "test",
      },
    );
    const { links } = await agency.run([
      entry("arresting", "1244", "WEINSCHREIDER,JOSH"),
    ]);
    expect(links[0]!.tcolePublicGuid).toBeNull();
  });
});

describe("the saved match of a filled entry", () => {
  test("is a CallResult of the source's namespace, keyed by the agency, the badge and the name as written", async () => {
    const agency = await agencyWith([torres]);
    expect(await agency.callResults()).toEqual({});
    await agency.run([
      entry("arresting", "1257", "TORRES,ARTURO"),
      entry("booking", "1257", null),
    ]);
    const files = Object.keys(await agency.callResults());
    expect(files).toHaveLength(2);
    for (const file of files)
      expect(file).toMatch(
        /^state\/intake\/namespaces\/test\/arrests\/CallResult\//,
      );
    for (const [badge, name, filledBy] of [
      ["1257", "TORRES,ARTURO", "badge and name"],
      ["1257", null, "badge alone"],
    ] as const) {
      const saved = await agency.cache.readCallResult(
        arrestOfficerMatchRequest(agency.agencyId, badge, name),
      );
      expect(saved?.spec.outcomes).toMatchObject([
        {
          status: "succeeded",
          response: {
            agencyPersonnelId: await agency.own("torres"),
            filledBy,
          },
          commandId: "transform-1",
        },
      ]);
    }
    // The name as written is the key: another spelling has no saved match.
    expect(
      await agency.cache.readCallResult(
        arrestOfficerMatchRequest(agency.agencyId, "1257", "TORRES, ARTURO"),
      ),
    ).toBeUndefined();
  });

  test("is used by a second run, which works nothing out, also when an officer with a fitting name was added", async () => {
    const agency = await agencyWith([foust]);
    const entries = [
      entry("arresting", "1249", "HOPSON,SABINE", "2020-01-03"),
      entry("arresting", "1249", "FOUST,SABINE", "2025-03-02"),
    ];
    const first = await agency.run(entries);
    expect(first.links[1]!.tcolePublicGuid).toBe("1606587");
    // By the exact-name rule alone, "FOUST,SABINE" is now the officer with no
    // middle name.
    await agency.add({
      key: "foust-2",
      first: "Sabine",
      last: "Foust",
      guid: "4001",
    });
    const before = await agency.callResults();
    const second = await agency.run(entries);
    expect(second.links).toEqual(first.links);
    expect(second.csv).toBe(first.csv);
    expect(await agency.callResults()).toEqual(before);
  });

  test("is not written for an entry that gets no officer, and a later run with the officer added fills it", async () => {
    const agency = await agencyWith([jones]);
    const entries = [entry("arresting", "1020", "STUMP,DAVID")];
    expect((await agency.run(entries)).links[0]!.tcolePublicGuid).toBeNull();
    expect(await agency.callResults()).toEqual({});
    await agency.add({
      key: "stump",
      first: "David",
      last: "Stump",
      guid: "4002",
    });
    const { links } = await agency.run(entries);
    expect(links[0]).toMatchObject({
      tcolePublicGuid: "4002",
      agencyPersonnelId: await agency.own("stump"),
    });
    expect(Object.keys(await agency.callResults())).toHaveLength(1);
  });

  test("gives the same entries the same TCOLE IDs and row IDs on every run, and changes no CallResult file when every entry has a saved match", async () => {
    const agency = await agencyWith([torres, torresL, weinschreider]);
    await agency.saveNameMatch("JOSH WEINSCHREIDER", "weinschreider");
    const entries = [
      entry("arresting", "1257", "TORRES,ARTURO"),
      entry("transporting", "1268", "TORRES,ARTURO L"),
      entry("assisting", "1244", "WEINSCHREIDER,JOSH"),
      entry("booking", "1257", null),
    ];
    const first = await agency.run(entries);
    const before = await agency.callResults();
    expect(Object.keys(before)).toHaveLength(5);
    // The same workspace, read again as after the database was loaded again.
    const second = await agency.run(entries);
    expect(second.links).toEqual(first.links);
    expect(second.csv).toBe(first.csv);
    expect(await agency.callResults()).toEqual(before);
  });

  test("leaves every file that was there with the same content when a run saves a new match", async () => {
    const agency = await agencyWith([torres, weinschreider]);
    await agency.saveNameMatch("JOSH WEINSCHREIDER", "weinschreider");
    await agency.run([entry("arresting", "1257", "TORRES,ARTURO")]);
    const before = await agency.callResults();
    await agency.run([
      entry("arresting", "1257", "TORRES,ARTURO"),
      entry("assisting", "1244", "WEINSCHREIDER,JOSH"),
    ]);
    const after = await agency.callResults();
    for (const [file, hash] of Object.entries(before))
      expect(after[file]).toBe(hash);
    expect(Object.keys(after)).toHaveLength(Object.keys(before).length + 1);
  });

  test("is not written for a plain-case badge: nothing says whose a badge is", async () => {
    const agency = await agencyWith([jones]);
    await agency.run([
      entry("arresting", "1198", "MEHDI", "2023-03-03"),
      entry("arresting", "1777", "JONES,MATTHEW", "2020-01-01"),
    ]);
    // One file: the match of the one filled entry.
    expect(Object.keys(await agency.callResults())).toHaveLength(1);
  });
});

describe("a person with no Personnel record in gov/texas/tcole", () => {
  test.each([
    ["has no TCOLE source record in the person's provenance", {}],
    [
      "has a TCOLE source record that the source-name mapping does not have",
      { guid: "5001", onRoster: false },
    ],
  ])("is not filled and is reported: %s", async (_case, about) => {
    const agency = await agencyWith([
      { key: "nora", first: "Nora", last: "Record", ...about },
    ]);
    const { links, report, rows } = await agency.run([
      entry("arresting", "1500", "RECORD,NORA"),
      entry("booking", "1500", null),
    ]);
    expect(links.map(({ tcolePublicGuid }) => tcolePublicGuid)).toEqual([
      null,
      null,
    ]);
    expect(rows.map(({ filled_by }) => filled_by)).toEqual(["", ""]);
    expect(report.officersWithNoTcoleRecord).toEqual([
      { officer: await agency.own("nora"), entries: 2 },
    ]);
    expect(report.entriesWithNoTcoleId.arresting).toEqual([
      {
        badge: "1500",
        name: "RECORD,NORA",
        entries: 1,
        reason: "the officer has no TCOLE roster record",
      },
    ]);
    expect(await agency.callResults()).toEqual({});
  });
});

describe("the lookup by TCOLE ID", () => {
  test("links the person the PUBLIC_GUID is mapped to, on the row that started last", async () => {
    const agency = await agencyWith([
      {
        key: "donahue",
        first: "Lana",
        last: "Donahue",
        guid: "2005",
        rows: [
          { key: "donahue-old", start: "2010-01-01" },
          { key: "donahue-new", start: "2020-01-01" },
        ],
      },
    ]);
    const { links, rows } = await agency.run([
      // The badge and the name name nobody: the file's ID links.
      entry("arresting", "X", "AGENT MILLER", "2022-06-01", "2005"),
      entry("arresting", "1351", "DONAHUE,LANA"),
    ]);
    expect(links).toEqual([
      {
        tcolePublicGuid: "2005",
        filledBy: "file",
        agencyPersonnelId: await agency.own("donahue-new"),
      },
      {
        tcolePublicGuid: "2005",
        filledBy: "badge and name",
        agencyPersonnelId: await agency.own("donahue-new"),
      },
    ]);
    expect(rows[0]).toMatchObject({
      tcole_public_guid: "2005",
      filled_by: "file",
    });
  });

  test.each([
    ["a person of another agency", "3002"],
    ["nobody", "999999"],
  ])(
    "stops for a PUBLIC_GUID of %s, naming the booking, the role and the ID, before anything is saved",
    async (_whose, guid) => {
      const agency = await agencyWith([torres]);
      await agencyWith([
        { key: "other", first: "Dana", last: "Other", guid: "3002" },
      ]);
      const wrong = entry(
        "transporting",
        "1257",
        "TORRES,ARTURO",
        "2022-06-01",
        guid,
      );
      await expect(
        agency.run([entry("arresting", "1257", "TORRES,ARTURO"), wrong]),
      ).rejects.toThrow(
        `test/arrests: the TCOLE ID ${guid} of the transporting officer of booking ${wrong.booking} is not the PUBLIC_GUID of a person with an agency_personnel row at the arresting agency.`,
      );
      expect(await agency.callResults()).toEqual({});
    },
  );

  test("does not read agency_personnel.badge_number: a row with a badge number and an entry with no TCOLE ID give no link", async () => {
    const agency = await agencyWith([
      {
        key: "badge",
        first: "Bea",
        last: "Badge",
        guid: "2006",
        rows: [{ key: "badge", start: "2015-01-01", badge: "777" }],
      },
    ]);
    const { links, badgeNumbers } = await agency.run([
      entry("booking", "777", null),
      entry("arresting", "777", "SOMEONE,ELSE"),
    ]);
    expect(links.map(({ agencyPersonnelId }) => agencyPersonnelId)).toEqual([
      null,
      null,
    ]);
    expect(badgeNumbers).toEqual([]);
  });

  test("links by the file when its TCOLE ID is another officer's than the saved match, which stays, and reports it", async () => {
    const agency = await agencyWith([torres, torresL]);
    const arrest = entry("arresting", "1257", "TORRES,ARTURO");
    await agency.run([arrest]);
    const before = await agency.callResults();
    const { links, report } = await agency.run([
      { ...arrest, tcolePublicGuid: "1551153" },
    ]);
    expect(links).toEqual([
      {
        tcolePublicGuid: "1551153",
        filledBy: "file",
        agencyPersonnelId: await agency.own("torres-l"),
      },
    ]);
    expect(report.fileIdIsNotTheSavedMatch).toEqual([
      {
        booking: arrest.booking,
        role: "arresting",
        badge: "1257",
        name: "TORRES,ARTURO",
        fileOfficer: await agency.own("torres-l"),
        savedOfficer: await agency.own("torres"),
      },
    ]);
    expect(await agency.callResults()).toEqual(before);
  });

  test("reads the loaded links of the agency's arrests, reports each one that is not the run's by the source's own ID, and changes none", async () => {
    const agency = await agencyWith([torres, torresL, jones]);
    const kept = entry("arresting", "1198", "JONES,MATTHEW");
    const moved = entry("arresting", "1257", "TORRES,ARTURO");
    const emptied = entry("arresting", "1020", "STUMP,DAVID");
    expect(
      (await agency.run([kept, moved, emptied])).report.loadedLinkIsNotTheRuns,
    ).toEqual([]);
    const tag = agency.tag;
    for (const [booking, row] of [
      [kept.booking, "jones"],
      [moved.booking, "torres-l"],
      [emptied.booking, "jones"],
    ]) {
      await database.query(
        `insert into public.arrest(id,agency_id,booking_number,arrest_date,source_row_count)
           values ($1,$2,$3,'2022-06-01',1)`,
        [`${tag}-${booking}`, agency.agencyRow, booking],
      );
      await database.query(
        `insert into public.arrest_agency_personnel(id,arrest_id,agency_personnel_id,role,source_officer_name)
           values ($1,$2,$3,'arresting','AS WRITTEN')`,
        [`${tag}-link-${booking}`, `${tag}-${booking}`, `${tag}-ap-${row}`],
      );
    }
    const loaded = () =>
      database.query(
        `select l.id, l.arrest_id, l.agency_personnel_id, l.role, l.source_officer_name, l.xmin::text
           from public.arrest_agency_personnel l where l.id like $1 order by l.id`,
        [`${tag}-link-%`],
      );
    const before = (await loaded()).rows;
    const { links, report } = await agency.run([kept, moved, emptied]);
    // The run still gives each entry the officer of its own TCOLE ID.
    expect(links.map(({ agencyPersonnelId }) => agencyPersonnelId)).toEqual([
      await agency.own("jones"),
      await agency.own("torres"),
      null,
    ]);
    expect(report.loadedLinkIsNotTheRuns).toEqual(
      [
        {
          booking: moved.booking,
          role: "arresting",
          loadedOfficer: await agency.own("torres-l"),
          runOfficer: await agency.own("torres"),
        },
        {
          booking: emptied.booking,
          role: "arresting",
          loadedOfficer: await agency.own("jones"),
          runOfficer: null,
        },
      ].sort((left, right) => (left.booking < right.booking ? -1 : 1)),
    );
    expect((await loaded()).rows).toEqual(before);
  });

  test("compares only the officers of the agency given", async () => {
    const agency = await agencyWith([jones]);
    await agencyWith([torres]);
    const { links, report } = await agency.run([
      entry("arresting", "1257", "TORRES,ARTURO"),
    ]);
    expect(links[0]!.tcolePublicGuid).toBeNull();
    expect(report.totals).toMatchObject({ rosterPeople: 1 });
  });
});
