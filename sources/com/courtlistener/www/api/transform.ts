import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { zodProblems } from "../../../../../src/shared/zod-problems.js";
import type {
  EmittedRecords,
  PersonnelQuery,
  TransformDeps,
  SourceTransform,
} from "../../../../../src/cli/transform/source-transform.js";
import type { Finding } from "../../../../../src/shared/data-annotations.js";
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
const envelopeShape = z.object({
  agency: z
    .object({
      id: z.string().nullish(),
      name: z.string().nullish(),
      state: z.string().nullish(),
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
  const originOfCase = new Map<string, string>();
  const states = new Set<string>();
  const notBuildable = new Map<string, Map<string, Finding>>();
  let emitted = 0;
  let reported = 0;
  let noOfficerLinked = 0;
  // A case in several agencies' files is one record: its parties are matched
  // once, at every agency whose file has it (design decision 24).
  const cases = new Map<
    string,
    {
      file: string;
      url: string;
      docket: Docket;
      agencies: { agencyId: string; agencyName: string; state: string }[];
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
      const agency = { agencyId, agencyName, state };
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
    const agencyIds = [
      ...new Set(found.agencies.map(({ agencyId }) => agencyId)),
    ];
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
      firstQuery,
      queryCount: queries.length - firstQuery,
    };
  });

  const matched = await data.resolvePersonnel(queries);
  checkAnswerCount(matched, queries.length, SOURCE);
  for (const {
    file,
    agencies,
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
      noOfficerLinked += 1;
      log.info(
        `${SOURCE}: docket ${docketId} (${url}) left out: ${NO_OFFICER_LINKED}: ${whyNoLink(results)}.`,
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
      // naming the first agency whose file has the case.
      const ofState = notBuildable.get(state) ?? new Map<string, Finding>();
      notBuildable.set(state, ofState);
      if (!ofState.has(docketId))
        ofState.set(docketId, {
          code: "docket-not-buildable",
          type: "warning",
          field: "civil_cases",
          value: {
            case_name: docket.case_name ?? null,
            date_filed: docket.date_filed ?? null,
          },
          message: `A court case naming an officer of ${agencies[0]!.agencyName} is not shown on this site because CourtListener, a free website of court records, lists it without ${missing}. You can see the case here: ${url}`,
          evidence: [{ url }],
          source_namespace: SOURCE,
          source_record_id: docketId,
        });
      reported += 1;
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
    const spec = {
      id: caseId,
      title,
      cause_number: docketNumber,
      court: courtToken,
      filed_date: filed.slice(0, 10),
      claims_summary: text(docket.cause) || title,
      slug: slugify(`${title}-${caseId}`),
      outcome: null,
      primary_source_url: url,
      date_terminated: terminated === "" ? null : terminated.slice(0, 10),
      location_path_id: state.toLowerCase(),
    };
    const origin = `docket ${docketId} in ${file}`;
    const earlier = civilCases[caseId];
    // Two dockets of one case (one court and docket number) may differ only
    // in end date, cause and title: the docket with the latest end date, a
    // blank one counting as still open, supplies all three, and the slug and
    // claims summary made from them (owner, 2026-12-22). With the same end
    // date, only a blank cause against a filled-in one may differ, and the
    // filled-in cause is kept (owner, 2026-12-22). Any other difference stops
    // the transform. Each docket's own page is not compared, and the
    // first docket's page and link are kept (owner, 2026-12-22).
    if (earlier !== undefined) {
      const earlierSpec = earlier.spec as typeof spec;
      const {
        primary_source_url: _url,
        title: _title,
        claims_summary: _claims,
        slug: _slug,
        date_terminated: end,
        ...rest
      } = spec;
      const {
        primary_source_url: earlierUrl,
        title: _earlierTitle,
        claims_summary: _earlierClaims,
        slug: _earlierSlug,
        date_terminated: earlierEnd,
        ...earlierRest
      } = earlierSpec;
      const { primary_source_url: _u, ...same } = spec;
      const { primary_source_url: _eu, ...earlierSame } = earlierSpec;
      if (!isDeepStrictEqual(earlierSame, same)) {
        // Same end date: a blank cause (claims_summary is then the title)
        // gives way to a filled-in one; any other difference stops (owner,
        // 2026-12-22).
        const blankCauseOnly =
          end === earlierEnd &&
          spec.title === earlierSpec.title &&
          (spec.claims_summary === spec.title ||
            earlierSpec.claims_summary === earlierSpec.title);
        if (
          !isDeepStrictEqual(earlierRest, rest) ||
          (end === earlierEnd && !blankCauseOnly)
        )
          throw new Error(
            `${SOURCE}: case ${caseId} from ${origin} is different from the same case from ${originOfCase.get(caseId)}.`,
          );
        if (
          blankCauseOnly
            ? earlierSpec.claims_summary === earlierSpec.title
            : laterEnd(end, earlierEnd)
        )
          civilCases[caseId] = {
            spec: { ...spec, primary_source_url: earlierUrl },
          };
      }
    } else {
      civilCases[caseId] = { spec };
      originOfCase.set(caseId, origin);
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

  log.info(
    `${SOURCE}: ${Object.keys(civilCases).length} cases written, ` +
      `${Object.keys(personnel).length} case-personnel links, ${Object.keys(links).length} source links; ` +
      `dockets left out: ${noOfficerLinked} with ${NO_OFFICER_LINKED}, ${reported} that cannot build a case.`,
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
            [...notBuildable].map(([state, findings]) => [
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
        reported,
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

/** Whether end date `a` is later than `b`; a blank end date is still open. */
function laterEnd(a: string | null, b: string | null): boolean {
  if (a === null) return true;
  if (b === null) return false;
  return a > b;
}

/** A docket without its parties, for comparing two copies. */
function withoutParties(docket: Docket): Docket {
  const { parties: _parties, ...rest } = docket;
  return rest;
}
