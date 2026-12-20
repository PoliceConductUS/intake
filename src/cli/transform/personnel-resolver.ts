import {
  expandAgencyAbbreviations,
  normalizedAgencyName,
} from "../import/artifacts/case-normalization.js";
import { rowsFromResult, type DatabaseClient } from "../database/index.js";
import type { SourceNameToCanonicalIdLedger } from "../state/source-name-to-canonical-id/index.js";
import {
  createOfficerMatcher,
  type Officer,
  type PersonMatch,
} from "../../shared/names/officer-match.js";
import {
  jobOnDate,
  readRecordDate,
  type Job,
} from "../../shared/names/job-on-date.js";
import type {
  PersonNameReader,
  PersonNames,
} from "../../shared/names/person-name-reader.js";
import { loadShortNames } from "../../shared/names/short-names.js";
import type {
  PersonnelQuery,
  PersonnelResult,
  ResolvedAgencyLocation,
  TransformDataContext,
} from "./source-transform.js";

// Stored names write "Sanger ISD Police Department" and "Harris County
// Constable Precinct 7"; sources also write "Independent School District",
// "Precinct 7 Constable" and "Constable Precinct No. 7's Office".
function storedAgencySpelling(normalized: string): string {
  return normalized
    .replace(/\bindependent school district\b/, "isd")
    .replace(
      /^(.+) county (?:constable precinct(?: no)? (\d+)|precinct (\d+) constable)(?: s)?(?: office)?$/,
      (_match, county: string, after?: string, before?: string) =>
        `${county} county constable precinct ${after ?? before}`,
    );
}

// An agency's address for a report's geocode fallback — only when every field is
// present (a partial address cannot anchor a point).
function agencyLocation(
  row: Record<string, unknown>,
): ResolvedAgencyLocation | undefined {
  const text = (value: unknown): string | undefined =>
    typeof value === "string" && value.trim() !== "" ? value : undefined;
  const address = text(row.address);
  const city = text(row.city);
  const state = text(row.state);
  const zipCode = text(row.zip_code);
  if (
    address === undefined ||
    city === undefined ||
    state === undefined ||
    zipCode === undefined
  ) {
    return undefined;
  }
  return { address, city, state, zipCode };
}

type RosterOfficer = Officer & { jobs: Job[] };
type Match = PersonMatch<RosterOfficer>;

/** One officer for each person at the agency, with all their jobs there. */
function groupByPerson(rows: Record<string, unknown>[]): RosterOfficer[] {
  const people = new Map<string, RosterOfficer>();
  const text = (value: unknown) => (value == null ? null : String(value));
  for (const row of rows) {
    const id = String(row.personnel_id);
    let officer = people.get(id);
    if (officer === undefined) {
      officer = {
        name: {
          first: text(row.first_name) ?? "",
          middle: text(row.middle_name),
          last: text(row.last_name) ?? "",
          suffix: text(row.suffix),
        },
        jobs: [],
      };
      people.set(id, officer);
    }
    officer.jobs.push({
      id: String(row.agency_personnel_id),
      title: text(row.title),
      startDate: text(row.start_date),
    });
  }
  return [...people.values()];
}

/**
 * The resolver given to a source's transform phase (ADR 0023). It finds the
 * officers and agencies a source names as text, and gives back only the
 * source's own IDs: a canonical ID never crosses to the source. `readNames` is
 * asked about a text that is not a plain name.
 */
export function createTransformDataContext(
  client: DatabaseClient,
  ledger: SourceNameToCanonicalIdLedger,
  namespace: string,
  readNames: PersonNameReader,
  logger: { info(message: string): void },
): TransformDataContext {
  const matcher = createOfficerMatcher(loadShortNames());

  async function roster(agencyId: string): Promise<RosterOfficer[]> {
    // A source ID with no agency is a broken reference (ADR 0023).
    const canonicalAgencyId = await ledger.read(namespace, "Agency", agencyId);
    if (canonicalAgencyId === undefined) {
      throw new Error(
        `Agency source id ${agencyId} resolves to no canonical agency in ${namespace} (ADR 0023).`,
      );
    }
    return groupByPerson(
      rowsFromResult(
        await client.query(
          `select ao.id as agency_personnel_id, ao.title,
                  ao.start_date::text as start_date, o.id as personnel_id,
                  o.first_name, o.middle_name, o.last_name, o.suffix
             from agency_personnel ao
             join personnel o on o.id = ao.personnel_id
            where ao.agency_id = $1
            order by ao.id`,
          [canonicalAgencyId],
        ),
      ),
    );
  }

  // Officers of the agency whose job had started by the date.
  const rosters = new Map<string, Promise<RosterOfficer[]>>();
  const startedOfficers = new Map<string, RosterOfficer[]>();
  async function officersOn(
    agencyId: string,
    date: string | null,
  ): Promise<RosterOfficer[]> {
    const key = `${agencyId}\n${date ?? ""}`;
    const known = startedOfficers.get(key);
    if (known !== undefined) return known;
    let all = rosters.get(agencyId);
    if (all === undefined) {
      all = roster(agencyId);
      rosters.set(agencyId, all);
    }
    const started = (await all).filter(
      ({ jobs }) => jobOnDate(jobs, date) !== undefined,
    );
    startedOfficers.set(key, started);
    return started;
  }

  function matchAnswer(
    answer: PersonNames,
    candidates: readonly RosterOfficer[],
  ): (Match | { reason: "name-unknown" | "ai-not-reached" })[] {
    switch (answer.type) {
      case "name":
        return answer.names.map((name) => matcher.matchName(name, candidates));
      case "not-name":
        return [{ reason: "not-a-person" }];
      case "unknown":
        return [{ reason: "name-unknown" }];
      case "ai-not-reached":
        return [{ reason: "ai-not-reached" }];
    }
  }

  async function toResult(
    match: ReturnType<typeof matchAnswer>[number],
    date: string | null,
  ): Promise<PersonnelResult> {
    if (!("officer" in match)) return match;
    return {
      agencyPersonnelId: await ledger.sourceIdFor(
        namespace,
        "AgencyPersonnel",
        jobOnDate(match.officer.jobs, date)!.id,
      ),
    };
  }

  return {
    async resolvePersonnel(queries) {
      const results: PersonnelResult[][] = new Array(queries.length);
      const open: {
        index: number;
        text: string;
        date: string | null;
        candidates: RosterOfficer[];
      }[] = [];
      const dates = new Map<string, string | null>();
      const dateOf = ({ recordDate }: PersonnelQuery): string | null => {
        if (recordDate === null) return null;
        const known = dates.get(recordDate);
        if (known !== undefined) return known;
        const { date, skipped } = readRecordDate(recordDate);
        dates.set(recordDate, date);
        if (skipped)
          logger.info(
            `${namespace}: the record date ${JSON.stringify(recordDate)} is not a date, so no officer is left out for starting later.`,
          );
        return date;
      };
      for (const [index, query] of queries.entries()) {
        const date = dateOf(query);
        const read = matcher.readText(
          query.text,
          await officersOn(query.agencyId, date),
        );
        if ("candidates" in read)
          open.push({
            index,
            text: query.text,
            date,
            candidates: read.candidates,
          });
        else results[index] = [await toResult(read.result, date)];
      }

      const answers = await readNames(open.map(({ text }) => text));
      const linked = new Set<string>();
      const answered = new Map<string, PersonNames>();
      const notReached = new Set<string>();
      for (const [at, { index, text, date, candidates }] of open.entries()) {
        const answer = answers[at]!;
        const found: PersonnelResult[] = [];
        for (const match of matchAnswer(answer, candidates))
          found.push(await toResult(match, date));
        results[index] = found;
        if (found.some((result) => "agencyPersonnelId" in result))
          linked.add(text);
        else if (answer.type === "name" || answer.type === "not-name")
          answered.set(text, answer);
        else if (answer.type === "ai-not-reached") notReached.add(text);
      }
      for (const [text, answer] of answered)
        if (!linked.has(text))
          logger.info(
            `${namespace}: AI read ${JSON.stringify(text)} as ${answer.type === "name" ? answer.names.map((name) => JSON.stringify(name)).join(", ") : "no person"}; no officer linked.`,
          );
      logger.info(
        `${namespace}: ${notReached.size} text(s) not asked because AI was not reached.`,
      );
      return results;
    },

    async resolveAgency({ agencyName, state }) {
      // Match an agency by name, normalizing both sides (lowercase, non-alnum →
      // single space) so punctuation/casing never blocks a hit. A unique match
      // mints (or reuses) its source id (ADR 0023); anything else — no match or
      // more than one agency sharing the name — is null.
      const normalized = normalizedAgencyName(
        expandAgencyAbbreviations(agencyName),
      );
      if (normalized.length < 3) return null;
      // Stored names use either spelling, so look for both; alternate names
      // also hold the spelling the source uses.
      const spellings = [
        ...new Set([
          normalized,
          storedAgencySpelling(normalized),
          normalizedAgencyName(agencyName),
        ]),
      ];
      const rows = rowsFromResult(
        await client.query(
          `select id, address, city, state, zip_code
             from agency
            where ($2::text is null or state = $2)
              and (
                trim(regexp_replace(lower(name), '[^a-z0-9]+', ' ', 'g')) = any($1::text[])
                or exists (
                  select 1
                    from agency_alternate_name as alternate
                   where alternate.agency_id = agency.id
                     and trim(regexp_replace(lower(alternate.name), '[^a-z0-9]+', ' ', 'g')) = any($1::text[])
                )
              )`,
          [spellings, state ?? null],
        ),
      );
      if (rows.length !== 1) return null;
      const agencyId = await ledger.sourceIdFor(
        namespace,
        "Agency",
        String(rows[0].id),
      );
      return { agencyId, location: agencyLocation(rows[0]) };
    },
  };
}
