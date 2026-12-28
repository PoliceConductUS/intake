import type { z } from "zod";
import type {
  ArrestOfficerEntry,
  ArrestOfficerLink,
  ArrestOfficerLinks,
  EmittedRecords,
} from "../../../../src/cli/transform/source-transform.js";
import type { Finding } from "../../../../src/shared/data-annotations.js";
import {
  OFFICER_ROLES,
  SOURCE_FIELDS,
  type NormalizedArrest,
  type OfficerRole,
  type SourceField,
} from "./arrest.js";
import type { BeatBoundariesSchema } from "./beats.js";

// Arrest records as rows (import-arrest-records, design D1 to D3).

const SOURCE = "gov/irvingtx/arrests";

/** The name of the record that carries the findings about the agency. */
export const AGENCY_RECORD = "irving-police-department";

// The fields an incident record holds, one for each row of a booking.
const INCIDENT_FIELDS: ReadonlySet<SourceField> = new Set<SourceField>([
  "incident number",
  "Booking_Address",
  "arrest location",
]);

/** The fields an arrest record stores once. */
type SingleField = Exclude<
  SourceField,
  "incident number" | "Booking_Address" | "arrest location"
>;
export type BookingValues = Record<SingleField, string | null>;

/**
 * The one value of each field an arrest record stores once, for each booking;
 * null for a blank. Throws when the rows of a booking disagree on such a field,
 * naming each booking and field.
 */
export function bookingValues(
  arrests: readonly NormalizedArrest[],
): Map<string, BookingValues> {
  const disagreements: string[] = [];
  const result = new Map<string, BookingValues>();
  for (const arrest of arrests) {
    const values = {} as BookingValues;
    for (const field of SOURCE_FIELDS) {
      if (INCIDENT_FIELDS.has(field)) continue;
      const distinct = arrest.fieldValues[field];
      if (distinct.length > 1)
        disagreements.push(`booking ${arrest.bookingNo} on ${field}`);
      values[field as SingleField] = distinct[0] === "" ? null : distinct[0]!;
    }
    result.set(arrest.bookingNo, values);
  }
  if (disagreements.length > 0)
    throw new Error(
      `${SOURCE}: an arrest record stores one value for each of these fields, but the rows of a booking disagree: ${disagreements.join("; ")}. No value is picked, so nothing is produced.`,
    );
  return result;
}

// A date cell arrives as an ISO date, with or without a time after it.
function dateOf(
  bookingNo: string,
  field: SingleField,
  value: string | null,
): string | null {
  if (value === null) return null;
  const match = /^(\d{4}-\d{2}-\d{2})(?:$|[T ])/.exec(value);
  if (match === null)
    throw new Error(
      `${SOURCE}: booking ${bookingNo} has a ${field} that is not a date: ${JSON.stringify(value)}.`,
    );
  return match[1]!;
}

// A time cell arrives as a time of day on the workbook's zero date
// ("1899-12-30T13:45:00.000Z"), or as plain "13:45" or "13:45:00".
function timeOf(
  bookingNo: string,
  field: SingleField,
  value: string | null,
): string | null {
  if (value === null) return null;
  const match =
    /^(?:\d{4}-\d{2}-\d{2}T)?(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?Z?$/.exec(
      value,
    );
  if (match === null)
    throw new Error(
      `${SOURCE}: booking ${bookingNo} has a ${field} that is not a time: ${JSON.stringify(value)}.`,
    );
  return `${match[1]!.padStart(2, "0")}:${match[2]}:${match[3] ?? "00"}`;
}

/**
 * Every officer entry of the file, in booking order and, in a booking, in the
 * order of `OFFICER_ROLES`: one for each role of each booking that the source
 * gives an officer for, with the booking's arrest date. Throws for a booking
 * with no arrest date.
 */
export function officerEntries(
  arrests: readonly NormalizedArrest[],
  values: ReadonlyMap<string, BookingValues>,
): ArrestOfficerEntry[] {
  const entries: ArrestOfficerEntry[] = [];
  for (const arrest of arrests) {
    const { bookingNo } = arrest;
    const date = dateOf(
      bookingNo,
      "Arrest_Date",
      values.get(bookingNo)?.Arrest_Date ?? null,
    );
    if (date === null)
      throw new Error(
        `${SOURCE}: booking ${bookingNo} has no Arrest_Date; an arrest record needs one.`,
      );
    for (const role of OFFICER_ROLES) {
      const officer = arrest.officers[role];
      if (officer === null) continue;
      entries.push({
        booking: bookingNo,
        role,
        badge: officer.badge,
        name: officer.name,
        date,
        cells: arrest.sourceRowCount,
        tcolePublicGuid: officer.tcolePublicGuid,
      });
    }
  }
  return entries;
}

// The finding of each role for bookings that give an officer who has no TCOLE
// ID: its code, and the role as its message words it (design decision 8 of
// `link-arrests-by-badge`).
const NOT_MATCHED: Record<OfficerRole, { code: string; officer: string }> = {
  arresting: {
    code: "arrest_officer_not_matched",
    officer: "an arresting officer",
  },
  assisting: {
    code: "arrest_assisting_officer_not_matched",
    officer: "an assisting officer",
  },
  transporting: {
    code: "arrest_transporting_officer_not_matched",
    officer: "a transporting officer",
  },
  booking: {
    code: "arrest_booking_officer_not_matched",
    officer: "a booking officer",
  },
};

function agencyFinding(code: string, count: number, message: string): Finding {
  return {
    code,
    type: "warning",
    field: "arrests",
    value: count,
    message,
    source_namespace: SOURCE,
    source_record_id: AGENCY_RECORD,
  };
}

export function arrestRecords(input: {
  arrests: readonly NormalizedArrest[];
  values: ReadonlyMap<string, BookingValues>;
  agencyId: string;
  agencyName: string;
  /** Every officer entry of the file (`officerEntries`). */
  entries: readonly ArrestOfficerEntry[];
  /** The link of each entry, in order, as the data context gave it. */
  links: readonly ArrestOfficerLink[];
  /** The badge number to set on each officer's row that has none. */
  badgeNumbers: ArrestOfficerLinks["badgeNumbers"];
  beatBoundaries: z.infer<typeof BeatBoundariesSchema>;
  /** The vintage of the tract income; read only when a tract has income. */
  incomeVintage: () => string;
}): {
  agencies: EmittedRecords;
  agencyPersonnel: EmittedRecords;
  policeBeats: EmittedRecords;
  arrests: EmittedRecords;
  arrestAgencyPersonnel: EmittedRecords;
  arrestCharges: EmittedRecords;
  arrestIncidents: EmittedRecords;
  arrestOffenses: EmittedRecords;
  censusTractHouseholdIncomes: EmittedRecords;
} {
  const { agencyId } = input;
  const policeBeats: EmittedRecords = {};
  for (const beat of input.beatBoundaries)
    policeBeats[beat.code] = {
      spec: {
        agency_id: agencyId,
        code: beat.code,
        name: beat.name,
        geometry: beat.geometry,
      },
    };

  // A partial update of the officer's own row, named by the source's own ID of
  // it, that sets the badge number and nothing else (design decision 2).
  const agencyPersonnel: EmittedRecords = {};
  for (const { agencyPersonnelId, badgeNumber } of input.badgeNumbers)
    agencyPersonnel[agencyPersonnelId] = {
      metadata: { action: "PATCH" },
      spec: { badge_number: badgeNumber },
    };

  const officersOf = new Map<
    string,
    { entry: ArrestOfficerEntry; link: ArrestOfficerLink }[]
  >();
  for (const [index, entry] of input.entries.entries()) {
    const link = input.links[index];
    if (link === undefined)
      throw new Error(
        `${SOURCE}: the ${entry.role} officer of booking ${entry.booking} has no link (invariant broken).`,
      );
    const officers = officersOf.get(entry.booking);
    if (officers === undefined)
      officersOf.set(entry.booking, [{ entry, link }]);
    else officers.push({ entry, link });
  }

  const arrests: EmittedRecords = {};
  const arrestAgencyPersonnel: EmittedRecords = {};
  const arrestCharges: EmittedRecords = {};
  const arrestIncidents: EmittedRecords = {};
  const arrestOffenses: EmittedRecords = {};
  const censusTractHouseholdIncomes: EmittedRecords = {};
  let withoutBeat = 0;
  let withoutNeighborhoodIncome = 0;
  let withoutDistrict = 0;
  let officerNotIdentified = 0;
  const officerNotMatched: Record<OfficerRole, number> = {
    arresting: 0,
    assisting: 0,
    transporting: 0,
    booking: 0,
  };
  let withoutChargeRecords = 0;
  for (const arrest of input.arrests) {
    const { bookingNo } = arrest;
    const values = input.values.get(bookingNo);
    if (values === undefined)
      throw new Error(
        `${SOURCE}: booking ${bookingNo} has no field values (invariant broken).`,
      );
    const arrestDate = dateOf(bookingNo, "Arrest_Date", values.Arrest_Date);
    if (arrestDate === null)
      throw new Error(
        `${SOURCE}: booking ${bookingNo} has no Arrest_Date; an arrest record needs one.`,
      );
    // No beat is recorded for an arrest when none of its incidents has one.
    if (arrest.incidents.every((incident) => incident.enrichment.beat === null))
      withoutBeat += 1;
    // No neighborhood income is recorded for an arrest when none of its
    // incidents has a tract with an income estimate.
    if (
      arrest.incidents.every(
        (incident) => (incident.enrichment.income?.estimate ?? null) === null,
      )
    )
      withoutNeighborhoodIncome += 1;
    // No district is recorded for an arrest when the source gives it none.
    if (values.District === null) withoutDistrict += 1;
    arrests[bookingNo] = {
      spec: {
        agency_id: agencyId,
        booking_number: bookingNo,
        arrestee_name: values.Booking_Name,
        arrest_date: arrestDate,
        arrest_time: timeOf(bookingNo, "Arrest_Time", values.Arrest_Time),
        source_district: values.District,
        source_row_count: arrest.sourceRowCount,
        report_no: values.Report_No,
        arr_officer_badge: values.Arr_Officer_Badge,
        arrest_officer_name: values.Arrest_Officer_Name,
        booking_date: dateOf(bookingNo, "booking date", values["booking date"]),
        booking_time: timeOf(bookingNo, "booking time", values["booking time"]),
        assisting_officers: values["assisting officers"],
        transporting_officers: values["transporting officers"],
        booking_officer: values["booking officer"],
      },
    };

    // One incident for each `Arrest Data` row of the booking, in source order,
    // with what is placed from that row's own home address and arrest location.
    for (const [index, incident] of arrest.incidents.entries()) {
      const { enrichment } = incident;
      arrestIncidents[`${bookingNo}:incident:${index + 1}`] = {
        spec: {
          arrest_id: bookingNo,
          source_ordinal: index + 1,
          incident_number: incident.incidentNumber || null,
          arrestee_home_address: incident.bookingAddress || null,
          arrestee_home_latitude: enrichment.homePoint?.latitude ?? null,
          arrestee_home_longitude: enrichment.homePoint?.longitude ?? null,
          residential_tract_geoid: enrichment.incomeTract,
          arrest_location: incident.arrestLocation || null,
          arrest_latitude: enrichment.arrestGeocode?.latitude ?? null,
          arrest_longitude: enrichment.arrestGeocode?.longitude ?? null,
          arrest_geocode_method: enrichment.arrestGeocode?.method ?? null,
          arrest_geocode_quality: enrichment.arrestGeocode?.quality ?? null,
          police_beat_id: enrichment.beat,
          beat_status: enrichment.beatStatus,
          income_status: enrichment.incomeStatus,
        },
      };
      // `parseAcsIncome` has already thrown on two incomes for one tract.
      if (enrichment.incomeTract !== null && enrichment.income !== null)
        censusTractHouseholdIncomes[enrichment.incomeTract] ??= {
          spec: {
            tract_geoid: enrichment.incomeTract,
            estimate: enrichment.income.estimate,
            margin_of_error: enrichment.income.marginOfError,
            estimate_annotation: enrichment.income.annotation,
            margin_of_error_annotation:
              enrichment.income.marginOfErrorAnnotation,
            topcoded: enrichment.income.topcoded,
            vintage: input.incomeVintage(),
          },
        };
    }

    // One link for each role whose officer has a TCOLE ID, named by the
    // booking, the officer and the role. An officer with none is counted in
    // the finding of the role.
    if (arrest.officers.arresting === null) officerNotIdentified += 1;
    for (const { entry, link } of officersOf.get(bookingNo) ?? []) {
      if (link.tcolePublicGuid === null || link.agencyPersonnelId === null) {
        officerNotMatched[entry.role] += 1;
        continue;
      }
      arrestAgencyPersonnel[
        `${bookingNo}|${link.agencyPersonnelId}|${entry.role}`
      ] = {
        spec: {
          arrest_id: bookingNo,
          agency_personnel_id: link.agencyPersonnelId,
          role: entry.role,
          source_officer_name: entry.name,
        },
      };
    }

    if (arrest.charges.length === 0) withoutChargeRecords += 1;
    for (const [index, charge] of arrest.charges.entries())
      arrestCharges[`${bookingNo}:charge:${index + 1}`] = {
        spec: {
          arrest_id: bookingNo,
          charge_code: charge.code,
          charge_literal: charge.offense,
          charge_level: charge.level,
          source_ordinal: index + 1,
        },
      };
    for (const [index, offense] of arrest.offenses.entries())
      arrestOffenses[`${bookingNo}:offense:${index + 1}`] = {
        spec: {
          arrest_id: bookingNo,
          offense_code: offense.code,
          description: offense.description,
          source_offenses: offense.sourceOffenses,
          source_ordinal: index + 1,
        },
      };
  }

  // One finding for each code, on the agency, with its count (design D3). The
  // source does not emit the agency, so the record is a partial update that
  // names it by selector and changes no field, as `stateAuthorityRecords`
  // does for a licensing authority. The list is emitted empty too (ADR 0040).
  const defects: Finding[] = [];
  if (withoutBeat > 0)
    defects.push(
      agencyFinding(
        "arrest_without_beat",
        withoutBeat,
        `No police beat is recorded for ${withoutBeat} of this agency's arrests.`,
      ),
    );
  if (withoutNeighborhoodIncome > 0)
    defects.push(
      agencyFinding(
        "arrest_without_neighborhood_income",
        withoutNeighborhoodIncome,
        `No neighborhood income is recorded for ${withoutNeighborhoodIncome} of this agency's arrests.`,
      ),
    );
  if (withoutDistrict > 0)
    defects.push(
      agencyFinding(
        "arrest_without_district",
        withoutDistrict,
        `No district is recorded for ${withoutDistrict} of this agency's arrests.`,
      ),
    );
  if (officerNotIdentified > 0)
    defects.push(
      agencyFinding(
        "arrest_officer_not_identified",
        officerNotIdentified,
        `The records for ${officerNotIdentified} of this agency's arrests do not name the arresting officer.`,
      ),
    );
  for (const role of OFFICER_ROLES) {
    const count = officerNotMatched[role];
    if (count > 0)
      defects.push(
        agencyFinding(
          NOT_MATCHED[role].code,
          count,
          `The records for ${count} of this agency's arrests name ${NOT_MATCHED[role].officer} who is not matched to an officer on this agency's roster.`,
        ),
      );
  }
  if (withoutChargeRecords > 0)
    defects.push(
      agencyFinding(
        "arrest_without_charge_records",
        withoutChargeRecords,
        `No charge record is linked to ${withoutChargeRecords} of this agency's arrests.`,
      ),
    );
  return {
    agencies: {
      [AGENCY_RECORD]: {
        metadata: {
          action: "PATCH",
          selector: { name: input.agencyName },
          defects,
        },
        spec: {},
      },
    },
    agencyPersonnel,
    policeBeats,
    arrests,
    arrestAgencyPersonnel,
    arrestCharges,
    arrestIncidents,
    arrestOffenses,
    censusTractHouseholdIncomes,
  };
}
