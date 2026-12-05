import { expect, test } from "vitest";
import { AgencyArrestProfiles } from "../../../src/shared/io/index.js";

test("agency aggregate uses strict canonical IO and retains free-form summary JSON", () => {
  const kind = AgencyArrestProfiles;
  const input = {
    metadata: { namespace: "test", name: "profiles" },
    spec: {
      records: {
        profile: {
          metadata: { name: "profile" },
          spec: {
            id: "profile",
            agency_id: "agency",
            coverage: { bookings: 2 },
            breakdowns: { months: { "2026-01": 2 } },
          },
        },
      },
    },
  };
  expect(kind.new(input).spec.records.profile.spec.coverage).toEqual({
    bookings: 2,
  });
  expect(
    kind.schema.safeParse({
      ...input,
      apiVersion: "policeconduct.org/intake/v1alpha1",
      kind: "AgencyArrestProfiles",
      spec: { ...input.spec, unknown: true },
    }).success,
  ).toBe(false);
  expect(
    kind.schema.safeParse({
      ...input,
      apiVersion: "old",
      kind: "AgencyArrestProfiles",
    }).success,
  ).toBe(false);
  expect(
    kind.schema.safeParse({
      ...input,
      apiVersion: "policeconduct.org/intake/v1alpha1",
      kind: "Wrong",
    }).success,
  ).toBe(false);
});
