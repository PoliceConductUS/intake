import { expect, test } from "vitest";
import { waitLabels } from "../../src/shared/labels.js";

test("31 days gets the wait label", () => {
  expect(waitLabels("2020-01-01", "2020-02-01", "x")).toEqual([
    {
      text: "Started 31 days before license granted",
      tone: "warning",
      explanation_id: "x",
    },
  ]);
});

test("30 days gets no label", () => {
  expect(waitLabels("2020-01-01", "2020-01-31", "x")).toEqual([]);
});

test("a license granted before the start gets no label", () => {
  expect(waitLabels("2019-10-07", "2001-05-24", "x")).toEqual([]);
});

test("a missing date gets no label", () => {
  expect(waitLabels(null, "2020-01-01", "x")).toEqual([]);
  expect(waitLabels("2020-01-01", null, "x")).toEqual([]);
});

test("the day count uses digit grouping", () => {
  expect(waitLabels("2015-01-01", "2018-06-01", "x")[0]?.text).toBe(
    "Started 1,247 days before license granted",
  );
});
