import { BeatBoundariesSchema } from "./beats.js";
import {
  checkAnswerCount,
  linkedPersonnel,
  resultsOf,
} from "../../../lib/officer-results.js";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { InputAccounting } from "../../../../src/cli/transform/accounting.js";
import type {
  EmittedRecords,
  SourceManifest,
  SourceTransform,
} from "../../../../src/cli/transform/source-transform.js";
import {
  buildProfile,
  parseNormalizedArrest,
  type NormalizedArrest,
} from "./arrest.js";
import { arrestRecords, bookingValues } from "./records.js";

// The per-officer summary resolves names against the imported roster, so it must
// run after AgencyPersonnel is applied. That ordering falls out of the FK
// dependency (ArrestProfile → agency_personnel, ADR 0021/0032) — no standalone flag.
// Its input is a local-only, PII-bearing acquire output, so an update that has not
// acquired it simply skips it (it never runs unattended without the file).

const AGENCY_NAME = "Irving Police Department";

export const transform: SourceTransform = async ({
  paths,
  state,
  data,
  logger,
}): Promise<SourceManifest> => {
  if (data === undefined) {
    throw new Error(
      "gov/irvingtx/arrests: transform data context (resolveAgency/resolvePersonnel) is required.",
    );
  }
  const file = paths.find((candidate) =>
    candidate.endsWith("arrests-normalized.jsonl"),
  );
  if (file === undefined) {
    throw new Error(
      "gov/irvingtx/arrests: no acquired arrests-normalized.jsonl (run acquire first).",
    );
  }
  const bookings: InputAccounting = {
    input: "arrests-normalized.jsonl",
    read: 0,
    emitted: 0,
    reported: 0,
    notSelected: {},
  };
  const arrests: NormalizedArrest[] = [];
  for (const line of (await readFile(file, "utf8")).split("\n")) {
    if (line.trim() === "") continue;
    bookings.read += 1;
    arrests.push(parseNormalizedArrest(JSON.parse(line)));
  }

  const provenanceFile = paths.find((candidate) =>
    candidate.endsWith("analytics-provenance.json"),
  );
  if (provenanceFile === undefined)
    throw new Error("Missing analytics-provenance.json (run acquire first).");
  const evidence = z
    .object({
      beatBoundaries: BeatBoundariesSchema,
      provenance: z.record(z.string(), z.unknown()),
      audit: z.record(z.string(), z.unknown()),
    })
    .strict()
    .parse(JSON.parse(await readFile(provenanceFile, "utf8")));
  // Stop before any officer is looked up when a booking does not fit one
  // arrest record.
  const values = bookingValues(arrests);
  // Validate uniqueness even if a duplicate booking has no resolvable officer.
  const agencyProfile = buildProfile(arrests);
  bookings.emitted = agencyProfile.coverage.totalArrests;
  const beatCodes = new Set(evidence.beatBoundaries.map((beat) => beat.code));
  for (const arrest of arrests) {
    for (const { beat } of [
      arrest.enrichment,
      ...arrest.incidents.map((incident) => incident.enrichment),
    ])
      if (beat !== null && !beatCodes.has(beat))
        throw new Error(`Missing patrol boundary for beat ${beat}`);
  }
  if (data.resolveAgency === undefined)
    throw new Error(
      "gov/irvingtx/arrests: the data context has no resolveAgency.",
    );
  const agency = await data.resolveAgency({ agencyName: AGENCY_NAME });
  if (agency === null) {
    throw new Error(
      `gov/irvingtx/arrests: ${AGENCY_NAME} does not resolve to an agency — import the roster first.`,
    );
  }

  // The officers each distinct text names. An officer has one arrest profile for
  // all arrests, on the agency_personnel row that started last, so no arrest date is given.
  const { agencyId } = agency;
  const names = [
    ...new Set(arrests.flatMap((arrest) => arrest.officerNames)),
  ].filter((name) => name.trim() !== "");
  const matched = await data.resolvePersonnel(
    names.map((text) => ({
      record: agencyId,
      agencyIds: [agencyId],
      text,
      recordDate: null,
    })),
  );
  checkAnswerCount(matched, names.length, "gov/irvingtx/arrests");
  const officersByName = new Map(
    names.map((name, index) => [
      name,
      linkedPersonnel(resultsOf(matched, index, "gov/irvingtx/arrests")),
    ]),
  );

  // Agency coverage includes every booking; officer coverage includes each booking
  // once for each resolved assignment.
  const byOfficer = new Map<string, NormalizedArrest[]>();
  const unresolvedNames = new Set<string>();
  let arrestsWithNoOfficer = 0;
  for (const arrest of arrests) {
    let linked = false;
    const assignments = new Set<string>();
    // A blank name is skipped and logged, once for each booking (owner,
    // 2026-12-22), and not counted (the design's choice).
    const blanks = arrest.officerNames.filter((name) => name.trim() === "");
    if (blanks.length > 0)
      logger?.info(
        blanks.length === 1
          ? `gov/irvingtx/arrests: booking ${arrest.bookingNo} has a blank officer name; it is skipped.`
          : `gov/irvingtx/arrests: booking ${arrest.bookingNo} has ${blanks.length} blank officer names; they are skipped.`,
      );
    for (const name of arrest.officerNames) {
      if (name.trim() === "") continue;
      const officerIds = officersByName.get(name) ?? [];
      if (officerIds.length === 0) unresolvedNames.add(name);
      for (const officerId of officerIds) {
        linked = true;
        if (assignments.has(officerId)) continue;
        assignments.add(officerId);
        const list = byOfficer.get(officerId);
        if (list === undefined) byOfficer.set(officerId, [arrest]);
        else list.push(arrest);
      }
    }
    if (!linked) arrestsWithNoOfficer += 1;
  }

  const rows = arrestRecords({
    arrests,
    values,
    agencyId,
    agencyName: AGENCY_NAME,
    officersByName,
    beatBoundaries: evidence.beatBoundaries,
    incomeVintage: () =>
      z
        .object({ income: z.object({ vintage: z.string().trim().min(1) }) })
        .parse(evidence.provenance).income.vintage,
  });

  const records: EmittedRecords = {};
  for (const [officerId, officerArrests] of byOfficer) {
    const profile = buildProfile(officerArrests);
    records[officerId] = {
      spec: structuredClone({
        agency_personnel_id: officerId,
        coverage: {
          source: "gov/irvingtx/arrests",
          agency: AGENCY_NAME,
          ...profile.coverage,
          provenance: evidence.provenance,
        },
        breakdowns: profile.breakdowns,
      }),
    };
  }

  await writeFile(
    path.join(state, "arrest-report.json"),
    JSON.stringify(
      {
        totalArrests: arrests.length,
        officersProfiled: byOfficer.size,
        unresolvedNameCount: unresolvedNames.size,
        arrestsWithNoResolvedOfficer: arrestsWithNoOfficer,
      },
      null,
      2,
    ),
    "utf8",
  );
  logger?.info(
    `gov/irvingtx/arrests: ${byOfficer.size} officer profiles from ${arrests.length} arrests; ${unresolvedNames.size} unresolved names.`,
  );

  return {
    artifacts: [
      { kind: "Agencies", records: rows.agencies },
      { kind: "PoliceBeats", records: rows.policeBeats },
      { kind: "Arrests", records: rows.arrests },
      { kind: "ArrestAgencyPersonnel", records: rows.arrestAgencyPersonnel },
      { kind: "ArrestCharges", records: rows.arrestCharges },
      { kind: "ArrestIncidents", records: rows.arrestIncidents },
      { kind: "ArrestOffenses", records: rows.arrestOffenses },
      {
        kind: "CensusTractHouseholdIncomes",
        records: rows.censusTractHouseholdIncomes,
      },
      { kind: "ArrestProfiles", records },
      {
        kind: "AgencyArrestProfiles",
        records: {
          [agency.agencyId]: {
            spec: {
              agency_id: agency.agencyId,
              coverage: {
                source: "gov/irvingtx/arrests",
                agency: AGENCY_NAME,
                ...agencyProfile.coverage,
                provenance: evidence.provenance,
                audit: evidence.audit,
                dataQualityFindings: [
                  {
                    code: "bookings_without_matching_charge_records",
                    count: agencyProfile.coverage.arrestsWithoutLinkedCharges,
                    totalBookings: agencyProfile.coverage.totalArrests,
                    reason: "unknown",
                  },
                ],
                officersProfiled: byOfficer.size,
                unresolvedNameCount: unresolvedNames.size,
                arrestsWithNoResolvedOfficer: arrestsWithNoOfficer,
              },
              breakdowns: {
                ...agencyProfile.breakdowns,
                arrest_beat_boundaries: evidence.beatBoundaries,
              },
            },
          },
        },
      },
    ],
    accounting: [
      bookings,
      {
        input: "analytics-provenance.json",
        read: 1,
        emitted: 1,
        reported: 0,
        notSelected: {},
      },
    ],
  };
};
