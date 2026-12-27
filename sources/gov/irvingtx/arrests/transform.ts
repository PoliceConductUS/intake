import { BeatBoundariesSchema } from "./beats.js";
import { readFile } from "node:fs/promises";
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
import { arrestRecords, bookingValues, officerEntries } from "./records.js";

// The officers of an arrest are linked to the imported roster, so the
// transform must run after the roster is applied. That ordering falls out of
// the FK dependency (agency_personnel → personnel, ADR 0021/0032) — no
// standalone flag. Its input is a local-only, PII-bearing acquire output, so an
// update that has not acquired it simply skips it (it never runs unattended
// without the file).

const AGENCY_NAME = "Irving Police Department";

export const transform: SourceTransform = async ({
  paths,
  data,
  logger,
}): Promise<SourceManifest> => {
  if (data === undefined) {
    throw new Error(
      "gov/irvingtx/arrests: transform data context (resolveAgency/linkArrestOfficers) is required.",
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

  // Each officer entry is linked by its TCOLE ID, and by nothing else; the data
  // context fills the TCOLE ID of an entry that has none (ADR 0051). The
  // source compares no badge and no name.
  const { agencyId } = agency;
  if (data.linkArrestOfficers === undefined)
    throw new Error(
      "gov/irvingtx/arrests: the data context has no linkArrestOfficers.",
    );
  const entries = officerEntries(arrests, values);
  const { links, badgeNumbers } = await data.linkArrestOfficers({
    agencyId,
    bookings: arrests.length,
    entries,
  });
  if (links.length !== entries.length)
    throw new Error(
      `gov/irvingtx/arrests: the data context gave ${links.length} link(s) for ${entries.length} officer entries (invariant broken).`,
    );

  // Agency coverage includes every booking; an officer's arrest profile
  // includes each booking the officer is the arresting officer of.
  const bookingOf = new Map(
    arrests.map((arrest) => [arrest.bookingNo, arrest]),
  );
  const byOfficer = new Map<string, NormalizedArrest[]>();
  const unresolvedNames = new Set<string>();
  const withArrestingOfficer = new Set<string>();
  for (const [index, entry] of entries.entries()) {
    if (entry.role !== "arresting") continue;
    // The profile is on the officer's row that started last, also when the
    // loaded link of the booking is on an earlier row of the officer.
    const officerId = links[index]!.currentAgencyPersonnelId;
    if (officerId === null) {
      if (entry.name !== null) unresolvedNames.add(entry.name);
      continue;
    }
    withArrestingOfficer.add(entry.booking);
    const arrest = bookingOf.get(entry.booking)!;
    const list = byOfficer.get(officerId);
    if (list === undefined) byOfficer.set(officerId, [arrest]);
    else list.push(arrest);
  }
  const arrestsWithNoOfficer = arrests.length - withArrestingOfficer.size;
  // A blank arresting officer name is logged, once for each booking (owner,
  // 2026-12-22), and is not counted as an unresolved name.
  for (const arrest of arrests)
    if ((arrest.officers.arresting?.name ?? null) === null)
      logger?.info(
        `gov/irvingtx/arrests: booking ${arrest.bookingNo} has a blank officer name; it is skipped.`,
      );

  const rows = arrestRecords({
    arrests,
    values,
    agencyId,
    agencyName: AGENCY_NAME,
    entries,
    links,
    badgeNumbers,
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

  logger?.info(
    `gov/irvingtx/arrests: ${byOfficer.size} officer profiles from ${arrests.length} arrests; ${unresolvedNames.size} unresolved names.`,
  );

  return {
    artifacts: [
      { kind: "Agencies", records: rows.agencies },
      { kind: "AgencyPersonnel", records: rows.agencyPersonnel },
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
