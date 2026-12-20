import { describe, expect, it } from "vitest";
import { latestJobs } from "../../../src/shared/names/job-on-date.js";

const job = (startDate: string | null) => ({ startDate });

describe("latestJobs", () => {
  it.each([
    ["2012-03-01", ["2010-07-01"]],
    ["2010-07-01", ["2010-07-01"]],
    ["2005-01-01", ["2001-09-17"]],
    ["1999-01-01", [null]],
    [null, ["2015-02-02"]],
  ])("on %s gives %j", (recordDate, expected) => {
    const jobs = [
      job(null),
      job("2001-09-17"),
      job("2015-02-02"),
      job("2010-07-01"),
    ];
    expect(
      latestJobs(jobs, recordDate).map(({ startDate }) => startDate),
    ).toEqual(expected);
  });
  it("gives none when every job started later", () => {
    expect(latestJobs([job("2022-10-14")], "2021-05-06")).toEqual([]);
  });
  it("gives both jobs that started on the same day", () => {
    expect(
      latestJobs([job("2001-09-17"), job("2001-09-17")], "2005-01-01"),
    ).toHaveLength(2);
  });
});
