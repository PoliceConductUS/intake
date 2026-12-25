import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { zodProblems } from "../../../../../src/shared/zod-problems.js";
import type {
  EmittedRecords,
  PersonnelQuery,
  TransformDataContext,
  TransformDeps,
  SourceTransform,
} from "../../../../../src/cli/transform/source-transform.js";
import type { Finding } from "../../../../../src/shared/data-annotations.js";
import {
  agencyNameSpellings,
  normalizedAgencyName,
} from "../../../../../src/cli/import/artifacts/case-normalization.js";
import { slugify } from "../../../../lib/civil-defendants.js";
import {
  civilCaseNaturalId,
  normalizeDocketNumber,
} from "../../../../lib/civil-case-id.js";
import {
  checkAnswerCount,
  linkedPersonnel,
  NO_OFFICER_LINKED,
  resultsOf,
  whyNoLink,
} from "../../../../lib/officer-results.js";
import { isRealDay } from "../../../../../src/shared/names/agency-personnel-on-date.js";
import { stateAuthorityRecords } from "../../../../lib/state-authority-findings.js";

const SOURCE = "com/courtlistener/www/api";
const COURTLISTENER = "https://www.courtlistener.com";

type Docket = {
  id?: number | string;
  case_name?: string;
  docket_number?: string;
  court?: string;
  date_filed?: string | null;
  date_terminated?: string | null;
  cause?: string;
  absolute_url?: string;
  parties?: string[];
};

// The file envelope, checked with zod: a missing field is reported below, and
// a field of another type is a changed shape that stops the transform (owner,
// 2026-12-22). Each docket is checked against docketShape in the loop.
// `agency.id` is the namespace-local agency source id the acquire stamped
// (ADR 0023); the import resolves it back to the canonical agency.
// `agency.names` is every name of the agency the acquire searched for; a file
// written before 2026-12-20 has none.
const envelopeShape = z.object({
  agency: z
    .object({
      id: z.string().nullish(),
      name: z.string().nullish(),
      state: z.string().nullish(),
      names: z.array(z.string()).nullish(),
    })
    .nullish(),
  dockets: z.array(z.custom<Docket>()).nullish(),
});

// The fields of a saved docket, as the acquire checked them. Any other shape
// means the saved file is not what the acquire writes (invariant broken).
// `parties` is checked below, with its own message.
const docketShape = z
  .object({
    id: z.union([z.string(), z.number()]).nullish(),
    case_name: z.string().nullish(),
    docket_number: z.string().nullish(),
    court: z.string().nullish(),
    date_filed: z.string().nullish(),
    date_terminated: z.string().nullish(),
    cause: z.string().nullish(),
    absolute_url: z.string().nullish(),
  })
  .passthrough();

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function problem(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const transform: SourceTransform = async ({
  paths,
  data,
  logger,
}: TransformDeps) => {
  const log = logger ?? { info() {} };
  if (data === undefined) {
    throw new Error(
      `${SOURCE}: transform requires a data context (DATABASE_URL) to resolve officers (ADR 0023).`,
    );
  }
  const envelopePaths = paths.filter((p) => p.endsWith(".dockets.json"));
  // Sorted, so that the log is the same in each run.
  const files = (
    envelopePaths.length > 0 ? envelopePaths : await collectEnvelopePaths(paths)
  ).sort();

  const civilCases: EmittedRecords = {};
  const personnel: EmittedRecords = {};
  const links: EmittedRecords = {};
  const docketsOfCase = new Map<
    string,
    { url: string; dockets: CaseDocket[] }
  >();
  const states = new Set<string>();
  // The findings of each state's licensing authority, by docket.
  const findingsOf = new Map<string, Map<string, Finding>>();
  let emitted = 0;
  let notBuildable = 0;
  let severalAgenciesNoOfficer = 0;
  let noOfficerLinked = 0;
  // A case in several agencies' files is one record: its parties are matched
  // once, at the agencies it names as a party (design decision 24).
  const cases = new Map<
    string,
    {
      file: string;
      url: string;
      docket: Docket;
      agencies: {
        agencyId: string;
        agencyName: string;
        state: string;
        /** The agency's names, as `normalizedAgencyName` gives them. */
        names: Set<string>;
      }[];
    }
  >();

  for (const file of files) {
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(file, "utf8"));
    } catch (error) {
      throw new Error(`${SOURCE}: cannot read ${file}: ${problem(error)}`);
    }
    const fitsEnvelope = envelopeShape.safeParse(raw);
    if (!fitsEnvelope.success)
      throw new Error(
        `${SOURCE}: ${file} does not have the expected shape (${zodProblems(fitsEnvelope.error)}).`,
      );
    const envelope = fitsEnvelope.data;
    const agencyId = text(envelope.agency?.id);
    const agencyName = text(envelope.agency?.name);
    const state = text(envelope.agency?.state).toUpperCase();
    if (agencyId === "" || agencyName === "" || state === "") {
      throw new Error(`${SOURCE}: ${file} has no agency ID, name or state.`);
    }
    if (!Array.isArray(envelope.dockets)) {
      throw new Error(`${SOURCE}: ${file} has no list of dockets.`);
    }
    states.add(state);
    const agencyNames = new Set(
      [agencyName, ...(envelope.agency?.names ?? [])].map(normalizedAgencyName),
    );

    for (const [index, docket] of envelope.dockets.entries()) {
      const shape = docketShape.safeParse(docket);
      if (!shape.success)
        throw new Error(
          `${SOURCE}: ${file} docket ${index + 1} does not have the expected shape (${zodProblems(shape.error)}) (invariant broken).`,
        );
      const docketId = text(String(docket.id ?? ""));
      if (docketId === "") {
        throw new Error(`${SOURCE}: ${file} docket ${index + 1} has no ID.`);
      }
      // A string would be read one letter at a time.
      const parties: unknown = docket.parties;
      if (
        parties !== undefined &&
        !(
          Array.isArray(parties) &&
          parties.every((party) => typeof party === "string")
        )
      ) {
        throw new Error(
          `${SOURCE}: ${file} docket ${docketId} has parties that are not a list of names: ${JSON.stringify(parties)}.`,
        );
      }
      const address = text(docket.absolute_url);
      if (address === "") {
        throw new Error(
          `${SOURCE}: ${file} docket ${docketId} has no address.`,
        );
      }
      const url = address.startsWith("http")
        ? address
        : `${COURTLISTENER}${address}`;
      const agency = { agencyId, agencyName, state, names: agencyNames };
      const earlier = cases.get(docketId);
      if (earlier === undefined) {
        cases.set(docketId, { file, url, docket, agencies: [agency] });
        continue;
      }
      // Different copies of one docket stop the transform (owner, 2026-12-21),
      // apart from their parties: parties are expected to change, so copies
      // are compared without them and the case has every distinct name of
      // every copy, the first file's names first (owner, 2026-12-22).
      if (
        !isDeepStrictEqual(
          withoutParties(earlier.docket),
          withoutParties(docket),
        )
      )
        throw new Error(
          `${SOURCE}: docket ${docketId} in ${file} is different from the same docket in ${earlier.file}.`,
        );
      const names = new Set((earlier.docket.parties ?? []).map(text));
      cases.set(docketId, {
        file,
        url,
        docket: {
          ...earlier.docket,
          parties: [
            ...(earlier.docket.parties ?? []),
            ...(docket.parties ?? []).filter((party) => {
              const name = text(party);
              if (names.has(name)) return false;
              names.add(name);
              return true;
            }),
          ],
        },
        agencies: [...earlier.agencies, agency],
      });
    }
  }

  const queries: PersonnelQuery[] = [];
  const found = [...cases].map(([docketId, found]) => {
    const firstQuery = queries.length;
    const allAgencyIds = [
      ...new Set(found.agencies.map(({ agencyId }) => agencyId)),
    ];
    // A case in several agencies' files is matched only at the agencies it
    // names as a party: a party text that is one of the agency's names, as
    // `resolveAgency` compares them (design decision 24). With none named, each
    // text is still asked, with no agency, so that its saved match is returned.
    const spellings = new Set(
      (found.docket.parties ?? [])
        .map(agencyNameSpellings)
        .filter(([spelledOut]) => spelledOut!.length >= 3)
        .flat(),
    );
    const agencyIds =
      allAgencyIds.length === 1
        ? allAgencyIds
        : allAgencyIds.filter((id) =>
            found.agencies.some(
              ({ agencyId, names }) =>
                agencyId === id &&
                [...names].some((name) => spellings.has(name)),
            ),
          );
    const filed = text(found.docket.date_filed);
    // A text repeated in one case is asked, and counted, once.
    const asked = new Set<string>();
    for (const party of found.docket.parties ?? []) {
      const name = text(party);
      if (name === "" || asked.has(name)) continue;
      asked.add(name);
      queries.push({
        record: docketId,
        agencyIds,
        text: name,
        recordDate: filed === "" ? null : { value: filed, kind: "filed" },
      });
    }
    return {
      ...found,
      docketId,
      agencyCount: allAgencyIds.length,
      firstQuery,
      queryCount: queries.length - firstQuery,
    };
  });

  const matched = await data.resolvePersonnel(queries);
  checkAnswerCount(matched, queries.length, SOURCE);
  for (const {
    file,
    agencies,
    agencyCount,
    docketId,
    url,
    docket,
    firstQuery,
    queryCount,
  } of found) {
    const filed = text(docket.date_filed);
    const results = Array.from({ length: queryCount }, (_, offset) =>
      resultsOf(matched, firstQuery + offset, SOURCE),
    ).flat();
    // A personnel record is linked to the case once, for the first party
    // that matches it; a later party matching the same record goes unmatched
    // (owner, 2026-12-22). `linkedPersonnel` keeps each record's first match.
    const resolvedPersonnelIds = linkedPersonnel(results);
    if (resolvedPersonnelIds.length === 0) {
      const left = `${SOURCE}: docket ${docketId} (${url}) left out: ${NO_OFFICER_LINKED}: ${whyNoLink(results)}`;
      if (agencyCount === 1) {
        noOfficerLinked += 1;
        log.info(`${left}.`);
        continue;
      }
      // A case found for several agencies with no officer linked is reported
      // on the licensing authority of each state of its agencies (design
      // decision 24).
      const ofStates = [...new Set(agencies.map(({ state }) => state))];
      for (const state of ofStates) {
        const ofState = findingsOf.get(state) ?? new Map<string, Finding>();
        findingsOf.set(state, ofState);
        ofState.set(docketId, {
          code: "docket-no-officer-linked",
          type: "warning",
          field: "civil_cases",
          value: { case_name: docket.case_name ?? null },
          message: `A court record found in searches for ${agencyCount} agencies is left out of this site because no officer is linked to it. An officer is linked to such a record only at a department that the record names as a party. You can see the record here: ${url}`,
          evidence: [{ url }],
          source_namespace: SOURCE,
          source_record_id: docketId,
        });
      }
      severalAgenciesNoOfficer += 1;
      log.info(
        `${left}; found for ${agencyCount} agencies, so reported on the licensing authority of ${ofStates.join(" and ")}.`,
      );
      continue;
    }

    // A docket with a linked officer has its agencies all in one state, the
    // case's location. The check comes after matching, so a docket with no
    // officer linked is left out above (owner, 2026-12-22).
    const states = [...new Set(agencies.map(({ state }) => state))];
    if (states.length > 1)
      throw new Error(
        `${SOURCE}: docket ${docketId} is in the files of agencies in different states: ${states.join(", ")}.`,
      );
    const state = states[0]!;

    const title = text(docket.case_name);
    if (title === "" || !isRealDay(filed)) {
      const date =
        filed === ""
          ? "filing date"
          : `filing date that is a real day (it gives ${JSON.stringify(filed)})`;
      const missing = [
        ...(title === "" ? ["a title"] : []),
        ...(isRealDay(filed) ? [] : [`a ${date}`]),
      ].join(" and ");
      const lacks = [
        ...(title === "" ? ["title"] : []),
        ...(isRealDay(filed) ? [] : [date]),
      ].join(" and ");
      // The finding goes on the licensing authority of the case's state,
      // naming the agency of each linked officer, from the officer's
      // agency_personnel row (owner, 2026-12-22).
      const named = await linkedAgencyNames(
        data,
        docketId,
        agencies,
        resolvedPersonnelIds,
      );
      const ofState = findingsOf.get(state) ?? new Map<string, Finding>();
      findingsOf.set(state, ofState);
      if (!ofState.has(docketId))
        ofState.set(docketId, {
          code: "docket-not-buildable",
          type: "warning",
          field: "civil_cases",
          value: {
            case_name: docket.case_name ?? null,
            date_filed: docket.date_filed ?? null,
          },
          message: `A court record naming ${named} is left out of this site because CourtListener, a free website of court records, lists it without ${missing}. You can see the record here: ${url}`,
          evidence: [{ url }],
          source_namespace: SOURCE,
          source_record_id: docketId,
        });
      notBuildable += 1;
      log.info(
        `${SOURCE}: docket ${docketId} (${url}) left out: names an officer (${resolvedPersonnelIds.join(", ")}) but has no ${lacks}; reported on the licensing authority of ${state}.`,
      );
      continue;
    }

    // Canonical id is the natural docket key (ADR 0028), shared with the
    // Clearinghouse. `docket.court` is already CourtListener's court_id (the
    // acquire stores court_id), so it is the court token directly.
    const courtToken = text(docket.court);
    const docketNumber = normalizeDocketNumber(text(docket.docket_number));
    if (courtToken === "" || docketNumber === "") {
      throw new Error(
        `${SOURCE}: ${file} docket ${docketId} names an officer but has no court or no docket number.`,
      );
    }
    const terminated = text(docket.date_terminated);
    if (terminated !== "" && !isRealDay(terminated)) {
      throw new Error(
        `${SOURCE}: ${file} docket ${docketId} has a termination date that is not a date: ${JSON.stringify(docket.date_terminated)}.`,
      );
    }
    const caseId = civilCaseNaturalId(courtToken, docketNumber);
    const copy: CaseDocket = {
      origin: `docket ${docketId} in ${file}`,
      title,
      cause: text(docket.cause),
      end: terminated === "" ? null : terminated.slice(0, 10),
      shared: {
        cause_number: docketNumber,
        court: courtToken,
        filed_date: filed.slice(0, 10),
        location_path_id: state.toLowerCase(),
      },
    };
    const ofCase = docketsOfCase.get(caseId);
    if (ofCase !== undefined) ofCase.dockets.push(copy);
    else {
      // The first kept docket's page and link are kept (owner, 2026-12-22).
      docketsOfCase.set(caseId, { url, dockets: [copy] });
      links[`${caseId}|courtlistener`] = {
        spec: {
          civil_case_id: caseId,
          url,
          title: "CourtListener docket",
        },
      };
    }
    for (const agencyPersonnelId of resolvedPersonnelIds) {
      personnel[`${caseId}|${agencyPersonnelId}`] = {
        spec: {
          civil_case_id: caseId,
          agency_personnel_id: agencyPersonnelId,
        },
      };
    }
    emitted += 1;
  }

  for (const [caseId, { url, dockets }] of docketsOfCase) {
    const { title, cause, end, shared } = caseFromDockets(caseId, dockets);
    civilCases[caseId] = {
      spec: {
        id: caseId,
        title,
        cause_number: shared.cause_number,
        court: shared.court,
        filed_date: shared.filed_date,
        claims_summary: cause || title,
        slug: slugify(`${title}-${caseId}`),
        outcome: null,
        primary_source_url: url,
        date_terminated: end,
        location_path_id: shared.location_path_id,
      },
    };
  }

  log.info(
    `${SOURCE}: ${Object.keys(civilCases).length} cases written, ` +
      `${Object.keys(personnel).length} case-personnel links, ${Object.keys(links).length} source links; ` +
      `dockets left out: ${noOfficerLinked} with ${NO_OFFICER_LINKED}, ${notBuildable} that cannot build a case, ${severalAgenciesNoOfficer} found for several agencies with no officer linked.`,
  );

  return {
    artifacts: [
      { kind: "CivilCases", records: civilCases },
      { kind: "CivilCasePersonnel", records: personnel },
      { kind: "CivilCaseLinks", records: links },
      {
        kind: "LicensingAuthorities",
        records: stateAuthorityRecords(
          states,
          new Map(
            [...findingsOf].map(([state, findings]) => [
              state,
              [...findings.values()],
            ]),
          ),
        ),
      },
    ],
    accounting: [
      {
        input: "dockets",
        read: cases.size,
        emitted,
        reported: notBuildable + severalAgenciesNoOfficer,
        notSelected: { [NO_OFFICER_LINKED]: noOfficerLinked },
      },
    ],
  };
};

async function collectEnvelopePaths(paths: string[]): Promise<string[]> {
  const files: string[] = [];
  for (const p of paths) {
    let entries: string[];
    try {
      entries = await readdir(p);
    } catch (error) {
      throw new Error(
        `${SOURCE}: cannot read input path ${p}: ${problem(error)}`,
      );
    }
    for (const entry of entries) {
      if (entry.endsWith(".dockets.json")) files.push(path.join(p, entry));
    }
  }
  return files;
}

/**
 * "an officer of <agency>" or "officers of <agency> and <agency>": the
 * agencies of the docket's linked agency_personnel rows, in docket agency
 * order. A row at an agency that is not one of the docket's stops the
 * transform.
 */
async function linkedAgencyNames(
  data: TransformDataContext,
  docketId: string,
  agencies: { agencyId: string; agencyName: string }[],
  agencyPersonnelIds: string[],
): Promise<string> {
  if (data.agencyOfPersonnel === undefined)
    throw new Error(
      `${SOURCE}: the transform data context has no agencyOfPersonnel.`,
    );
  const ids = new Set<string>();
  for (const agencyPersonnelId of agencyPersonnelIds) {
    const agencyId = await data.agencyOfPersonnel(agencyPersonnelId);
    if (!agencies.some((agency) => agency.agencyId === agencyId))
      throw new Error(
        `${SOURCE}: docket ${docketId}: agency_personnel row ${agencyPersonnelId} is at agency ${agencyId}, which is not one of the docket's agencies (invariant broken).`,
      );
    ids.add(agencyId);
  }
  // One name per agency, though a file may list the docket twice.
  const names = [
    ...new Map(
      agencies
        .filter(({ agencyId }) => ids.has(agencyId))
        .map(({ agencyId, agencyName }) => [agencyId, agencyName]),
    ).values(),
  ];
  return names.length === 1
    ? `an officer of ${names[0]}`
    : `officers of ${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** One docket's record of a case, before the dockets of the case are joined. */
type CaseDocket = {
  origin: string;
  title: string;
  /** The docket's own `cause`; "" when blank. */
  cause: string;
  /** YYYY-MM-DD, or null when the case is still open. */
  end: string | null;
  shared: {
    cause_number: string;
    court: string;
    filed_date: string;
    location_path_id: string;
  };
};

/**
 * The case that every docket of one court and docket number gives. All
 * dockets must share every field but end date, cause and title. The dockets
 * with the latest end date (a blank one is still open, so latest) supply
 * those three: their titles must be the same, and so must their filled-in
 * causes, a blank cause giving way to a filled-in one; the other dockets'
 * end date, cause and title are not compared (owner, 2026-12-22). End dates
 * compare as text, which orders YYYY-MM-DD days. A stop names the two
 * dockets that differ.
 */
function caseFromDockets(caseId: string, dockets: CaseDocket[]): CaseDocket {
  const differ = (a: CaseDocket, b: CaseDocket): Error =>
    new Error(
      `${SOURCE}: case ${caseId} from ${b.origin} is different from the same case from ${a.origin}.`,
    );
  const first = dockets[0]!;
  for (const other of dockets)
    if (!isDeepStrictEqual(first.shared, other.shared))
      throw differ(first, other);
  const latest = dockets.some(({ end }) => end === null)
    ? null
    : dockets.map(({ end }) => end!).reduce((a, b) => (b > a ? b : a));
  const winners = dockets.filter(({ end }) => end === latest);
  const winner = winners[0]!;
  for (const other of winners)
    if (other.title !== winner.title) throw differ(winner, other);
  const filled = winners.filter(({ cause }) => cause !== "");
  for (const other of filled)
    if (other.cause !== filled[0]!.cause) throw differ(filled[0]!, other);
  return { ...winner, cause: filled[0]?.cause ?? "" };
}

/** A docket without its parties, for comparing two copies. */
function withoutParties(docket: Docket): Docket {
  const { parties: _parties, ...rest } = docket;
  return rest;
}
