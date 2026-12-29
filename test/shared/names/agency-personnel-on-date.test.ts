import { describe, expect, it } from "vitest";
import {
  inRange,
  isRealDay,
  agencyPersonnelOnDate,
  readRecordDate,
  serviceStart,
  type RecordDay,
} from "../../../src/shared/names/agency-personnel-on-date.js";

describe("isRealDay", () => {
  it.each([
    ["2023-12-04", true],
    ["2023-12-04T08:00:00Z", true],
    ["2023", false],
    ["2023-12", false],
    ["2023-02-30", false],
    ["2023-13-01", false],
    ["2023-12-04garbage", false],
    ["", false],
  ])("%s is %s", (value, real) => {
    expect(isRealDay(value)).toBe(real);
  });
});

describe("readRecordDate", () => {
  it.each([
    ["2023-12-04", "2023-12-04", "2023-12-04"],
    ["2023-12-04T08:00:00Z", "2023-12-04", "2023-12-04"],
    ["2023-12-04 08:00", "2023-12-04", "2023-12-04"],
    ["2023-12-04T08:00:00.123+02:00", "2023-12-04", "2023-12-04"],
    ["2023-12-04T08:00-0500", "2023-12-04", "2023-12-04"],
    ["2023-12", "2023-12-31", "2023-12-01"],
    ["2024-02", "2024-02-29", "2024-02-01"],
    ["2022", "2022-12-31", "2022-01-01"],
  ])("reads %s as %s, starting %s", (value, date, first) => {
    expect(readRecordDate(value)).toEqual({ date, first, skipped: false });
  });
  it.each([
    "2023-13",
    "2023-02-30",
    "2023-00",
    "12/04/2023",
    "2023-12-04 x",
    "2023-12-04T08:00junk",
    "2023-12-04T08:00:00Z and more",
    // A short offset is not a time zone here or in the submissions check
    // (TIME_ZONE).
    "2023-12-04T08:00+05",
  ])("skips %s", (value) => {
    expect(readRecordDate(value)).toEqual({
      date: null,
      first: null,
      skipped: true,
    });
  });
  it.each([null, "", " "])("has no date for %j", (value) => {
    expect(readRecordDate(value)).toEqual({
      date: null,
      first: null,
      skipped: false,
    });
  });
});

const agencyPersonnelRow = (
  id: string,
  startDate: string | null,
  title = "Peace Officer",
  endDate: string | null = null,
) => ({ id, startDate, title, endDate });

const event = (value: string): RecordDay => {
  const { date, first } = readRecordDate(value);
  return { kind: "event", first: first!, last: date! };
};
const filed = (value: string): RecordDay => ({
  ...event(value),
  kind: "filed",
});
const noPeriod = (): number => {
  throw new Error("no filing period");
};
const twoYears = () => 2;

describe("inRange", () => {
  it.each([
    ["2022-03-01", "2020-03-01", true],
    ["2022-03-01", "2020-02-29", false],
    ["2023-06-01", "2022-01-15", true],
    ["2023-06-01", "2021-03-01", false],
    ["2024-02-29", "2022-02-28", true],
    ["2024-02-29", "2022-02-27", false],
  ])(
    "a Texas case filed on %s and an agency_personnel row that ended on %s: %s",
    (date, end, expected) => {
      expect(
        inRange(
          agencyPersonnelRow("a", "2000-01-01", "Peace Officer", end),
          filed(date),
          twoYears,
        ),
      ).toBe(expected);
    },
  );
  it("compares an end with the first day of a filing year", () => {
    const ended = agencyPersonnelRow(
      "a",
      "2000-01-01",
      "Peace Officer",
      "2020-01-01",
    );
    expect(inRange(ended, filed("2022"), twoYears)).toBe(true);
    expect(inRange(ended, filed("2022-02"), twoYears)).toBe(false);
  });
  // Spec scenario "Date with only a month".
  it("matches an officer who started in the month of a record dated by its month", () => {
    expect(
      inRange(
        agencyPersonnelRow("a", "2023-12-31"),
        event("2023-12"),
        noPeriod,
      ),
    ).toBe(true);
  });
  it("does not match an officer who started after the month of a record dated by its month", () => {
    expect(
      inRange(
        agencyPersonnelRow("a", "2024-01-01"),
        event("2023-12"),
        noPeriod,
      ),
    ).toBe(false);
  });
  it("compares a start with the last day of a filing year", () => {
    expect(
      inRange(agencyPersonnelRow("a", "2022-05-01"), filed("2022"), noPeriod),
    ).toBe(true);
  });
  it("gives no upper limit to an agency_personnel row with no end, and asks for no period", () => {
    expect(
      inRange(
        agencyPersonnelRow("a", "1990-01-01"),
        filed("2022-03-01"),
        noPeriod,
      ),
    ).toBe(true);
  });
  it("counts only the start for an event", () => {
    const ended = agencyPersonnelRow(
      "a",
      "2000-01-01",
      "Peace Officer",
      "2001-01-01",
    );
    expect(inRange(ended, event("2022-03-01"), noPeriod)).toBe(true);
  });
  it("lets every agency_personnel row match with no date", () => {
    const ended = agencyPersonnelRow(
      "a",
      "2030-01-01",
      "Peace Officer",
      "2031-01-01",
    );
    expect(inRange(ended, null, noPeriod)).toBe(true);
  });
  it("stops when a filed date reaches an agency_personnel row with an end and no period is found", () => {
    const ended = agencyPersonnelRow(
      "a",
      "2000-01-01",
      "Peace Officer",
      "2001-01-01",
    );
    expect(() => inRange(ended, filed("2022-03-01"), noPeriod)).toThrow(
      "no filing period",
    );
  });
});

describe("agencyPersonnelOnDate", () => {
  const agencyPersonnel = [
    agencyPersonnelRow("none", null),
    agencyPersonnelRow("2001", "2001-09-17"),
    agencyPersonnelRow("2015", "2015-02-02"),
    agencyPersonnelRow("2010", "2010-07-01"),
  ];
  it.each([
    ["2012-03-01", "2010"],
    ["2010-07-01", "2010"],
    ["2005-01-01", "2001"],
    ["1999-01-01", "none"],
    [null, "2015"],
  ])("on %s is the agency_personnel row %s", (date, id) => {
    expect(
      agencyPersonnelOnDate(
        agencyPersonnel,
        date === null ? null : event(date),
        noPeriod,
      )?.id,
    ).toBe(id);
  });
  it("is none when every agency_personnel row started later", () => {
    expect(
      agencyPersonnelOnDate(
        [agencyPersonnelRow("a", "2022-10-14")],
        event("2021-05-06"),
        noPeriod,
      ),
    ).toBeUndefined();
  });
  it("links an agency_personnel row in range, not a later one that ended long before", () => {
    const both = [
      agencyPersonnelRow("A", "2000-01-01"),
      agencyPersonnelRow("B", "2010-01-01", "Peace Officer", "2012-01-01"),
    ];
    expect(agencyPersonnelOnDate(both, filed("2020"), twoYears)?.id).toBe("A");
  });
  it.each([
    ["Peace Officer before Jailer", ["Jailer", "Peace Officer"], "1"],
    ["Sheriff before Jailer", ["Jailer", "Sheriff"], "1"],
    [
      "the first ID of two Jailer agency_personnel rows",
      ["Jailer", "Jailer"],
      "0",
    ],
    [
      "the first ID of two Peace Officer agency_personnel rows",
      ["Peace Officer", "Peace Officer"],
      "0",
    ],
  ])("on one start day is %s", (_name, titles, id) => {
    for (const startDate of ["1994-10-04", null]) {
      const same = titles.map((title, index) =>
        agencyPersonnelRow(String(index), startDate, title),
      );
      expect(
        agencyPersonnelOnDate(same, event("2000-01-01"), noPeriod)?.id,
      ).toBe(id);
      expect(
        agencyPersonnelOnDate(same.reverse(), event("2000-01-01"), noPeriod)
          ?.id,
      ).toBe(id);
    }
  });
  it("leaves out a later agency_personnel row before it compares titles", () => {
    const left = [
      agencyPersonnelRow("a", null, "Jailer"),
      agencyPersonnelRow("b", null),
      agencyPersonnelRow("c", "2020-01-01"),
    ];
    expect(agencyPersonnelOnDate(left, event("2010-01-01"), noPeriod)?.id).toBe(
      "b",
    );
  });
});

describe("serviceStart", () => {
  it("is the first hiring of a person hired again", () => {
    expect(
      serviceStart(
        [
          agencyPersonnelRow("a", "2018-01-01"),
          agencyPersonnelRow("b", "2000-01-01"),
        ],
        filed("2020"),
      ),
    ).toBe("2000-01-01");
  });
  it("counts an agency_personnel row out of range, but not one that started later", () => {
    expect(
      serviceStart(
        [
          agencyPersonnelRow("a", "2010-01-01", "Peace Officer", "2011-01-01"),
          agencyPersonnelRow("b", "2025-01-01"),
        ],
        filed("2020"),
      ),
    ).toBe("2010-01-01");
  });
  it("counts every agency_personnel row with no date, and is undefined with no start date", () => {
    expect(serviceStart([agencyPersonnelRow("a", "2025-01-01")], null)).toBe(
      "2025-01-01",
    );
    expect(
      serviceStart([agencyPersonnelRow("a", null)], filed("2020")),
    ).toBeUndefined();
  });
});
