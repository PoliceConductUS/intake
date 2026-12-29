import { z } from "zod";
const IncomeSchema = z
  .object({
    estimate: z.number().nullable(),
    marginOfError: z.number().nullable(),
    annotation: z.string().nullable(),
    marginOfErrorAnnotation: z.string().nullable(),
    topcoded: z.boolean(),
  })
  .strict();
const EnrichmentSchema = z
  .object({
    beat: z.string().nullable(),
    beatStatus: z.string(),
    incomeTract: z.string().nullable(),
    income: IncomeSchema.nullable(),
    incomeStatus: z.string(),
    // The arrest location's point, method and quality as the audit records
    // them; null unless exactly one audit row has the booking's arrest location.
    arrestGeocode: z
      .object({
        latitude: z.number().nullable(),
        longitude: z.number().nullable(),
        method: z.string().nullable(),
        quality: z.string().nullable(),
      })
      .strict()
      .nullable(),
    // The Census geocoder's point of a matched home address.
    homePoint: z
      .object({ latitude: z.number(), longitude: z.number() })
      .strict()
      .nullable(),
  })
  .strict();
export type BookingEnrichment = z.infer<typeof EnrichmentSchema>;
// One `Arrest Data` row of a booking: its incident number, home address and
// arrest location, read with `clean`, and the beat and income found from that
// row's own location and address.
const IncidentSchema = z
  .object({
    incidentNumber: z.string(),
    bookingAddress: z.string(),
    arrestLocation: z.string(),
    enrichment: EnrichmentSchema,
  })
  .strict();
const ChargeSchema = z
  .object({ code: z.string(), offense: z.string(), level: z.string() })
  .strict();
const OffenseSchema = z
  .object({
    code: z.string(),
    description: z.string(),
    sourceOffenses: z.string(),
  })
  .strict();
// The `Arrest Data` columns other than `Booking_No`, under their source names.
export const SOURCE_FIELDS = [
  "Report_No",
  "Arrest_Date",
  "Arrest_Time",
  "Arr_Officer_Badge",
  "Arrest_Officer_Name",
  "Booking_Name",
  "Booking_Address",
  "incident number",
  "booking date",
  "booking time",
  "arrest location",
  "District",
  "assisting officers",
  "transporting officers",
  "booking officer",
] as const;
export type SourceField = (typeof SOURCE_FIELDS)[number];
const sourceRowShape = {
  Booking_No: z.string().min(1),
  ...(Object.fromEntries(
    SOURCE_FIELDS.map((field) => [field, z.string()]),
  ) as Record<SourceField, z.ZodString>),
};
/** The role of an officer on a booking: its column, as a word. */
export const OFFICER_ROLES = [
  "arresting",
  "assisting",
  "transporting",
  "booking",
] as const;
export type OfficerRole = (typeof OFFICER_ROLES)[number];
// One officer of a booking: the badge and the name as the source wrote them,
// and the TCOLE `PUBLIC_GUID` a person gave the officer in the placed TCOLE ID
// file. The badge is empty and the name null when the source gives none; a
// booking officer has a badge only.
const OfficerSchema = z
  .object({
    badge: z.string(),
    name: z.string().min(1).nullable(),
    tcolePublicGuid: z.string().regex(/^\d+$/).nullable(),
  })
  .strict();
export type BookingOfficer = z.infer<typeof OfficerSchema>;
const NormalizedArrestSchema = z
  .object({
    bookingNo: z.string().min(1),
    sourceRowCount: z.number().int().positive(),
    // Every distinct value of each field on the booking's rows, in source
    // order, read with `clean` (so a blank cell and `NULL` are both "").
    fieldValues: z
      .object(
        Object.fromEntries(
          SOURCE_FIELDS.map((field) => [field, z.array(z.string()).min(1)]),
        ) as Record<SourceField, z.ZodArray<z.ZodString>>,
      )
      .strict(),
    // The officer of each role, from the booking's first row; null for a role
    // the source gives no officer for.
    officers: z
      .object(
        Object.fromEntries(
          OFFICER_ROLES.map((role) => [role, OfficerSchema.nullable()]),
        ) as Record<OfficerRole, z.ZodNullable<typeof OfficerSchema>>,
      )
      .strict(),
    year: z.string(),
    month: z.string(),
    isoWeek: z.string(),
    dayOfWeek: z.string(),
    hour: z.string(),
    sourceDistrict: z.string(),
    // The booking as a whole, for the arrest profiles: a booking whose rows
    // name several arrest locations or home addresses has a conflict status.
    enrichment: EnrichmentSchema,
    // Every `Arrest Data` row of the booking, in source order.
    incidents: z.array(IncidentSchema).min(1),
    charges: z.array(ChargeSchema),
    offenses: z.array(OffenseSchema),
  })
  .strict();
export type NormalizedArrest = z.infer<typeof NormalizedArrestSchema>;
export const parseNormalizedArrest = (value: unknown): NormalizedArrest =>
  NormalizedArrestSchema.parse(value);
const UNKNOWN = "unknown";
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function clean(value: string | undefined): string {
  const trimmed = (value ?? "").trim();
  return trimmed === "NULL" ? "" : trimmed;
}

export function bookingNumber(
  row: Record<string, string>,
  sheet: string,
  index: number,
): string {
  const bookingNo = clean(row.Booking_No);
  if (bookingNo === "")
    throw new Error(
      `gov/irvingtx/arrests: ${sheet} row ${index + 2} has no Booking_No`,
    );
  return bookingNo;
}

// A cell of `assisting officers` or `transporting officers` holds one officer,
// written "NAME #BADGE": the badge is the text after the last `#`, the name the
// text before it. A blank cell is no officer; a cell with no `#` stops the
// acquire.
function namedOfficer(
  cell: string | undefined,
  column: "assisting officers" | "transporting officers",
  index: number,
): BookingOfficer | null {
  const value = clean(cell);
  if (value === "") return null;
  const hash = value.lastIndexOf("#");
  if (hash === -1)
    throw new Error(
      `gov/irvingtx/arrests: Arrest Data row ${index + 2} has a "${column}" cell with no "#": ${JSON.stringify(value)}`,
    );
  const name = value.slice(0, hash).trim();
  return {
    badge: value.slice(hash + 1).trim(),
    name: name === "" ? null : name,
    tcolePublicGuid: null,
  };
}

// The four officers a row names. The arresting officer has a badge column and
// a name column; the booking officer a badge only.
function officersOf(
  row: ArrestRow,
  index: number,
): Record<OfficerRole, BookingOfficer | null> {
  const badge = clean(row.Arr_Officer_Badge);
  const name = clean(row.Arrest_Officer_Name);
  const booking = clean(row["booking officer"]);
  return {
    arresting:
      badge === "" && name === ""
        ? null
        : { badge, name: name === "" ? null : name, tcolePublicGuid: null },
    assisting: namedOfficer(
      row["assisting officers"],
      "assisting officers",
      index,
    ),
    transporting: namedOfficer(
      row["transporting officers"],
      "transporting officers",
      index,
    ),
    booking:
      booking === ""
        ? null
        : { badge: booking, name: null, tcolePublicGuid: null },
  };
}

// The date cell arrives ISO-ish ("2020-01-01T00:00:00.000Z" or "2020-01-01 …").
function parseDate(
  raw: string,
): { year: number; month: number; day: number } | undefined {
  const match = clean(raw).match(/(\d{4})-(\d{2})-(\d{2})/);
  if (match === null) return undefined;
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

function isoWeek(year: number, month: number, day: number): string {
  const date = new Date(Date.UTC(year, month - 1, day));
  const dayNumber = date.getUTCDay() === 0 ? 7 : date.getUTCDay();
  date.setUTCDate(date.getUTCDate() + 4 - dayNumber);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(
    ((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7,
  );
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

function hourOf(raw: string): string {
  const match = clean(raw).match(/^(\d{1,2}):/);
  return match === null ? UNKNOWN : String(Number(match[1])).padStart(2, "0");
}

export type ArrestRow = Record<string, string>;
export function normalizeWorkbook(
  arrestRows: ArrestRow[],
  chargeRows: ArrestRow[],
  offenseRows: ArrestRow[],
  enrichment: Record<string, BookingEnrichment>,
  // The enrichment of each `Arrest Data` row alone, in the order of `arrestRows`.
  rowEnrichment: readonly BookingEnrichment[],
): { arrests: NormalizedArrest[]; audit: Record<string, number> } {
  const byBooking = new Map<string, NormalizedArrest>();
  for (const [index, row] of arrestRows.entries()) {
    const bookingNo = bookingNumber(row, "Arrest Data", index);
    const bookingEnrichment = enrichment[bookingNo];
    if (bookingEnrichment === undefined)
      throw new Error("Missing booking enrichment");
    const sourceRow = z.object(sourceRowShape).parse(row);
    const incidentEnrichment = rowEnrichment[index];
    if (incidentEnrichment === undefined)
      throw new Error("Missing row enrichment");
    const incident = {
      incidentNumber: clean(sourceRow["incident number"]),
      bookingAddress: clean(sourceRow.Booking_Address),
      arrestLocation: clean(sourceRow["arrest location"]),
      enrichment: incidentEnrichment,
    };
    const date = parseDate(row.Arrest_Date);
    const dimensions = {
      year: date === undefined ? UNKNOWN : String(date.year),
      month:
        date === undefined
          ? UNKNOWN
          : `${date.year}-${String(date.month).padStart(2, "0")}`,
      isoWeek:
        date === undefined ? UNKNOWN : isoWeek(date.year, date.month, date.day),
      dayOfWeek:
        date === undefined
          ? UNKNOWN
          : WEEKDAYS[
              new Date(
                Date.UTC(date.year, date.month - 1, date.day),
              ).getUTCDay()
            ]!,
      hour: hourOf(row.Arrest_Time ?? ""),
      sourceDistrict: clean(row.District) || UNKNOWN,
    };
    // Read on every row, so a cell with no "#" stops the acquire on its row.
    const officers = officersOf(row, index);
    const previous = byBooking.get(bookingNo);
    if (previous !== undefined) {
      for (const key of Object.keys(dimensions) as (keyof typeof dimensions)[])
        if (previous[key] !== dimensions[key])
          throw new Error(`conflicting booking dimension ${key}`);
      previous.sourceRowCount++;
      previous.incidents.push(incident);
      for (const field of SOURCE_FIELDS) {
        const value = clean(sourceRow[field]);
        if (!previous.fieldValues[field].includes(value))
          previous.fieldValues[field].push(value);
      }
    } else {
      byBooking.set(bookingNo, {
        bookingNo,
        sourceRowCount: 1,
        fieldValues: Object.fromEntries(
          SOURCE_FIELDS.map((field) => [field, [clean(sourceRow[field])]]),
        ) as Record<SourceField, string[]>,
        officers,
        ...dimensions,
        enrichment: bookingEnrichment,
        incidents: [incident],
        charges: [],
        offenses: [],
      });
    }
  }
  let orphanChargeRows = 0,
    orphanOffenseRows = 0;
  for (const [index, row] of chargeRows.entries()) {
    z.object({
      Booking_No: z.string().min(1),
      Charge: z.string(),
      Charge_Literal: z.string(),
      Level: z.string(),
    }).parse(row);
    const arrest = byBooking.get(bookingNumber(row, "Charges", index));
    if (arrest === undefined) {
      orphanChargeRows++;
      continue;
    }
    arrest.charges.push({
      code: row.Charge ?? "",
      offense: row.Charge_Literal ?? "",
      level: row.Level ?? "",
    });
  }
  for (const [index, row] of offenseRows.entries()) {
    z.object({
      Booking_No: z.string().min(1),
      Offense: z.string(),
      Description: z.string(),
      Offenses: z.string(),
    }).parse(row);
    const arrest = byBooking.get(bookingNumber(row, "Offenses", index));
    if (arrest === undefined) {
      orphanOffenseRows++;
      continue;
    }
    arrest.offenses.push({
      code: row.Offense ?? "",
      description: row.Description ?? "",
      sourceOffenses: row.Offenses ?? "",
    });
  }
  return {
    arrests: [...byBooking.values()].map(parseNormalizedArrest),
    audit: {
      sourceArrestRows: arrestRows.length,
      sourceChargeRows: chargeRows.length,
      sourceOffenseRows: offenseRows.length,
      orphanChargeRows,
      orphanOffenseRows,
    },
  };
}
type Counts = Record<string, number>;
const increment = (counts: Counts, key: string): void => {
  counts[key] = (counts[key] ?? 0) + 1;
};
const distinct = <T>(rows: T[]): T[] => [
  ...new Map(rows.map((row) => [JSON.stringify(row), row])).values(),
];
function distributions(
  arrests: readonly NormalizedArrest[],
): Record<string, Counts> {
  const result: Record<string, Counts> = {};
  for (const dimension of ["offense", "level"] as const) {
    const rows: Counts = {},
      records: Counts = {},
      bookings: Counts = {};
    for (const arrest of arrests) {
      for (const charge of arrest.charges) increment(rows, charge[dimension]);
      for (const charge of distinct(arrest.charges))
        increment(records, charge[dimension]);
      for (const category of new Set(
        arrest.charges.map((charge) => charge[dimension]),
      ))
        increment(bookings, category);
    }
    result[`charge_rows_by_${dimension}`] = rows;
    result[`distinct_charge_records_by_${dimension}`] = records;
    result[`arrests_by_${dimension}`] = bookings;
  }
  return result;
}
export function buildProfile(arrests: readonly NormalizedArrest[]) {
  if (
    new Set(arrests.map((arrest) => arrest.bookingNo)).size !== arrests.length
  )
    throw new Error("Duplicate normalized booking");
  const months = arrests
    .map((arrest) => arrest.month)
    .filter((month) => month !== UNKNOWN)
    .sort();
  const coverage = {
    totalArrests: arrests.length,
    sourceArrestRows: arrests.reduce(
      (sum, arrest) => sum + arrest.sourceRowCount,
      0,
    ),
    chargeRows: arrests.reduce((sum, arrest) => sum + arrest.charges.length, 0),
    distinctChargeRecords: arrests.reduce(
      (sum, arrest) => sum + distinct(arrest.charges).length,
      0,
    ),
    arrestsWithLinkedCharges: arrests.filter(
      (arrest) => arrest.charges.length > 0,
    ).length,
    arrestsWithoutLinkedCharges: arrests.filter(
      (arrest) => arrest.charges.length === 0,
    ).length,
    offenseRows: arrests.reduce(
      (sum, arrest) => sum + arrest.offenses.length,
      0,
    ),
    distinctOffenseRecords: arrests.reduce(
      (sum, arrest) => sum + distinct(arrest.offenses).length,
      0,
    ),
    arrestsWithLinkedOffenses: arrests.filter(
      (arrest) => arrest.offenses.length > 0,
    ).length,
    firstMonth: months[0] ?? UNKNOWN,
    lastMonth: months.at(-1) ?? UNKNOWN,
  };
  const dimensions: Record<string, (arrest: NormalizedArrest) => string> = {
    by_year: (a) => a.year,
    by_month: (a) => a.month,
    by_iso_week: (a) => a.isoWeek,
    by_day_of_week: (a) => a.dayOfWeek,
    by_hour: (a) => a.hour,
    by_source_district: (a) => a.sourceDistrict,
    by_arrest_beat: (a) => a.enrichment.beat ?? UNKNOWN,
    by_residential_tract: (a) => a.enrichment.incomeTract ?? UNKNOWN,
    by_beat_status: (a) => a.enrichment.beatStatus,
    by_income_status: (a) => a.enrichment.incomeStatus,
  };
  const counts: Record<string, Counts> = distributions(arrests);
  for (const [key, of] of Object.entries(dimensions)) {
    const buckets: Counts = {};
    for (const arrest of arrests) increment(buckets, of(arrest));
    counts[key] = buckets;
  }
  const incomes: Record<string, BookingEnrichment["income"]> = {};
  const groups = new Map<string, NormalizedArrest[]>();
  for (const arrest of arrests) {
    const e = arrest.enrichment;
    if (e.incomeTract !== null && e.income !== null) {
      if (
        incomes[e.incomeTract] !== undefined &&
        JSON.stringify(incomes[e.incomeTract]) !== JSON.stringify(e.income)
      )
        throw new Error("Conflicting tract income");
      incomes[e.incomeTract] = e.income;
    }
    const key = JSON.stringify([
      arrest.month,
      e.beat,
      e.incomeTract,
      e.incomeStatus,
      e.beatStatus,
    ]);
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [arrest]);
    else list.push(arrest);
  }
  const cells = [...groups.values()].map((group) => {
    const first = group[0]!;
    return {
      month: first.month,
      beat: first.enrichment.beat,
      incomeTract: first.enrichment.incomeTract,
      incomeStatus: first.enrichment.incomeStatus,
      beatStatus: first.enrichment.beatStatus,
      arrests: group.length,
      chargeRows: group.reduce((sum, a) => sum + a.charges.length, 0),
      distinctChargeRecords: group.reduce(
        (sum, a) => sum + distinct(a.charges).length,
        0,
      ),
      ...distributions(group),
    };
  });
  const breakdowns: Record<string, unknown> = {
    ...counts,
    residential_income_by_tract: incomes,
    cells,
  };
  return { coverage, breakdowns };
}
