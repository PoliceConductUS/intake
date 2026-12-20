import { describe, expect, it } from "vitest";
import {
  jobOnDate,
  readRecordDate,
} from "../../../src/shared/names/job-on-date.js";

describe("readRecordDate", () => {
  it.each([
    ["2023-12-04", "2023-12-04"],
    ["2023-12-04T08:00:00Z", "2023-12-04"],
    ["2023-12", "2023-12-31"],
    ["2024-02", "2024-02-29"],
    ["2022", "2022-12-31"],
  ])("reads %s as %s", (value, date) => {
    expect(readRecordDate(value)).toEqual({ date, skipped: false });
  });
  it.each(["2023-13", "2023-02-30", "2023-00", "12/04/2023", "2023-12-04 x"])(
    "skips %s",
    (value) => {
      expect(readRecordDate(value)).toEqual({ date: null, skipped: true });
    },
  );
  it.each([null, "", " "])("has no date for %j", (value) => {
    expect(readRecordDate(value)).toEqual({ date: null, skipped: false });
  });
});

const job = (
  id: string,
  startDate: string | null,
  title = "Peace Officer",
) => ({
  id,
  startDate,
  title,
});

describe("jobOnDate", () => {
  const jobs = [
    job("none", null),
    job("2001", "2001-09-17"),
    job("2015", "2015-02-02"),
    job("2010", "2010-07-01"),
  ];
  it.each([
    ["2012-03-01", "2010"],
    ["2010-07-01", "2010"],
    ["2005-01-01", "2001"],
    ["1999-01-01", "none"],
    [null, "2015"],
  ])("on %s is the job %s", (date, id) => {
    expect(jobOnDate(jobs, date)?.id).toBe(id);
  });
  it("is none when every job started later", () => {
    expect(jobOnDate([job("a", "2022-10-14")], "2021-05-06")).toBeUndefined();
  });
  it.each([
    ["Peace Officer before Jailer", ["Jailer", "Peace Officer"], "1"],
    ["Sheriff before Jailer", ["Jailer", "Sheriff"], "1"],
    ["the first ID of two Jailer jobs", ["Jailer", "Jailer"], "0"],
    [
      "the first ID of two Peace Officer jobs",
      ["Peace Officer", "Peace Officer"],
      "0",
    ],
  ])("on one start day is %s", (_name, titles, id) => {
    for (const startDate of ["1994-10-04", null]) {
      const same = titles.map((title, index) =>
        job(String(index), startDate, title),
      );
      expect(jobOnDate(same, "2000-01-01")?.id).toBe(id);
      expect(jobOnDate(same.reverse(), "2000-01-01")?.id).toBe(id);
    }
  });
  it("leaves out a later job before it compares titles", () => {
    const left = [
      job("a", null, "Jailer"),
      job("b", null),
      job("c", "2020-01-01"),
    ];
    expect(jobOnDate(left, "2010-01-01")?.id).toBe("b");
  });
});
