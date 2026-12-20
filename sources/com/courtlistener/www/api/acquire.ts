import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  AcquireAgencyRecord,
  AcquireDeps,
  SourceAcquire,
} from "../../../../../src/cli/transform/source-transform.js";

const SOURCE = "com/courtlistener/www/api";
// Every state/territory → its active federal district courts plus its circuit
// (CourtListener court ids; circuit membership per 28 U.S.C. § 41). Any agency
// with at least one officer is searched against the courts that would hear a
// federal case naming it, so coverage is nationwide, not a debug subset.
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
// An agency is searched back to the earliest start date of its Current officers.
// An agency selected only for officers who left has no such date.
const FILED_AFTER_WITHOUT_CURRENT_OFFICERS = "2022-01-01";
const REFRESH_DAYS = 120;

type Docket = {
  id: string;
  case_name: string;
  docket_number: string;
  court: string;
  date_filed: string | null;
  date_terminated: string | null;
  cause: string;
  absolute_url: string;
  parties: string[];
};

function str(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

// CourtListener's RECAP search exposes each docket's full party list only behind
// the dedicated `party_name` filter (a `q=party:(...)` query returns just the
// caption parties). The person parties it returns — plaintiffs and defendants
// alike — are matched to the agency roster at import; any officer named in the
// case attaches it (role-agnostic). These are the party names to search for.
// CourtListener's search 500s on some punctuation in party_name (a slash, e.g.
// "Cold Spring/Richmond Police Dept."), so normalize separators to spaces.
function sanitizePartyName(name: string): string {
  return name
    .replace(/[/\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function partyNames(
  agencyName: string,
  place: string,
  county: string,
): string[] {
  const names = [agencyName];
  const isCountyAgency = /\b(county|sheriff|parish)\b/i.test(agencyName);
  if (isCountyAgency && county.trim() !== "") {
    names.push(county.trim());
  } else if (place.trim() !== "") {
    names.push(`City of ${place.trim()}`);
  } else if (county.trim() !== "") {
    names.push(county.trim());
  }
  return [
    ...new Set(names.map(sanitizePartyName).filter((name) => name !== "")),
  ];
}

function docketOfHit(
  hit: Record<string, unknown>,
  agencyId: string,
  partyName: string,
): Docket {
  const id = str(hit.docket_id).trim();
  if (id === "" || !Array.isArray(hit.party)) {
    throw new Error(
      `${SOURCE}: a search result for agency ${agencyId} (party ${JSON.stringify(partyName)}) has no ${id === "" ? "docket ID" : "list of parties"}.`,
    );
  }
  return {
    id,
    case_name: str(hit.caseName),
    docket_number: str(hit.docketNumber),
    court: str(hit.court_id),
    date_filed: str(hit.dateFiled) || null,
    date_terminated: str(hit.dateTerminated) || null,
    cause: str(hit.cause),
    absolute_url: str(hit.docket_absolute_url),
    parties: hit.party
      .map((party) => str(party).trim())
      .filter((party) => party !== ""),
  };
}

type AgencySearch = {
  record: AcquireAgencyRecord;
  name: string;
  courts: readonly string[];
  filedAfter: string;
  parties: string[];
};

function agencySearch(record: AcquireAgencyRecord): AgencySearch {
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
    courts,
    filedAfter:
      record.earliestCurrentStart ?? FILED_AFTER_WITHOUT_CURRENT_OFFICERS,
    parties: partyNames(name, record.place ?? "", record.county ?? ""),
  };
}

const partyKey = (party: string, courts: readonly string[]) =>
  JSON.stringify([party, courts]);

// Agencies of one city or county search the same party name, each from its own
// date. The party is searched once, from the earliest of those dates.
function earliestDates(agencies: readonly AgencySearch[]): Map<string, string> {
  const dates = new Map<string, string>();
  for (const { parties, courts, filedAfter } of agencies) {
    for (const party of parties) {
      const key = partyKey(party, courts);
      const date = dates.get(key);
      if (date === undefined || filedAfter < date) dates.set(key, filedAfter);
    }
  }
  return dates;
}

export const acquire: SourceAcquire = async ({
  sourceDir,
  data,
  logger,
  clients,
}: AcquireDeps) => {
  const log = logger ?? { info() {} };
  await mkdir(sourceDir, { recursive: true });

  let written = 0;
  const missing: string[] = [];

  const processAgency = async (
    { record, name: agencyName, courts, filedAfter, parties }: AgencySearch,
    searchedFrom: ReadonlyMap<string, string>,
  ): Promise<void> => {
    const agencyId = record.agencyId;
    const dockets: Docket[] = [];
    const seen = new Set<string>();
    let complete = true;
    for (const partyName of parties) {
      const search = await clients.courtListener.searchDockets(
        {
          partyName,
          courts,
          filedAfter: searchedFrom.get(partyKey(partyName, courts))!,
        },
        { refreshAfterMs: REFRESH_DAYS * 86_400_000 },
      );
      if (search.status !== "succeeded") {
        missing.push(
          `${agencyName} (${agencyId}), party ${JSON.stringify(partyName)}: ${
            search.status === "failed"
              ? `failed (${search.error.message}); try again after ${search.outcome.retryAfter}`
              : `skipped, because CourtListener is down; try again after ${search.retryAfter}`
          }`,
        );
        log.info(`${SOURCE}: ${missing.at(-1)}`);
        complete = false;
        continue;
      }
      for (const hit of search.results) {
        const docket = docketOfHit(hit, agencyId, partyName);
        if (docket.date_filed !== null && docket.date_filed < filedAfter)
          continue;
        if (seen.has(docket.id)) continue;
        seen.add(docket.id);
        dockets.push(docket);
      }
    }

    if (!complete) return;

    await writeFile(
      path.join(sourceDir, `${encodeURIComponent(agencyId)}.dockets.json`),
      JSON.stringify(
        {
          agency: {
            id: agencyId,
            name: agencyName,
            state: record.state,
            county: record.county ?? "",
            place: record.place ?? "",
          },
          dockets,
        },
        null,
        2,
      ),
    );
    written += 1;
    log.info(
      `${SOURCE}: ${agencyName} (${agencyId}): ${dockets.length} docket(s) filed since ${filedAfter}.`,
    );
  };

  const agencies: AgencySearch[] = [];
  let cursor: string | undefined;
  do {
    const page = await data.agencies({
      states: Object.keys(STATE_COURTS),
      selectedOn: new Date().toISOString().slice(0, 10),
      cursor,
      limit: 50,
    });
    agencies.push(...page.items.map(agencySearch));
    cursor = page.nextCursor;
  } while (cursor !== undefined);

  const searchedFrom = earliestDates(agencies);
  for (const agency of agencies) await processAgency(agency, searchedFrom);

  log.info(`${SOURCE}: ${written} of ${agencies.length} agencies written.`);
  if (missing.length > 0) {
    throw new Error(
      `${SOURCE}: ${missing.length} search(es) gave no answer. Running the acquire again after the time given makes only these:\n${missing.join("\n")}`,
    );
  }
};
