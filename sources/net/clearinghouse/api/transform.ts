import { z } from "zod";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type {
  EmittedRecords,
  PersonnelQuery,
  TransformDeps,
  SourceTransform,
} from "../../../../src/cli/transform/source-transform.js";
import { slugify } from "../../../lib/civil-defendants.js";
import {
  checkAnswerCount,
  linkedPersonnel,
  NO_OFFICER_LINKED,
  resultsOf,
  whyNoLink,
} from "../../../lib/officer-results.js";
import {
  isRealDay,
  readRecordDate,
} from "../../../../src/shared/names/agency-personnel-on-date.js";
import { stateAuthorityRecords } from "../../../lib/state-authority-findings.js";
import type { Finding } from "../../../../src/shared/data-annotations.js";
import {
  civilCaseNaturalId,
  courtTokenFromName,
  normalizeDocketNumber,
} from "../../../lib/civil-case-id.js";
import { zodProblems } from "../../../../src/shared/zod-problems.js";
import { caseShape, type Case, type Defendant } from "./case-shape.js";

const SOURCE = "net/clearinghouse/api";
const AGENCY_NOT_NAMED = "no defendant names the agency";
const NO_DISTINCTIVE_WORD = "agency name has no distinctive word";
const AGENCY_STOPWORDS = new Set([
  "police",
  "department",
  "dept",
  "sheriff",
  "office",
  "county",
  "city",
  "of",
  "the",
  "and",
  "town",
  "village",
  "state",
  "patrol",
  "public",
  "safety",
]);

// Every case is read through this shape. Its filing date and filing year are
// checked against the acquire's shape only for a case that is saved: one
// written into the transform output (ruling E; owner, 2026-12-22).
const readCaseShape = caseShape.extend({
  filing_date: z.unknown().optional(),
  filing_year: z.unknown().optional(),
});
const savedFilingShape = caseShape.pick({
  filing_date: true,
  filing_year: true,
});
type ReadCase = z.infer<typeof readCaseShape>;

type AgencyCases = {
  agency?: { id?: string; name?: string; state?: string };
  cases?: unknown[];
};

// Each field the zod error names, with the value the case has there.
function wrongValues(value: unknown, error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      let at: unknown = value;
      for (const key of issue.path)
        at =
          typeof at === "object" && at !== null
            ? (at as Record<PropertyKey, unknown>)[key as PropertyKey]
            : undefined;
      return `${issue.path.join(".") || "the case"} ${JSON.stringify(at ?? null)}`;
    })
    .join(", ");
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Distinctive place tokens of an agency name (drop the generic agency words), so
// a full-text hit is only kept when a defendant institution actually names the
// same agency, not merely mentions it.
function distinctiveTokens(agencyName: string): Set<string> {
  return new Set(
    normalize(agencyName)
      .split(" ")
      .filter((token) => token.length >= 3 && !AGENCY_STOPWORDS.has(token)),
  );
}

function namesAgency(
  caseDefendants: Defendant[],
  tokens: Set<string>,
): boolean {
  for (const defendant of caseDefendants) {
    const haystack = normalize(
      `${text(defendant.institution)} ${text(defendant.name)}`,
    );
    if (haystack === "") continue;
    for (const token of tokens) {
      if (haystack.includes(token)) return true;
    }
  }
  return false;
}

// The case's filing date as given, and how it reads. Every use below reads it
// from here, so the filing day and the matcher's date never disagree.
function filingDate(civilCase: ReadCase): {
  given: string;
  read: ReturnType<typeof readRecordDate>;
} {
  const given = text(civilCase.filing_date);
  return { given, read: readRecordDate(given) };
}

const FULL_DAY = /^\d{4}-\d{2}-\d{2}/;

// The case's filing day, when its filing date is a real calendar day. A year
// alone, a month, or an impossible date gives none: no date is made up
// (owner's ruling, 2026-12-20, shared-officer-matching decision 26: a year
// alone leaves the case out).
function filedDate(civilCase: ReadCase): string | undefined {
  const { given } = filingDate(civilCase);
  return isRealDay(given) ? given.slice(0, 10) : undefined;
}

// Why a case has no filing day, as the finding and the log say it.
function noFiledDate(civilCase: ReadCase): string {
  const { given, read } = filingDate(civilCase);
  const quoted = JSON.stringify(given);
  if (given === "")
    return typeof civilCase.filing_year === "number"
      ? `only a filing year (${civilCase.filing_year})`
      : "no filing date";
  if (read.date === null)
    return FULL_DAY.test(given)
      ? `a filing date that is not a real day (${quoted})`
      : `a filing date that is not a date (${quoted})`;
  return /^\d{4}$/.test(given)
    ? `a filing date that is a year alone (${quoted})`
    : `a filing date with no day (${quoted})`;
}

// An officer is left out only when the agency_personnel row certainly started after the case, so
// a case with only a year counts as the whole year, not its 1 January.
// A filing date that cannot be read is logged here, once, and the matcher gets
// the filing year or no date in its place.
function recordDate(
  civilCase: ReadCase,
  sourceCaseId: string,
  log: { info(message: string): void },
): string | null {
  // A filing date or year of the wrong type is checked only on a case that is
  // written out (ruling E); here it is logged, and officer matching does
  // without it.
  for (const field of ["filing_date", "filing_year"] as const) {
    const value = civilCase[field];
    if (
      value != null &&
      typeof value !== (field === "filing_date" ? "string" : "number")
    )
      log.info(
        `${SOURCE}: case ${sourceCaseId} has a ${field} of the wrong type (${JSON.stringify(value)}), so officer matching does not use it.`,
      );
  }
  const { given, read } = filingDate(civilCase);
  if (read.date !== null) return given;
  const year = civilCase.filing_year;
  if (read.skipped)
    log.info(
      typeof year === "number"
        ? `${SOURCE}: the filing date ${JSON.stringify(given)} of case ${sourceCaseId} is not a date, so its filing year ${year} is used for officer matching only.`
        : `${SOURCE}: the filing date ${JSON.stringify(given)} of case ${sourceCaseId} is not a date, and the case has no filing year, so officer matching uses no date.`,
    );
  return typeof year === "number" ? String(year) : null;
}

function caseUrl(civilCase: ReadCase): string {
  const link = text(civilCase.clearinghouse_link);
  if (link === "") return "";
  return link.startsWith("http") ? link : `https://${link}`;
}

// The CivilCase identity (ADR 0028): the main docket's court-assigned key
// `court:docket` (so it converges with the same docket from CourtListener) plus
// the normalized docket number for `cause_number`. A case with no docket number
// (rare; some state cases) falls back to a deterministic court+title id and an
// empty docket number — Clearinghouse-only, so a lucky-only match is fine.
function caseIdentity(
  civilCase: Case,
  title: string,
): { id: string; docketNumber: string } {
  const dockets = civilCase.dockets ?? [];
  const main =
    dockets.find((docket) => docket.is_main_docket) ??
    dockets.find((docket) => text(docket.docket_number_manual) !== "") ??
    dockets[0];
  const courtToken = courtTokenFromName(
    text(main?.court) || text(civilCase.court),
  );
  const docketNumber = normalizeDocketNumber(
    text(main?.docket_number_manual) || text(main?.recap_docket_number),
  );
  return docketNumber !== ""
    ? { id: civilCaseNaturalId(courtToken, docketNumber), docketNumber }
    : { id: `${courtToken}:${slugify(title)}`, docketNumber: "" };
}

export const transform: SourceTransform = async ({
  paths,
  data,
  logger,
}: TransformDeps) => {
  const log = logger ?? { info() {} };
  if (data === undefined) {
    throw new Error(
      `${SOURCE}: transform requires a data context (DATABASE_URL) to resolve officers.`,
    );
  }
  const envelopePaths = paths.filter((p) => p.endsWith(".cases.json"));
  const files =
    envelopePaths.length > 0
      ? envelopePaths
      : await collectEnvelopePaths(paths);

  const civilCases: EmittedRecords = {};
  const personnel: EmittedRecords = {};
  const links: EmittedRecords = {};
  const fileOfCase = new Map<string, string>();
  const states = new Set<string>();
  const leftOut = new Map<string, Map<string, Finding>>();
  let read = 0;
  let emitted = 0;
  let reported = 0;
  let agencyNotNamed = 0;
  let noOfficerLinked = 0;
  let noDistinctiveWord = 0;
  const queries: PersonnelQuery[] = [];
  const found: {
    file: string;
    state: string;
    index: number;
    sourceCaseId: string;
    civilCase: ReadCase;
    firstQuery: number;
    queryCount: number;
  }[] = [];

  for (const file of files) {
    const envelope = JSON.parse(await readFile(file, "utf8")) as AgencyCases;
    const agencyId = text(envelope.agency?.id);
    const agencyName = text(envelope.agency?.name);
    const state = text(envelope.agency?.state).toLowerCase();
    if (agencyId === "" || agencyName === "" || state === "") {
      throw new Error(`${SOURCE}: ${file} has no agency ID, name or state.`);
    }
    if (!Array.isArray(envelope.cases)) {
      throw new Error(`${SOURCE}: ${file} has no list of cases.`);
    }
    states.add(state);
    const tokens = distinctiveTokens(agencyName);
    if (tokens.size === 0) {
      log.info(
        `clearinghouse: ${agencyName} (${agencyId}) has no distinctive word in its name, so none of its ${envelope.cases.length} case(s) can be matched to it.`,
      );
    }

    for (const [index, rawCase] of envelope.cases.entries()) {
      read += 1;
      // The acquire checks every field read here against the same shape
      // (case-shape.ts), so a case that does not fit it was never acquired.
      const fits = readCaseShape.safeParse(rawCase);
      // The message names the case ID and each wrong value, as drift 10 asks
      // for a filing date of the wrong kind.
      if (!fits.success)
        throw new Error(
          `${SOURCE}: ${file} case ${index + 1}, ID ${JSON.stringify((rawCase as { id?: unknown } | null)?.id ?? null)}, does not have the expected shape (${zodProblems(fits.error)}), with ${wrongValues(rawCase, fits.error)} (invariant broken).`,
        );
      const civilCase = fits.data;
      const sourceCaseId = text(String(civilCase.id ?? ""));
      if (sourceCaseId === "") {
        throw new Error(`${SOURCE}: ${file} case ${index + 1} has no ID.`);
      }
      if (tokens.size === 0) {
        noDistinctiveWord += 1;
        continue;
      }
      const defendants = civilCase.case_defendants ?? [];
      if (!namesAgency(defendants, tokens)) {
        agencyNotNamed += 1;
        continue;
      }

      const firstQuery = queries.length;
      const date = recordDate(civilCase, sourceCaseId, log);
      // A text repeated in one case is asked, and counted, once.
      const asked = new Set<string>();
      for (const defendant of defendants) {
        const name = text(defendant.name);
        if (name === "" || asked.has(name)) continue;
        asked.add(name);
        queries.push({
          record: sourceCaseId,
          agencyIds: [agencyId],
          text: name,
          recordDate: date === null ? null : { value: date, kind: "filed" },
        });
      }
      found.push({
        file,
        state,
        index,
        sourceCaseId,
        civilCase,
        firstQuery,
        queryCount: queries.length - firstQuery,
      });
    }
  }

  const matched = await data.resolvePersonnel(queries);
  checkAnswerCount(matched, queries.length, SOURCE);
  for (const {
    file,
    state,
    index,
    sourceCaseId,
    civilCase: readCase,
    firstQuery,
    queryCount,
  } of found) {
    const title = text(readCase.name);
    const url = caseUrl(readCase);
    const caseLabel = `case ${sourceCaseId}${url === "" ? "" : ` (${url})`}`;
    const results = Array.from({ length: queryCount }, (_, offset) =>
      resultsOf(matched, firstQuery + offset, SOURCE),
    ).flat();
    const resolvedPersonnelIds = linkedPersonnel(results);
    if (resolvedPersonnelIds.length === 0) {
      noOfficerLinked += 1;
      log.info(
        `${SOURCE}: ${caseLabel} left out: ${NO_OFFICER_LINKED}: ${whyNoLink(results)}.`,
      );
      continue;
    }

    const filed = filedDate(readCase);
    // A filing date or year of the wrong type is not "no filing date": a case
    // with a title and a linked officer goes on to the check below, which throws.
    const filingFits = savedFilingShape.safeParse(readCase).success;
    const noFiledDay = filingFits && filed === undefined;

    if (title === "" || noFiledDay) {
      const missing = [
        ...(title === "" ? ["no title"] : []),
        ...(noFiledDay ? [noFiledDate(readCase)] : []),
      ].join(" and ");
      const finding: Finding = {
        code: "civil-case-not-buildable",
        type: "warning",
        field: "civil_cases",
        // The values as the acquired JSON file gives them.
        value: {
          name: readCase.name ?? null,
          filing_date: readCase.filing_date ?? null,
          filing_year: readCase.filing_year ?? null,
        } as Finding["value"],
        message: `Civil case ${sourceCaseId}${title === "" ? "" : ` (${title})`} in the Civil Rights Litigation Clearinghouse names an officer listed here, but the case is not listed because the Clearinghouse gives it ${missing}.`,
        evidence: [
          url === ""
            ? { file: path.basename(file), case: sourceCaseId }
            : { url },
        ],
        source_namespace: SOURCE,
        source_record_id: sourceCaseId,
      };
      const ofState = leftOut.get(state) ?? new Map<string, Finding>();
      leftOut.set(state, ofState);
      const earlier = ofState.get(sourceCaseId);
      if (earlier === undefined) {
        ofState.set(sourceCaseId, finding);
      } else if (!isDeepStrictEqual(earlier.value, finding.value)) {
        throw new Error(
          `${SOURCE}: case ${sourceCaseId} in ${file} differs from the same case in another file of the same state.`,
        );
      }
      reported += 1;
      log.info(
        `${SOURCE}: ${caseLabel} left out: names an officer (${resolvedPersonnelIds.join(", ")}) but has ${missing}; reported on the licensing authority of ${state.toUpperCase()}.`,
      );
      continue;
    }

    // The case is written into the transform output (ruling E), so its
    // filing date and year must fit the acquire's shape (owner, 2026-12-22:
    // checked on saved cases only, as the termination date is).
    const filing = savedFilingShape.safeParse(readCase);
    if (!filing.success)
      throw new Error(
        `${SOURCE}: ${file} case ${index + 1}, ID ${JSON.stringify(readCase.id ?? null)}, does not have the expected shape (${zodProblems(filing.error)}), with ${wrongValues(readCase, filing.error)} (invariant broken).`,
      );
    const civilCase: Case = {
      ...readCase,
      filing_date: filing.data.filing_date,
      filing_year: filing.data.filing_year,
    };
    if (filed === undefined)
      throw new Error(
        `${SOURCE}: ${file} case ${sourceCaseId} reached the written cases with no filing day (invariant broken).`,
      );
    // Canonical id is the natural docket key (ADR 0028), shared with CL.
    const { id: caseId, docketNumber } = caseIdentity(civilCase, title);
    // Owner's ruling, 2026-12-20: a termination date that is given but is not
    // a real day stops the transform; checked only for a case that is saved
    // (owner, 2026-12-21).
    const terminated = text(civilCase.terminating_date);
    if (terminated !== "" && !isRealDay(terminated))
      throw new Error(
        `${SOURCE}: ${file} case ${sourceCaseId} has a termination date that is not a real day: ${JSON.stringify(civilCase.terminating_date)}.`,
      );
    const spec = {
      id: caseId,
      title,
      // The court-assigned docket number; the id itself when the case has no
      // docket (a court+title fallback), never an empty string.
      cause_number: docketNumber || caseId,
      court: text(civilCase.court) || null,
      filed_date: filed,
      claims_summary:
        text(civilCase.summary) || text(civilCase.summary_short) || title,
      slug: slugify(`${title}-${caseId}`),
      outcome: text(civilCase.prevailing_party) || null,
      primary_source_url: url || null,
      date_terminated: terminated === "" ? null : terminated.slice(0, 10),
      location_path_id: state,
    };
    const earlier = civilCases[caseId];
    if (earlier !== undefined && !isDeepStrictEqual(earlier.spec, spec)) {
      throw new Error(
        `${SOURCE}: case ${caseId} in ${file} differs from the same case in ${fileOfCase.get(caseId)}.`,
      );
    }
    civilCases[caseId] = { spec };
    fileOfCase.set(caseId, file);
    if (url !== "") {
      links[`${caseId}|clearinghouse`] = {
        spec: {
          civil_case_id: caseId,
          url,
          title: "Civil Rights Litigation Clearinghouse",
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

  log.info(
    `clearinghouse: ${Object.keys(civilCases).length} cases with a resolved officer, ` +
      `${Object.keys(personnel).length} case-personnel links, ${Object.keys(links).length} source links`,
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
            [...leftOut].map(([state, findings]) => [
              state,
              [...findings.values()],
            ]),
          ),
        ),
      },
    ],
    accounting: [
      {
        input: "cases",
        read,
        emitted,
        reported,
        notSelected: {
          [AGENCY_NOT_NAMED]: agencyNotNamed,
          [NO_OFFICER_LINKED]: noOfficerLinked,
          [NO_DISTINCTIVE_WORD]: noDistinctiveWord,
        },
      },
    ],
  };
};

async function collectEnvelopePaths(paths: string[]): Promise<string[]> {
  const files: string[] = [];
  for (const base of paths) {
    for (const entry of await readdir(base)) {
      if (entry.endsWith(".cases.json")) files.push(path.join(base, entry));
    }
  }
  return files;
}
