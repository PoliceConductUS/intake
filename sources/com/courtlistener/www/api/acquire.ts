import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type {
  AcquireAgencyNames,
  AcquireAgencyRecord,
  AcquireDeps,
  SourceAcquire,
} from "../../../../../src/cli/transform/source-transform.js";
import {
  calendarDate,
  isComplaintText,
  latestComplaint,
  type Complaint,
} from "../../../../../src/shared/courtlistener-complaint.js";
import { isRealDay } from "../../../../../src/shared/names/agency-personnel-on-date.js";
import { zodProblems } from "../../../../../src/shared/zod-problems.js";
import {
  formatServiceSkips,
  incompleteAcquire,
} from "../../../../../src/shared/services/client-base.js";
import {
  complaintSearchPhrases,
  isRecord,
  REFRESH_ENTRIES_MS,
  type CourtListenerClient,
  type CourtListenerDocketResult,
  type CourtListenerEntriesResult,
  type CourtListenerPartiesResult,
  type CourtListenerSearchResult,
} from "../../../../../src/shared/services/courtlistener-client.js";

const SOURCE = "com/courtlistener/www/api";
// Every state/territory → its active federal district courts plus its circuit
// (CourtListener court ids; circuit membership per 28 U.S.C. § 41). Only the
// district courts are searched: an appeal has no complaint (decision 3).
export const STATE_COURTS: Record<string, string[]> = {
  AK: ["akd", "ca9"],
  AL: ["almd", "alnd", "alsd", "ca11"],
  AR: ["ared", "arwd", "ca8"],
  AZ: ["azd", "ca9"],
  CA: ["cacd", "caed", "cand", "casd", "ca9"],
  CO: ["cod", "ca10"],
  CT: ["ctd", "ca2"],
  DC: ["dcd", "cadc"],
  DE: ["ded", "ca3"],
  FL: ["flmd", "flnd", "flsd", "ca11"],
  GA: ["gamd", "gand", "gasd", "ca11"],
  GU: ["gud", "ca9"],
  HI: ["hid", "ca9"],
  IA: ["iand", "iasd", "ca8"],
  ID: ["idd", "ca9"],
  IL: ["ilcd", "ilnd", "ilsd", "ca7"],
  IN: ["innd", "insd", "ca7"],
  KS: ["ksd", "ca10"],
  KY: ["kyed", "kywd", "ca6"],
  LA: ["laed", "lamd", "lawd", "ca5"],
  MA: ["mad", "ca1"],
  MD: ["mdd", "ca4"],
  ME: ["med", "ca1"],
  MI: ["mied", "miwd", "ca6"],
  MN: ["mnd", "ca8"],
  MO: ["moed", "mowd", "ca8"],
  MS: ["msnd", "mssd", "ca5"],
  MT: ["mtd", "ca9"],
  NC: ["nced", "ncmd", "ncwd", "ca4"],
  ND: ["ndd", "ca8"],
  NE: ["ned", "ca8"],
  NH: ["nhd", "ca1"],
  NJ: ["njd", "ca3"],
  NM: ["nmd", "ca10"],
  NV: ["nvd", "ca9"],
  NY: ["nyed", "nynd", "nysd", "nywd", "ca2"],
  OH: ["ohnd", "ohsd", "ca6"],
  OK: ["oked", "oknd", "okwd", "ca10"],
  OR: ["ord", "ca9"],
  PA: ["paed", "pamd", "pawd", "ca3"],
  PR: ["prd", "ca1"],
  RI: ["rid", "ca1"],
  SC: ["scd", "ca4"],
  SD: ["sdd", "ca8"],
  TN: ["tned", "tnmd", "tnwd", "ca6"],
  TX: ["txed", "txnd", "txsd", "txwd", "ca5"],
  UT: ["utd", "ca10"],
  VA: ["vaed", "vawd", "ca4"],
  VI: ["vid", "ca3"],
  VT: ["vtd", "ca2"],
  WA: ["waed", "wawd", "ca9"],
  WI: ["wied", "wiwd", "ca7"],
  WV: ["wvnd", "wvsd", "ca4"],
  WY: ["wyd", "ca10"],
};
// An agency whose officers have no start date is searched from this date.
const FILED_AFTER_WITHOUT_START = "2022-01-01";
const CIRCUIT_COURT = /^ca(\d+|dc|fc)$/;
const CALL = { refreshAfterMs: REFRESH_ENTRIES_MS };

type Docket = {
  id: string;
  case_name: string;
  docket_number: string;
  court: string;
  date_filed: string;
  date_terminated: string | null;
  cause: string;
  absolute_url: string;
  // Every party of the docket, plaintiffs and defendants alike, from the
  // `parties` request: not only those in the caption.
  parties: string[];
  // The complaint that kept the case: the latest one with text.
  complaint: { document_number: string; absolute_url: string };
};

function str(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

/** The usual short forms of a stored name (decision 2). */
export function shortForms(name: string): string[] {
  const plain = name.trim().replace(/\s+/g, " ");
  const police = /^(.+) Police Department$/i.exec(plain);
  if (police) return [`${police[1]} Police`, `${police[1]} PD`];
  const sheriff = /^(.+) Sheriff(?:'s|’s|s) Office$/i.exec(plain);
  if (sheriff)
    return [`${sheriff[1]} Sheriff`, `${sheriff[1]} Sheriff's Department`];
  const constable = /^(.+) Constable Precinct (\S+)$/i.exec(plain);
  if (constable) return [`${constable[1]} Precinct ${constable[2]} Constable`];
  return [];
}

/** The phrases searched for an agency: every spelling, each once, sorted. */
function agencyPhrases(names: AcquireAgencyNames): string[] {
  return complaintSearchPhrases([
    names.name,
    ...names.alternateNames,
    ...shortForms(names.name),
  ]);
}

// Decision 9: text and names compared lower case, curly apostrophes straight,
// slashes and double quotation marks as spaces (as they are searched), and every run of spaces and line breaks one space.
function comparable(value: string): string {
  return value
    .toLowerCase()
    .replace(/\u2019/g, "'")
    .replace(/[/\\"]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const WORD = /[\p{L}\p{N}]/u;

/** Where the phrase stands in the text as whole words. */
function wholeWords(text: string, phrase: string): [number, number][] {
  const found: [number, number][] = [];
  for (
    let at = text.indexOf(phrase);
    at !== -1;
    at = text.indexOf(phrase, at + 1)
  ) {
    const end = at + phrase.length;
    if (!WORD.test(text[at - 1] ?? "") && !WORD.test(text[end] ?? ""))
      found.push([at, end]);
  }
  return found;
}

type NameCheck = {
  phrases: string[];
  /** Longer names of other agencies of the state that contain a phrase. */
  longer: string[];
};

function nameCheck(
  phrases: readonly string[],
  others: readonly AcquireAgencyNames[],
): NameCheck | undefined {
  const own = [...new Set(phrases.map(comparable))];
  const longer = [
    ...new Set(others.flatMap((other) => agencyPhrases(other).map(comparable))),
  ].filter((name) =>
    own.some(
      (phrase) =>
        name.length > phrase.length && wholeWords(name, phrase).length > 0,
    ),
  );
  return longer.length === 0 ? undefined : { phrases: own, longer };
}

/** Whether a phrase stands in the text where it is not inside a longer name. */
function namesAgency(
  check: NameCheck,
  text: string,
): "named" | "not-found" | "only-inside-another-name" {
  const plain = comparable(text);
  let found = false;
  for (const phrase of check.phrases)
    for (const [start, end] of wholeWords(plain, phrase)) {
      found = true;
      const inside = check.longer.some(
        (name) =>
          name.length > phrase.length &&
          wholeWords(plain, name).some(([s, e]) => s <= start && end <= e),
      );
      if (!inside) return "named";
    }
  return found ? "only-inside-another-name" : "not-found";
}

type AgencySearch = {
  record: AcquireAgencyRecord;
  name: string;
  phrases: string[];
  courts: string[];
  filedAfter: string;
  check: NameCheck | undefined;
};

type SearchGroup = {
  phrases: string[];
  courts: string[];
  filedAfter: string;
  agencies: AgencySearch[];
  /** Each case returned, with the IDs of its documents returned. */
  cases?: Map<string, Set<number>>;
};

type CaseResult =
  | {
      kind: "found";
      docket: Docket;
      // The 1-based places of the parties whose name is blank, left out.
      blankParties: number[];
      // A docket filing date that is not a real day, when an entry's date was
      // used in its place.
      unreadDate: string | null;
      // The complaint's text is kept only when an agency needs the name check.
      complaint: { id: number; text?: string };
    }
  | { kind: "left-out"; reason: string }
  // A lookup of the case that failed: the agencies that found it get no file,
  // and the acquire throws at its end.
  | { kind: "failed"; reason: string; retryAfter: string }
  // A lookup whose answer came but cannot be read, even after a forced
  // request: it fails like a failed lookup, and may be run again at any time
  // (owner's ruling, 2026-12-20).
  | { kind: "unreadable"; reason: string }
  | { kind: "skipped" };

function agencySearch(
  record: AcquireAgencyRecord,
): Omit<AgencySearch, "check"> {
  const name = record.name.trim();
  if (name === "") {
    throw new Error(`${SOURCE}: agency ${record.agencyId} has no name.`);
  }
  const courts = STATE_COURTS[record.state];
  if (courts === undefined) {
    throw new Error(
      `${SOURCE}: agency ${record.agencyId} is in state ${JSON.stringify(record.state)}, which has no court list.`,
    );
  }
  return {
    record,
    name,
    phrases: agencyPhrases({ name, alternateNames: record.alternateNames }),
    courts: courts.filter((court) => !CIRCUIT_COURT.test(court)),
    filedAfter: record.earliestStart ?? FILED_AFTER_WITHOUT_START,
  };
}

/**
 * The documents of a `docket-entries` answer; undefined when it did not
 * succeed; the problems when it is unreadable.
 */
function readEntries(result: CourtListenerEntriesResult):
  | {
      complaint: Complaint | undefined;
      texts: Map<number, unknown>;
      entries: Record<string, unknown>[];
    }
  | { unreadable: string }
  | undefined {
  if (result.status !== "succeeded") return undefined;
  let complaint: Complaint | undefined;
  try {
    complaint = latestComplaint(result.entries);
  } catch (error) {
    if (!(error instanceof z.ZodError)) throw error;
    return { unreadable: zodProblems(error) };
  }
  const texts = new Map<number, unknown>();
  for (const entry of result.entries) {
    // latestComplaint has read every entry's recap_documents as a list.
    const documents: unknown = entry.recap_documents;
    if (!Array.isArray(documents))
      throw new Error(
        `${SOURCE}: an entry's recap_documents is not a list after latestComplaint read it (invariant broken).`,
      );
    for (const document of documents)
      if (isRecord(document) && typeof document.id === "number")
        texts.set(document.id, document.plain_text);
  }
  return { complaint, texts, entries: result.entries };
}

/** When a failed lookup is tried again; every failed outcome has one. */
function retryAfterOf(
  outcome: { retryAfter?: string },
  docketId: string,
): string {
  if (outcome.retryAfter === undefined)
    throw new Error(
      `${SOURCE}: docket ${docketId}: a failed lookup has no time to try again (invariant broken).`,
    );
  return outcome.retryAfter;
}

// The docket fields the transform needs. A field of the wrong type is a case
// lookup that failed; a blank or missing address, court or docket number is a
// readable answer that lacks data, and leaves the case out (owner's rulings,
// 2026-12-20).
const docketSchema = z.object({
  absolute_url: z.string().nullish(),
  court_id: z.string().nullish(),
  docket_number: z.string().nullish(),
  case_name: z.string().nullish(),
  cause: z.string().nullish(),
  date_filed: z.string().nullish(),
  // Blank, or only spaces, means no date, as null does.
  date_terminated: z
    .string()
    .refine(
      (value) => value.trim() === "" || isRealDay(value.trim()),
      "is not a real day",
    )
    .nullish(),
});

type Answer =
  | CourtListenerPartiesResult
  | CourtListenerSearchResult
  | CourtListenerEntriesResult
  | CourtListenerDocketResult;

// An answer that came back but cannot be read: a saved one that does not fit,
// or one that answered with a body that is not a page (HTTP 2xx). It fails
// with no time to try again (ruling A, 2026-12-20).
function unreadable(result: Answer): boolean {
  if (result.status !== "failed") return false;
  const { status, httpStatus } = result.outcome;
  return (
    status === "succeeded" ||
    (httpStatus !== undefined && httpStatus >= 200 && httpStatus < 300)
  );
}

export async function findCase(
  client: CourtListenerClient,
  docketId: string,
  returned: ReadonlySet<number>,
  keepText: boolean,
): Promise<CaseResult> {
  let answer = await client.docketEntries(docketId, CALL);
  if (answer.status === "skipped") return { kind: "skipped" };
  let read = readEntries(answer);
  const blank = (texts: Map<number, unknown>) =>
    [...returned].filter((id) => !isComplaintText(texts.get(id)));
  if (
    read === undefined ||
    "unreadable" in read ||
    blank(read.texts).length > 0
  ) {
    answer = await client.docketEntries(docketId, { ...CALL, force: true });
    if (answer.status === "skipped") return { kind: "skipped" };
    if (answer.status === "failed" && unreadable(answer))
      return {
        kind: "unreadable",
        reason: `its docket entries could not be read (${answer.error.message})`,
      };
    if (answer.status === "failed")
      return {
        kind: "failed",
        reason: `its docket entries could not be had (${answer.error.message})`,
        retryAfter: retryAfterOf(answer.outcome, docketId),
      };
    read = readEntries(answer);
    if (read === undefined)
      throw new Error(
        `${SOURCE}: docket ${docketId}: a succeeded docket-entries answer was not read (invariant broken).`,
      );
    if ("unreadable" in read)
      return {
        kind: "unreadable",
        reason: `its docket entries could not be read (${read.unreadable})`,
      };
  }
  const missing = blank(read.texts);
  const note =
    missing.length === 0
      ? ""
      : `; returned document(s) ${missing.join(", ")} missing or blank in the docket entries`;
  const complaint = read.complaint;
  if (complaint === undefined || !complaint.hasText)
    return { kind: "left-out", reason: `no complaint with text${note}` };
  if (!returned.has(complaint.doc.id))
    return {
      kind: "left-out",
      reason: `its latest complaint with text (document ${complaint.doc.id}) does not name the agency${note}`,
    };

  // A name of the wrong type is an answer that cannot be read; a missing name
  // is a readable answer that lacks data.
  const wrongNameOf = (answer: { parties: Record<string, unknown>[] }) =>
    answer.parties.findIndex(
      ({ name }) =>
        name !== undefined && name !== null && typeof name !== "string",
    );
  // A saved answer that cannot be read gets one forced request; a fresh one
  // fails with none (owner, 2026-12-21).
  let parties = await client.docketParties(docketId, CALL);
  if (
    (parties.status === "failed" &&
      unreadable(parties) &&
      client.saved(parties.outcome)) ||
    (parties.status === "succeeded" &&
      client.saved(parties.outcome) &&
      wrongNameOf(parties) !== -1)
  )
    parties = await client.docketParties(docketId, { ...CALL, force: true });
  if (parties.status === "skipped") return { kind: "skipped" };
  if (parties.status === "failed")
    return unreadable(parties)
      ? {
          kind: "unreadable",
          reason: `its parties could not be read (${parties.error.message})`,
        }
      : {
          kind: "failed",
          reason: `its parties could not be had (${parties.error.message})`,
          retryAfter: retryAfterOf(parties.outcome, docketId),
        };
  const wrongName = wrongNameOf(parties);
  if (wrongName !== -1)
    return {
      kind: "unreadable",
      reason: `its parties could not be read (party ${wrongName + 1} has a name that is not text: ${JSON.stringify(parties.parties[wrongName]?.name)})`,
    };
  const unnamed = parties.parties.findIndex(
    ({ name }) => typeof name !== "string",
  );
  if (unnamed !== -1)
    return {
      kind: "left-out",
      reason: `its party ${unnamed + 1} has no name`,
    };
  // The docket, or why it cannot be had. An answer that cannot be read fails
  // with no time to try again (ruling A); a saved one first gets one forced
  // request (owner, 2026-12-22).
  const readDocket = async (force: boolean) => {
    const docket = await client.docket(
      docketId,
      force ? { ...CALL, force: true } : CALL,
    );
    if (docket.status === "skipped") return { kind: "skipped" as const };
    if (docket.status === "failed" && unreadable(docket))
      return {
        kind: "unreadable" as const,
        reason: `its docket could not be read (${docket.error.message})`,
        saved: client.saved(docket.outcome),
      };
    if (docket.status === "failed")
      return {
        kind: "failed" as const,
        reason: `its docket could not be had (${docket.error.message})`,
        retryAfter: retryAfterOf(docket.outcome, docketId),
      };
    const parsed = docketSchema.safeParse(docket.docket);
    if (!parsed.success)
      return {
        kind: "unreadable" as const,
        reason: `its docket could not be read (${zodProblems(parsed.error)})`,
        saved: client.saved(docket.outcome),
      };
    return { kind: "read" as const, about: parsed.data };
  };
  let docket = await readDocket(false);
  if (docket.kind === "unreadable" && docket.saved)
    docket = await readDocket(true);
  if (docket.kind === "unreadable")
    return { kind: "unreadable", reason: docket.reason };
  if (docket.kind !== "read") return docket;
  const { about } = docket;
  const absoluteUrl = (about.absolute_url ?? "").trim();
  const court = (about.court_id ?? "").trim();
  const docketNumber = (about.docket_number ?? "").trim();
  const fields: { name: string; value: string }[] = [
    { name: "address", value: absoluteUrl },
    { name: "court", value: court },
    { name: "docket number", value: docketNumber },
  ];
  const lacking = fields.find(({ value }) => value === "");
  if (lacking !== undefined)
    return { kind: "left-out", reason: `its docket has no ${lacking.name}` };

  // Decision 6: the docket's date, else the earliest dated docket entry.
  const docketDate = calendarDate(about.date_filed);
  const date =
    docketDate ??
    read.entries
      .map((entry) => calendarDate(entry.date_filed))
      .filter((value) => value !== undefined)
      .sort()[0];
  if (date === undefined)
    return {
      kind: "left-out",
      reason:
        (about.date_filed ?? "").trim() === ""
          ? "no-date"
          : `no-date (its filing date ${JSON.stringify(about.date_filed)} is not a real day, and no docket entry has a date)`,
    };

  const names = parties.parties.map((party) => str(party.name).trim());
  return {
    kind: "found",
    unreadDate:
      docketDate === undefined && (about.date_filed ?? "").trim() !== ""
        ? (about.date_filed ?? null)
        : null,
    blankParties: names.flatMap((name, index) =>
      name === "" ? [index + 1] : [],
    ),
    complaint: {
      id: complaint.doc.id,
      ...(keepText ? { text: complaint.doc.plain_text ?? "" } : {}),
    },
    docket: {
      id: docketId,
      case_name: about.case_name ?? "",
      docket_number: docketNumber,
      court,
      date_filed: date,
      date_terminated: about.date_terminated?.trim() || null,
      cause: about.cause ?? "",
      absolute_url: absoluteUrl,
      parties: names.filter((name) => name !== ""),
      complaint: {
        document_number: complaint.doc.document_number,
        absolute_url: complaint.doc.absolute_url,
      },
    },
  };
}

export const acquire: SourceAcquire = async ({
  sourceDir,
  data,
  logger,
  clients,
}: AcquireDeps) => {
  const log = logger ?? { info() {} };
  await mkdir(sourceDir, { recursive: true });
  const client = clients.courtListener;

  const records: AcquireAgencyRecord[] = [];
  // One date for every page, so a run that crosses midnight UTC pages one
  // selection.
  const selectedOn = new Date().toISOString().slice(0, 10);
  let cursor: string | undefined;
  do {
    const page = await data.agencies({
      states: Object.keys(STATE_COURTS),
      selectedOn,
      cursor,
      limit: 50,
    });
    records.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor !== undefined);
  const searches = records.map(agencySearch);
  const agencies: AgencySearch[] = [];
  for (const search of searches)
    agencies.push({
      ...search,
      check: nameCheck(
        search.phrases,
        await data.agencyNamesInState(
          search.record.state,
          search.record.agencyId,
        ),
      ),
    });

  // Agencies with the same names and courts share one search, from the
  // earliest of their dates (decision 2).
  const groups = new Map<string, SearchGroup>();
  for (const agency of agencies) {
    const key = JSON.stringify([agency.phrases, agency.courts]);
    const group = groups.get(key);
    if (group === undefined)
      groups.set(key, {
        phrases: agency.phrases,
        courts: agency.courts,
        filedAfter: agency.filedAfter,
        agencies: [agency],
      });
    else {
      group.agencies.push(agency);
      if (agency.filedAfter < group.filedAfter)
        group.filedAfter = agency.filedAfter;
    }
  }

  const missing: string[] = [];
  // Searches with a result that has no docket or document ID: the search
  // fails, and its agencies get no file (owner, 2026-12-21).
  const unreadSearches: string[] = [];
  for (const group of groups.values()) {
    const input = {
      names: group.phrases,
      courts: group.courts,
      filedAfter: group.filedAfter,
    };
    const read = (
      results: Record<string, unknown>[],
    ): { unread: string } | { cases: Map<string, Set<number>> } => {
      const cases = new Map<string, Set<number>>();
      for (const hit of results) {
        const docketId = str(hit.docket_id).trim();
        const documentId = hit.id;
        const unread = (fault: string) => ({
          unread: `${group.agencies.map(({ name, record }) => `${name} (${record.agencyId})`).join(", ")}: search result ${JSON.stringify({ docket_id: hit.docket_id ?? null, id: hit.id ?? null })} has ${fault}`,
        });
        if (!/^\d+$/.test(docketId))
          return unread(
            hit.docket_id == null || docketId === ""
              ? "no docket ID"
              : "a docket ID that is not a whole number",
          );
        if (typeof documentId !== "number" || !Number.isInteger(documentId))
          return unread(
            documentId == null
              ? "no document ID"
              : "a document ID that is not a whole number",
          );
        const documents = cases.get(docketId) ?? new Set<number>();
        documents.add(documentId);
        cases.set(docketId, documents);
      }
      return { cases };
    };
    // A saved answer that cannot be read gets one forced request; a fresh one
    // fails with none (owner, 2026-12-21).
    let search = await client.searchComplaints(input, CALL);
    let found =
      search.status === "succeeded" ? read(search.results) : undefined;
    if (
      (search.status === "failed" &&
        unreadable(search) &&
        client.saved(search.outcome)) ||
      (search.status === "succeeded" &&
        client.saved(search.outcome) &&
        found !== undefined &&
        "unread" in found)
    ) {
      search = await client.searchComplaints(input, { ...CALL, force: true });
      found = search.status === "succeeded" ? read(search.results) : undefined;
    }
    if (search.status === "failed" && unreadable(search)) {
      unreadSearches.push(
        `${group.agencies.map(({ name, record }) => `${name} (${record.agencyId})`).join(", ")}: ${search.error.message}`,
      );
      log.info(`${SOURCE}: ${unreadSearches.at(-1)}`);
      continue;
    }
    if (search.status !== "succeeded") {
      missing.push(
        `${group.agencies.map(({ name, record }) => `${name} (${record.agencyId})`).join(", ")}: ${
          search.status === "failed"
            ? `failed (${search.error.message}); try again after ${search.outcome.retryAfter}`
            : `skipped, because CourtListener is down; try again after ${search.retryAfter}`
        }`,
      );
      log.info(`${SOURCE}: ${missing.at(-1)}`);
      continue;
    }
    if (found === undefined)
      throw new Error(
        `${SOURCE}: a search that succeeded was not read (invariant broken).`,
      );
    if ("unread" in found) {
      unreadSearches.push(found.unread);
      log.info(`${SOURCE}: ${found.unread}`);
      continue;
    }
    group.cases = found.cases;
  }

  // Each case is asked for once, whatever agencies found it (decision 5).
  const returned = new Map<string, Set<number>>();
  const needText = new Set<string>();
  for (const group of groups.values())
    for (const [docketId, documents] of group.cases ?? []) {
      if (group.agencies.some((agency) => agency.check !== undefined))
        needText.add(docketId);
      returned.set(
        docketId,
        new Set([...(returned.get(docketId) ?? []), ...documents]),
      );
    }
  const cases = new Map<string, CaseResult>();
  for (const [docketId, documents] of returned) {
    const result = await findCase(
      client,
      docketId,
      documents,
      needText.has(docketId),
    );
    cases.set(docketId, result);
    if (result.kind === "left-out")
      log.info(`${SOURCE}: docket ${docketId} left out: ${result.reason}.`);
    if (result.kind === "failed")
      log.info(
        `${SOURCE}: docket ${docketId}: ${result.reason}; try again after ${result.retryAfter}.`,
      );
    if (result.kind === "unreadable")
      log.info(`${SOURCE}: docket ${docketId}: ${result.reason}.`);
    if (result.kind === "found") {
      if (result.unreadDate !== null)
        log.info(
          `${SOURCE}: docket ${docketId}: its filing date ${JSON.stringify(result.unreadDate)} is not a real day, so the earliest dated docket entry gives the date.`,
        );
      for (const place of result.blankParties)
        log.info(
          `${SOURCE}: docket ${docketId}: party ${place} has a blank name and is left out.`,
        );
    }
  }

  let written = 0;
  for (const group of groups.values()) {
    if (group.cases === undefined) continue;
    const found = [...group.cases].map(([docketId, documents]) => {
      const result = cases.get(docketId);
      if (result === undefined)
        throw new Error(
          `${SOURCE}: docket ${docketId} was not asked for (invariant broken).`,
        );
      return [docketId, documents, result] as const;
    });
    if (
      found.some(
        ([, , result]) =>
          result.kind === "skipped" ||
          result.kind === "failed" ||
          result.kind === "unreadable",
      )
    )
      continue;
    for (const agency of group.agencies) {
      const agencyId = agency.record.agencyId;
      const dockets: Docket[] = [];
      for (const [docketId, documents, result] of found) {
        if (result.kind !== "found") continue;
        if (!documents.has(result.complaint.id)) {
          log.info(
            `${SOURCE}: docket ${docketId} left out of ${agency.name} (${agencyId}): its latest complaint with text was not returned by this agency's search.`,
          );
          continue;
        }
        if (result.docket.date_filed < agency.filedAfter) continue;
        if (agency.check !== undefined) {
          const { text } = result.complaint;
          if (text === undefined)
            throw new Error(
              `${SOURCE}: docket ${docketId}: the complaint's text was not kept for ${agency.name} (${agencyId}), whose search needs the name check (invariant broken).`,
            );
          const named = namesAgency(agency.check, text);
          if (named !== "named") {
            log.info(
              `${SOURCE}: docket ${docketId} left out of ${agency.name} (${agencyId}): ${
                named === "not-found"
                  ? "no searched name is found in its complaint's text"
                  : "its complaint names the agency only inside another agency's name"
              }.`,
            );
            continue;
          }
        }
        dockets.push(result.docket);
      }
      await writeFile(
        path.join(sourceDir, `${encodeURIComponent(agencyId)}.dockets.json`),
        JSON.stringify(
          {
            agency: {
              id: agencyId,
              name: agency.name,
              state: agency.record.state,
              names: agency.phrases,
            },
            dockets,
          },
          null,
          2,
        ),
      );
      written += 1;
      log.info(
        `${SOURCE}: ${agency.name} (${agencyId}): ${dockets.length} docket(s) filed since ${agency.filedAfter}.`,
      );
    }
  }

  log.info(`${SOURCE}: ${written} of ${agencies.length} agencies written.`);
  // Each failed or skipped case lookup, with the agencies whose search found
  // the case.
  const failedLookups: string[] = [];
  const skippedLookups: string[] = [];
  for (const [docketId, result] of cases) {
    if (
      result.kind !== "failed" &&
      result.kind !== "unreadable" &&
      result.kind !== "skipped"
    )
      continue;
    const finders = [...groups.values()]
      .filter((group) => group.cases?.has(docketId) === true)
      .flatMap((group) => group.agencies)
      .map(({ name, record }) => `${name} (${record.agencyId})`)
      .join(", ");
    if (result.kind === "failed")
      failedLookups.push(
        `docket ${docketId} (${finders}): ${result.reason}; try again after ${result.retryAfter}`,
      );
    else if (result.kind === "unreadable")
      failedLookups.push(`docket ${docketId} (${finders}): ${result.reason}`);
    else
      skippedLookups.push(
        `docket ${docketId} (${finders}): skipped, because CourtListener is down`,
      );
  }
  const skips = client.skips();
  const parts = [
    ...(missing.length > 0
      ? [`${missing.length} search(es) gave no answer`]
      : []),
    ...(unreadSearches.length > 0
      ? [`${unreadSearches.length} search(es) could not be read`]
      : []),
    ...(failedLookups.length > 0
      ? [`${failedLookups.length} case lookup(s) failed`]
      : []),
  ];
  if (parts.length > 0) {
    const what = skips.length > 0 ? [...parts, "calls were skipped"] : parts;
    const said =
      what.length === 1
        ? what[0]
        : `${what.slice(0, -1).join(", ")}, and ${what.at(-1)}`;
    throw new Error(
      `${SOURCE}: ${said}. Running the acquire again, after any time given below, makes ${skips.length > 0 ? "these and the skipped calls" : "only these"}:\n${[...missing, ...unreadSearches, ...failedLookups, ...skippedLookups, ...formatServiceSkips(skips)].join("\n")}`,
    );
  }
  if (skips.length > 0)
    throw incompleteAcquire(SOURCE, [
      ...skippedLookups,
      ...formatServiceSkips(skips),
    ]);
};
