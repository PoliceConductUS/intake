import { parse } from "csv-parse/sync";
import { TCOLE_ID_FILE } from "../../../../src/cli/transform/arrest-officers.js";
import {
  OFFICER_ROLES,
  type NormalizedArrest,
  type OfficerRole,
} from "./arrest.js";

const COLUMNS = ["booking_no", "role", "badge", "name", "tcole_public_guid"];

/**
 * Puts each `tcole_public_guid` of a placed TCOLE ID file on the officer of
 * its booking and role, and returns how many it put. It reads no roster and
 * matches nothing. It throws, naming the row, for a row whose booking and role
 * the workbook does not have, for two rows with one booking and role, for a
 * `badge` or `name` that is not the workbook's, and for a `tcole_public_guid`
 * that is not a number. A row with no `tcole_public_guid` changes nothing, so
 * a file that the transform wrote is accepted as it is.
 */
export function applyTcoleIdFile(
  arrests: readonly NormalizedArrest[],
  csv: string,
): number {
  const rows = parse(csv, {
    columns: true,
    skip_empty_lines: true,
    bom: true,
  }) as Record<string, string | undefined>[];
  const stop = (row: number, problem: string): never => {
    throw new Error(
      `gov/irvingtx/arrests: ${TCOLE_ID_FILE} row ${row}: ${problem}`,
    );
  };
  const byBooking = new Map(
    arrests.map((arrest) => [arrest.bookingNo, arrest]),
  );
  const seen = new Map<string, number>();
  let filled = 0;
  for (const [index, values] of rows.entries()) {
    // The header is row 1.
    const row = index + 2;
    for (const column of COLUMNS)
      if (values[column] === undefined) stop(row, `it has no ${column}.`);
    const booking = values.booking_no!;
    const role = values.role!;
    const officer = (OFFICER_ROLES as readonly string[]).includes(role)
      ? byBooking.get(booking)?.officers[role as OfficerRole]
      : undefined;
    if (officer === undefined || officer === null)
      return stop(
        row,
        `the workbook has no ${JSON.stringify(role)} officer for booking ${JSON.stringify(booking)}.`,
      );
    const key = JSON.stringify([booking, role]);
    const first = seen.get(key);
    if (first !== undefined)
      stop(
        row,
        `booking ${JSON.stringify(booking)} and role ${JSON.stringify(role)} are on row ${first} too.`,
      );
    seen.set(key, row);
    if (values.badge !== officer.badge)
      stop(
        row,
        `the badge ${JSON.stringify(values.badge)} is not the workbook's ${JSON.stringify(officer.badge)}.`,
      );
    if (values.name !== (officer.name ?? ""))
      stop(
        row,
        `the name ${JSON.stringify(values.name)} is not the workbook's ${JSON.stringify(officer.name ?? "")}.`,
      );
    const guid = values.tcole_public_guid!;
    if (guid === "") continue;
    if (!/^\d+$/.test(guid))
      stop(
        row,
        `the tcole_public_guid ${JSON.stringify(guid)} is not a number.`,
      );
    officer.tcolePublicGuid = guid;
    filled += 1;
  }
  return filled;
}
