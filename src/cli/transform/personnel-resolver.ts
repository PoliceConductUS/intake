import { agencyNameSpellings } from "../import/artifacts/case-normalization.js";
import { rowsFromResult, type DatabaseClient } from "../database/index.js";
import type { SourceNameToCanonicalIdLedger } from "../state/source-name-to-canonical-id/index.js";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { CallRequest } from "../../shared/io/CallResult.js";
import type { CallCache } from "../../shared/services/client-base.js";
import {
  compareFit,
  createOfficerMatcher,
  type Officer,
  type PersonName,
} from "../../shared/names/officer-match.js";
import {
  inRange,
  agencyPersonnelOnDate,
  readRecordDate,
  serviceStart,
  type AgencyPersonnel,
  type RecordDay,
} from "../../shared/names/agency-personnel-on-date.js";
import { textKey } from "../../shared/names/text-marks.js";
import { zodProblems } from "../../shared/zod-problems.js";
import type {
  PersonNameReader,
  PersonNames,
} from "../../shared/names/person-name-reader.js";
import { loadShortNames } from "../../shared/names/short-names.js";
import {
  linkArrestOfficers,
  TCOLE_ROSTER_NAMESPACE,
  type ArrestRosterPerson,
  type SavedArrestOfficerMatch,
  type TransformStateFile,
} from "./arrest-officers.js";
import type {
  PersonnelQuery,
  PersonnelResult,
  TransformDataContext,
} from "./source-transform.js";

type RosterOfficer = Officer & {
  personnelId: string;
  agencyPersonnel: AgencyPersonnel[];
};

/** An agency of a query, with its officers. */
type Agency = {
  id: string;
  officers: RosterOfficer[];
  /** The filing period of the agency's state; throws when there is none. */
  filingYears: () => number;
};

/** One officer for each person at the agency, with all their agency_personnel rows there. */
function groupByPerson(rows: Record<string, unknown>[]): RosterOfficer[] {
  const people = new Map<string, RosterOfficer>();
  const text = (value: unknown) => (value == null ? null : String(value));
  for (const row of rows) {
    const id = String(row.personnel_id);
    let officer = people.get(id);
    if (officer === undefined) {
      officer = {
        personnelId: id,
        name: {
          first: text(row.first_name) ?? "",
          middle: text(row.middle_name),
          last: text(row.last_name) ?? "",
          suffix: text(row.suffix),
        },
        agencyPersonnel: [],
      };
      people.set(id, officer);
    }
    officer.agencyPersonnel.push({
      id: String(row.agency_personnel_id),
      title: text(row.title),
      startDate: text(row.start_date),
      endDate: text(row.end_date),
    });
  }
  return [...people.values()];
}

const byId = (left: string, right: string) =>
  left < right ? -1 : left > right ? 1 : 0;

// Saved matches of one resolvePersonnel call read at once.
const SAVED_MATCH_READS_AT_ONCE = 16;

/** The cache a saved match is read from and written to (design decision 25). */
export type SavedMatchCache = Pick<
  CallCache,
  "readCallResult" | "appendOutcome"
>;

// The results of a text as the first run gave them: a link for each person
// matched and, for each person not matched, the reason (owner, 2026-12-22)
// and, when known, the name (the design's choice). A
// value of the earlier shape (`agencyPersonnelIds`) cannot be read.
const savedMatch = z
  .object({
    results: z
      .array(
        z.union([
          z.object({ agencyPersonnelId: z.string().min(1) }).strict(),
          z
            .object({
              reason: z.enum([
                "no-officer",
                "not-a-person",
                "name-unknown",
                "ai-not-reached",
              ]),
              name: z.string().optional(),
            })
            .strict(),
        ]),
      )
      .refine((results) =>
        results.some((result) => "agencyPersonnelId" in result),
      ),
  })
  .strict();

/**
 * The request a text's match is saved under (owner, 2026-12-20): the source is
 * the cache's namespace, then the record and the text without the marks that
 * make no difference.
 */
export function matchRequest(record: string, text: string): CallRequest {
  return {
    service: "intake",
    operation: "officer-match",
    parameters: { record },
    inputs: [
      {
        name: "text",
        sha256: createHash("sha256").update(textKey(text)).digest("hex"),
      },
    ],
  };
}

// The saved match of an arrest officer entry: the officer's row, by the
// source's own ID, and how the entry was filled.
const savedArrestOfficerMatch = z
  .object({
    agencyPersonnelId: z.string().min(1),
    filledBy: z.enum([
      "badge and name",
      "badge alone",
      "name alone",
      "saved name match",
    ]),
  })
  .strict();

/**
 * The request the match of an arrest officer entry is saved under
 * (`link-arrests-by-badge` decision 3): the source is the cache's namespace,
 * then the arresting agency, the badge as the source wrote it and the name as
 * the source wrote it, which is empty for an entry with no name.
 */
export function arrestOfficerMatchRequest(
  record: string,
  badge: string,
  name: string | null,
): CallRequest {
  return {
    service: "intake",
    operation: "arrest-officer-match",
    parameters: { record, badge },
    inputs: [
      {
        name: "name",
        sha256: createHash("sha256")
          .update(name ?? "")
          .digest("hex"),
      },
    ],
  };
}

export type TransformDataContextDeps = {
  client: DatabaseClient;
  ledger: SourceNameToCanonicalIdLedger;
  namespace: string;
  /** Asked about a text that is not a plain name. */
  readNames: PersonNameReader;
  logger: { info(message: string): void };
  /** The source's call cache, which holds its saved matches. */
  cache: SavedMatchCache;
  commandId: string;
  intakeVersion: () => string;
  now: () => Date;
};

/**
 * The resolver given to a source's transform phase (ADR 0023). It finds the
 * officers and agencies a source names as text, and gives back only the
 * source's own IDs: a canonical ID never crosses to the source. A match is
 * saved in the source's call cache and used by later runs (design decision 25).
 */
export function createTransformDataContext({
  client,
  ledger,
  namespace,
  readNames,
  logger,
  cache,
  commandId,
  intakeVersion,
  now,
}: TransformDataContextDeps): TransformDataContext & {
  /** The files of this run for the transform command to write (ADR 0044). */
  stateFiles(): TransformStateFile[];
} {
  const matcher = createOfficerMatcher(loadShortNames());
  let stateFiles: TransformStateFile[] = [];

  async function loadAgency(agencyId: string): Promise<Agency> {
    // A source ID with no agency is a broken reference (ADR 0023).
    const id = await ledger.read(namespace, "Agency", agencyId);
    if (id === undefined) {
      throw new Error(
        `Agency source id ${agencyId} resolves to no canonical agency in ${namespace} (ADR 0023).`,
      );
    }
    const rows = rowsFromResult(
      await client.query(
        `select a.id::text as id, a.name, lp.path as location_path,
                period.years as filing_years
           from agency as a
           join location_path as lp on lp.location_path_id = a.location_path_id
           left join site_location_ancestor as ancestor
             on ancestor.location_path_id = a.location_path_id
            and ancestor.ancestor_level = 'state'
           left join state_filing_period as period
             on period.location_path_id = ancestor.ancestor_location_path_id
          where a.id = $1`,
        [id],
      ),
    );
    if (rows.length > 1)
      throw new Error(
        `Agency ${id} (source id ${agencyId} in ${namespace}) has ${rows.length} rows of its location and filing period; expected one.`,
      );
    const [about] = rows;
    if (about === undefined)
      throw new Error(
        `Agency ${id} (source id ${agencyId} in ${namespace}) is not in the database.`,
      );
    const officers = groupByPerson(
      rowsFromResult(
        await client.query(
          `select ap.id as agency_personnel_id, ap.title,
                  coalesce(
                    to_char(ap.start_date, 'YYYY-MM-DD'),
                    case
                      when ap.data_source_values -> 'start_date' ->> 'effective_value' ~ '^\\d{4}-\\d{2}-\\d{2}$'
                       and pg_input_is_valid(ap.data_source_values -> 'start_date' ->> 'effective_value', 'date')
                        then ap.data_source_values -> 'start_date' ->> 'effective_value'
                    end
                  ) as start_date,
                  to_char(public.employment_end(ap), 'YYYY-MM-DD') as end_date,
                  o.id as personnel_id, o.first_name, o.middle_name,
                  o.last_name, o.suffix
             from agency_personnel ap
             join personnel o on o.id = ap.personnel_id
            where ap.agency_id = $1
            order by ap.id`,
          [id],
        ),
      ),
    );
    const years =
      about.filing_years == null ? null : Number(about.filing_years);
    return {
      id: String(about.id),
      officers,
      filingYears: () => {
        if (years !== null) return years;
        throw new Error(
          `${namespace}: no filing period is found for ${String(about.name)} (${String(about.id)}) at ${String(about.location_path)}: the agency has no state, or its state has no row in state_filing_period.`,
        );
      },
    };
  }

  const agencies = new Map<string, Promise<Agency>>();
  function agency(agencyId: string): Promise<Agency> {
    let known = agencies.get(agencyId);
    if (known === undefined) {
      // A failed load is not kept, so a later call reads the agency again.
      known = loadAgency(agencyId).catch((error: unknown) => {
        agencies.delete(agencyId);
        throw error;
      });
      agencies.set(agencyId, known);
    }
    return known;
  }

  // Officers of the agency with an agency_personnel row in range on the date (design decision 2).
  const inRangeOfficers = new Map<string, RosterOfficer[]>();
  function officersOn(at: Agency, on: RecordDay | null): RosterOfficer[] {
    const key = `${at.id}\n${on?.kind ?? ""}\n${on?.first ?? ""}\n${on?.last ?? ""}`;
    const known = inRangeOfficers.get(key);
    if (known !== undefined) return known;
    // For a `filed` date, an agency with no filing period stops the transform
    // whenever any of its rows has an end, whatever the order or start of the
    // rows (officer-matching spec, "No filing period stops the transform").
    if (
      on?.kind === "filed" &&
      at.officers.some(({ agencyPersonnel }) =>
        agencyPersonnel.some(({ endDate }) => endDate !== null),
      )
    )
      at.filingYears();
    const found = at.officers.filter(({ agencyPersonnel }) =>
      agencyPersonnel.some((agencyPersonnelRow) =>
        inRange(agencyPersonnelRow, on, at.filingYears),
      ),
    );
    inRangeOfficers.set(key, found);
    return found;
  }

  const days = new Map<string, ReturnType<typeof readRecordDate>>();
  const loggedDates = new Set<string>();
  function dayOf({ record, recordDate }: PersonnelQuery): RecordDay | null {
    if (recordDate === null) return null;
    const { value } = recordDate;
    let read = days.get(value);
    if (read === undefined) {
      read = readRecordDate(value);
      days.set(value, read);
    }
    const logged = `${record}\n${value}`;
    if (read.skipped && !loggedDates.has(logged)) {
      loggedDates.add(logged);
      skippedDate(record, value);
    }
    const { date, first } = read;
    return date === null || first === null
      ? null
      : { kind: recordDate.kind, first, last: date };
  }

  function skippedDate(record: string, value: string): void {
    logger.info(
      `${namespace}: the record date ${JSON.stringify(value)} of ${record} is not a date, so no officer is left out by date.`,
    );
  }

  // The saved match of a text in a record: the newest succeeded outcome of its
  // request, the results the first run gave for every person in it.
  // Once a text is matched, the match is used as is and never checked again
  // (owner, 2026-12-20).
  async function savedMatchOf(
    request: CallRequest,
    record: string,
  ): Promise<PersonnelResult[] | undefined> {
    const envelope = await cache.readCallResult(request);
    const outcome = [...(envelope?.spec.outcomes ?? [])]
      .reverse()
      .find(({ status }) => status === "succeeded");
    if (outcome === undefined) return undefined;
    const parsed = savedMatch.safeParse(outcome.response);
    if (!parsed.success)
      throw new Error(
        `${namespace}: the saved match of record ${record} cannot be read: ${zodProblems(parsed.error)}`,
        { cause: parsed.error },
      );
    return parsed.data.results;
  }

  // Saves the results of a text in which at least one person matched. A
  // record and text is matched once per call, so it is saved once.
  async function saveMatch(
    request: CallRequest,
    startedAt: string,
    results: PersonnelResult[],
  ): Promise<void> {
    await cache.appendOutcome(request, {
      status: "succeeded",
      startedAt,
      completedAt: now().toISOString(),
      response: { results },
      commandId,
      intakeVersion: intakeVersion(),
    });
  }

  // Links one person: the first officer that fits (design decision 23), when
  // officers fit at one of the agencies and no other (design decision 24).
  async function matchPerson(
    query: PersonnelQuery,
    name: PersonName,
    of: readonly { agency: Agency; candidates: RosterOfficer[] }[],
    on: RecordDay | null,
  ): Promise<PersonnelResult> {
    const fits = [];
    for (const { agency: at, candidates } of of) {
      const ranked = matcher
        .fitting(name, candidates)
        .map(({ officer, fit }) => {
          // Candidates come from officersOn, so each has an agency_personnel row on the date.
          const agencyPersonnelRow = agencyPersonnelOnDate(
            officer.agencyPersonnel,
            on,
            at.filingYears,
          );
          if (agencyPersonnelRow === undefined)
            throw new Error(
              `${namespace}: an officer fit for record ${query.record} has no agency_personnel row on its date (invariant broken).`,
            );
          return {
            fit,
            service: serviceStart(officer.agencyPersonnel, on),
            agencyPersonnelRow,
          };
        })
        .sort(
          (left, right) =>
            compareFit(left.fit, right.fit) ||
            (left.service === right.service
              ? 0
              : left.service === undefined
                ? 1
                : right.service === undefined
                  ? -1
                  : byId(left.service, right.service)) ||
            byId(left.agencyPersonnelRow.id, right.agencyPersonnelRow.id),
        );
      const first = ranked[0];
      if (first !== undefined) fits.push(first);
    }
    const [only] = fits;
    if (only === undefined || fits.length > 1)
      return { reason: "no-officer", name: name.shown };
    const agencyPersonnelId = await ledger.sourceIdFor(
      namespace,
      "AgencyPersonnel",
      only.agencyPersonnelRow.id,
    );
    return { agencyPersonnelId };
  }

  // The database ID of the agency or the person of a matched agency_personnel
  // row. Read-only: no ledger record is written.
  async function columnOf(
    agencyPersonnelId: string,
    column: "agency_id" | "personnel_id",
  ): Promise<{ id: string; value: string }> {
    const id = await ledger.read(
      namespace,
      "AgencyPersonnel",
      agencyPersonnelId,
    );
    if (id === undefined)
      throw new Error(
        `AgencyPersonnel source id ${agencyPersonnelId} resolves to no canonical agency_personnel row in ${namespace} (ADR 0023).`,
      );
    const [row] = rowsFromResult(
      await client.query(
        `select ${column}::text as ${column} from agency_personnel where id = $1`,
        [id],
      ),
    );
    if (row === undefined)
      throw new Error(
        `agency_personnel row ${id} (source id ${agencyPersonnelId} in ${namespace}) is not in the database.`,
      );
    return { id, value: String(row[column]) };
  }

  // The people of an agency for the link of arrest officers: each person's
  // rows with their badge number, and the TCOLE roster's source record IDs in
  // the person's provenance.
  async function arrestRoster(agencyId: string): Promise<ArrestRosterPerson[]> {
    const at = await agency(agencyId);
    const rows = rowsFromResult(
      await client.query(
        `select ap.id as agency_personnel_id, ap.badge_number,
                o.id as personnel_id,
                coalesce(
                  (select jsonb_agg(distinct field.value ->> 'source_record_id')
                     from jsonb_each(o.data_source_values) as field
                    where field.value ->> 'source_namespace' = $2
                      and field.value ->> 'source_record_id' is not null),
                  '[]'::jsonb
                ) as tcole_ids
           from agency_personnel ap
           join personnel o on o.id = ap.personnel_id
          where ap.agency_id = $1`,
        [at.id, TCOLE_ROSTER_NAMESPACE],
      ),
    );
    const badgeOf = new Map<string, string | null>();
    const tcoleIdsOf = new Map<string, string[]>();
    for (const row of rows) {
      badgeOf.set(
        String(row.agency_personnel_id),
        row.badge_number == null ? null : String(row.badge_number),
      );
      tcoleIdsOf.set(
        String(row.personnel_id),
        z.array(z.string()).parse(row.tcole_ids),
      );
    }
    return at.officers.map((officer) => ({
      name: officer.name,
      personnelId: officer.personnelId,
      agencyPersonnel: officer.agencyPersonnel.map((row) => ({
        ...row,
        badgeNumber: badgeOf.get(row.id) ?? null,
      })),
      tcoleIds: tcoleIdsOf.get(officer.personnelId) ?? [],
    }));
  }

  async function savedArrestOfficerMatchOf(
    agencyId: string,
    badge: string,
    name: string | null,
  ): Promise<SavedArrestOfficerMatch | undefined> {
    const envelope = await cache.readCallResult(
      arrestOfficerMatchRequest(agencyId, badge, name),
    );
    const outcome = [...(envelope?.spec.outcomes ?? [])]
      .reverse()
      .find(({ status }) => status === "succeeded");
    if (outcome === undefined) return undefined;
    const parsed = savedArrestOfficerMatch.safeParse(outcome.response);
    if (!parsed.success)
      throw new Error(
        `${namespace}: the saved match of badge ${JSON.stringify(badge)} and name ${JSON.stringify(name)} cannot be read: ${zodProblems(parsed.error)}`,
        { cause: parsed.error },
      );
    return parsed.data;
  }

  return {
    textKey,
    stateFiles: () => stateFiles,
    async linkArrestOfficers(input) {
      const startedAt = now().toISOString();
      const { result, files } = await linkArrestOfficers(
        {
          namespace,
          logger,
          people: arrestRoster,
          personOfTcoleId: (tcolePublicGuid) =>
            ledger.read(TCOLE_ROSTER_NAMESPACE, "Personnel", tcolePublicGuid),
          sourceIdOfRow: (id) =>
            ledger.sourceIdFor(namespace, "AgencyPersonnel", id),
          rowOfSourceId: (id) => ledger.read(namespace, "AgencyPersonnel", id),
          async savedNameMatch(agencyId, text) {
            const linked = (
              (await savedMatchOf(matchRequest(agencyId, text), agencyId)) ?? []
            ).flatMap((result) =>
              "agencyPersonnelId" in result ? [result.agencyPersonnelId] : [],
            );
            return linked.length === 1 ? linked[0] : undefined;
          },
          savedMatch: savedArrestOfficerMatchOf,
          async saveMatch(agencyId, badge, name, match) {
            await cache.appendOutcome(
              arrestOfficerMatchRequest(agencyId, badge, name),
              {
                status: "succeeded",
                startedAt,
                completedAt: now().toISOString(),
                response: match,
                commandId,
                intakeVersion: intakeVersion(),
              },
            );
          },
          async loadedLinks(agencyId) {
            const at = await agency(agencyId);
            return rowsFromResult(
              await client.query(
                `select a.booking_number, link.role, link.agency_personnel_id
                   from arrest_agency_personnel link
                   join arrest a on a.id = link.arrest_id
                  where a.agency_id = $1`,
                [at.id],
              ),
            ).map((row) => ({
              booking: String(row.booking_number),
              role: String(row.role),
              agencyPersonnelRowId: String(row.agency_personnel_id),
            }));
          },
        },
        input,
      );
      stateFiles = files;
      return result;
    },
    async agencyOfPersonnel(agencyPersonnelId) {
      const { id, value } = await columnOf(agencyPersonnelId, "agency_id");
      const sourceId = await ledger.readSourceName(namespace, "Agency", value);
      if (sourceId === undefined)
        throw new Error(
          `agency ${value} of agency_personnel row ${id} has no source ID in ${namespace}.`,
        );
      return sourceId;
    },
    // An opaque value, the same for every row of one person: the SHA-256 of
    // the namespace and the person's ID, so no canonical ID reaches the
    // source (ADR 0023).
    async personOfPersonnel(agencyPersonnelId) {
      const { value } = await columnOf(agencyPersonnelId, "personnel_id");
      return createHash("sha256")
        .update(`${namespace}\n${value}`)
        .digest("hex");
    },
    async resolvePersonnel(queries) {
      const results: PersonnelResult[][] = new Array(queries.length);
      const read: {
        index: number;
        on: RecordDay | null;
        of: { agency: Agency; candidates: RosterOfficer[] }[];
        names?: PersonName[];
      }[] = [];
      const startedAt = now().toISOString();
      // Queries of one call with the same record and text are one query:
      // matched once, against the agencies of all of them, and each gets that
      // result.
      const firstOf = new Map<string, number>();
      const sameAs = new Map<number, number>();
      const agenciesOf = new Map<number, string[]>();
      for (const [index, query] of queries.entries()) {
        const key = JSON.stringify([query.record, textKey(query.text)]);
        const first = firstOf.get(key);
        if (first === undefined) {
          firstOf.set(key, index);
          agenciesOf.set(index, [...query.agencyIds]);
        } else {
          const date = query.recordDate;
          const firstDate = queries[first]!.recordDate;
          if (
            date?.value !== firstDate?.value ||
            date?.kind !== firstDate?.kind
          )
            throw new Error(
              `${namespace}: record ${query.record} has the text with SHA-256 ${createHash("sha256").update(textKey(query.text)).digest("hex")} with two record dates, ${JSON.stringify(firstDate)} and ${JSON.stringify(date)} (invariant broken).`,
            );
          sameAs.set(index, first);
          agenciesOf.get(first)!.push(...query.agencyIds);
        }
      }
      // The saved matches of the unique queries are read before the loop, a
      // bounded number at a time; the loop awaits each in query order, so a
      // read or parse error fails the call where it did when read in the loop.
      const savedOf = new Map<number, Promise<PersonnelResult[] | undefined>>();
      const unique = [...firstOf.values()];
      let next = 0;
      const startRead = (): void => {
        const index = unique[next++];
        if (index === undefined) return;
        const query = queries[index]!;
        const read = savedMatchOf(
          matchRequest(query.record, query.text),
          query.record,
        );
        // Awaited in order by the loop; this only marks an early failure handled.
        read.catch(() => undefined);
        void read.finally(startRead).catch(() => undefined);
        savedOf.set(index, read);
      };
      for (let reads = 0; reads < SAVED_MATCH_READS_AT_ONCE; reads += 1)
        startRead();
      // Texts are compared as `textKey` gives them.
      const linked = new Set<string>();
      for (const [index, original] of queries.entries()) {
        if (sameAs.has(index)) continue;
        const query = { ...original, agencyIds: agenciesOf.get(index)! };
        // A saved match comes first: no officer lookup, no reading of names,
        // no AI (design decision 25).
        const saved = await savedOf.get(index)!;
        if (saved !== undefined) {
          results[index] = saved;
          linked.add(textKey(query.text));
          continue;
        }
        const on = dayOf(query);
        // Each agency once, though two source IDs may be one agency.
        const given = (
          await Promise.all([...new Set(query.agencyIds)].map(agency))
        ).filter(
          (at, index, all) => all.findIndex(({ id }) => id === at.id) === index,
        );
        const inRangeOf = given.map((at) => officersOn(at, on));
        const found = matcher.readText(query.text, inRangeOf.flat());
        if ("reason" in found) {
          results[index] = [{ reason: found.reason }];
          continue;
        }
        const candidates = new Set(found.candidates);
        read.push({
          index,
          on,
          of: given.map((at, position) => ({
            agency: at,
            candidates: inRangeOf[position]!.filter((officer) =>
              candidates.has(officer),
            ),
          })),
          ...("names" in found ? { names: found.names } : {}),
        });
      }

      const open = read.filter(({ names }) => names === undefined);
      const answers =
        open.length === 0
          ? []
          : await readNames(open.map(({ index }) => queries[index]!.text));
      if (answers.length !== open.length)
        throw new Error(
          `${namespace}: AI gave ${answers.length} answer(s) for ${open.length} text(s).`,
        );
      const answerOf = new Map(open.map((entry, at) => [entry, answers[at]!]));
      const answered = new Map<string, { text: string; answer: PersonNames }>();
      const notReached = new Set<string>();
      for (const entry of read) {
        const query = queries[entry.index]!;
        const answer = answerOf.get(entry);
        if (entry.names === undefined && answer === undefined)
          throw new Error(
            `${namespace}: record ${query.record} has no AI answer for a text sent to AI (invariant broken).`,
          );
        const people: (PersonName | PersonnelResult)[] =
          entry.names ??
          (answer?.type === "name"
            ? answer.names.map((name) => matcher.readName(name))
            : [
                {
                  reason:
                    answer?.type === "not-name"
                      ? "not-a-person"
                      : answer?.type === "unknown"
                        ? "name-unknown"
                        : "ai-not-reached",
                },
              ]);
        // One result for each person (spec "One result for each person"); a
        // text that names nobody gives one result (design decision 1).
        const found: PersonnelResult[] = [];
        for (const person of people)
          found.push(
            "words" in person
              ? await matchPerson(query, person, entry.of, entry.on)
              : person,
          );
        results[entry.index] =
          found.length > 1 &&
          found.every(
            (result) => "reason" in result && result.reason === "not-a-person",
          )
            ? [{ reason: "not-a-person" }]
            : found;
        // A text linked in any record, as a plain name or through AI, gets no
        // "AI read ... no officer linked" line.
        if (found.some((result) => "agencyPersonnelId" in result)) {
          await saveMatch(
            matchRequest(query.record, query.text),
            startedAt,
            results[entry.index]!,
          );
          linked.add(textKey(query.text));
          continue;
        }
        if (answer === undefined) continue;
        if (answer.type === "name" || answer.type === "not-name")
          answered.set(textKey(query.text), { text: query.text, answer });
        else if (answer.type === "ai-not-reached")
          notReached.add(textKey(query.text));
      }
      for (const [key, { text, answer }] of answered)
        if (!linked.has(key))
          logger.info(
            `${namespace}: AI read ${JSON.stringify(text)} as ${answer.type === "name" ? answer.names.map((name) => JSON.stringify(name)).join(", ") : "no person"}; no officer linked.`,
          );
      logger.info(
        `${namespace}: ${notReached.size} text(s) not asked because AI was not reached.`,
      );
      for (const [index, first] of sameAs)
        results[index] = [...results[first]!];
      return results;
    },

    async resolveAgency({ agencyName, state }) {
      // Match an agency by name, normalizing both sides (lowercase, non-alnum →
      // single space) so punctuation/casing never blocks a hit. A unique match
      // mints (or reuses) its source id (ADR 0023); anything else — no match or
      // more than one agency sharing the name — is null.
      const spellings = agencyNameSpellings(agencyName);
      if (spellings[0]!.length < 3) return null;
      const rows = rowsFromResult(
        await client.query(
          `select id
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
      return { agencyId };
    },
  };
}
