import { describe, expect, it } from "vitest";
import {
  buildEmploymentEpisodes,
  sourceDate,
} from "../../../../../../sources/net/bpl-orsnapshot/www/public-inquiry-cj/employment.js";
import type {
  EmploymentEvent,
  Affiliation,
} from "../../../../../../sources/net/bpl-orsnapshot/www/public-inquiry-cj/parse.js";
const event = (
  date: string,
  action: string,
  rank = "Officer",
): EmploymentEvent => ({
  date,
  action,
  rank,
  agencyName: "City PD",
  classification: "",
  assignment: "",
});
const affiliation: Affiliation = {
  officerId: "42",
  name: "Smith, Pat",
  agencyId: "7",
  agencyName: "City PD",
  rank: "Officer",
  status: "Active",
  recordId: "r",
  recordNumber: "1",
  detailUrl: "https://example.com",
};
describe("Oregon AgencyPersonnel", () => {
  it.each(["LOA", "Mil-LOA", "LveNonCert"])(
    "ends active AgencyPersonnel on %s",
    (action) => {
      const result = buildEmploymentEpisodes(
        [event("2/1/2020", action), event("1/1/2020", "Hired")],
        [affiliation],
      );
      expect(result).toEqual({
        assignments: [
          {
            agencyId: "7",
            startDate: "2020-01-01",
            endDate: "2020-02-01",
            title: "Officer",
            active: true,
          },
        ],
        issues: [],
        rows: ["assigned", "assigned"],
      });
    },
  );
  it.each(["Return LOA", "Retrn MLOA"])(
    "uses %s to establish AgencyPersonnel at the receiving agency",
    (action) => {
      const result = buildEmploymentEpisodes(
        [
          event("1/30/2026", "Retired", "Lieutenant"),
          event("5/18/2020", action, "Lieutenant"),
          event("10/29/2019", "LOA", "Lieutenant"),
          event("8/22/2017", action, "Lieutenant"),
          {
            ...event("8/21/2017", "DOC-Transf", "Lieutenant"),
            agencyName: "Coffee Creek",
          },
          {
            ...event("1/17/2017", "LOA", "Lieutenant"),
            agencyName: "Coffee Creek",
          },
          {
            ...event("1/1/2010", "Hired", "Lieutenant"),
            agencyName: "Coffee Creek",
          },
        ],
        [
          { ...affiliation, status: "Inactive" },
          {
            ...affiliation,
            agencyName: "Coffee Creek",
            agencyId: "8",
            status: "Inactive",
          },
        ],
      );
      expect(result).toEqual({
        assignments: [
          {
            agencyId: "8",
            startDate: "2010-01-01",
            endDate: "2017-08-21",
            title: "Lieutenant",
            active: false,
          },
          {
            agencyId: "7",
            startDate: "2017-08-22",
            endDate: "2019-10-29",
            title: "Lieutenant",
            active: false,
          },
          {
            agencyId: "7",
            startDate: "2020-05-18",
            endDate: "2026-01-30",
            title: "Lieutenant",
            active: false,
          },
        ],
        issues: [],
        rows: [
          "assigned",
          "assigned",
          "assigned",
          "assigned",
          "assigned",
          "assigned",
          "assigned",
        ],
      });
    },
  );

  it.each([
    "Resigned",
    "Retired",
    "Discharged",
    "Prob Dschg",
    "Layoff",
    "Inactive",
    "InactiveAG",
    "Deceased",
    "Terminated",
    "Rtrd Disab",
    "DOC-Transf",
  ])("ends employment on %s after a leave with no return", (action) => {
    expect(
      buildEmploymentEpisodes(
        [
          event("3/1/2020", action),
          event("2/1/2020", "LOA"),
          event("1/1/2020", "Hired"),
        ],
        [{ ...affiliation, status: "Inactive" }],
      ),
    ).toEqual({
      assignments: [
        {
          agencyId: "7",
          startDate: "2020-01-01",
          endDate: "2020-03-01",
          title: "Officer",
          active: false,
        },
      ],
      issues: [],
      rows: ["assigned", "assigned", "assigned"],
    });
  });
  it("keeps two AgencyPersonnel records when a return from leave precedes the separation", () => {
    expect(
      buildEmploymentEpisodes(
        [
          event("4/1/2020", "Resigned"),
          event("3/1/2020", "Return LOA"),
          event("2/1/2020", "LOA"),
          event("1/1/2020", "Hired"),
        ],
        [{ ...affiliation, status: "Inactive" }],
      ),
    ).toEqual({
      assignments: [
        {
          agencyId: "7",
          startDate: "2020-01-01",
          endDate: "2020-02-01",
          title: "Officer",
          active: false,
        },
        {
          agencyId: "7",
          startDate: "2020-03-01",
          endDate: "2020-04-01",
          title: "Officer",
          active: false,
        },
      ],
      issues: [],
      rows: ["assigned", "assigned", "assigned", "assigned"],
    });
  });
  it("counts a second separation and does not move the end date", () => {
    expect(
      buildEmploymentEpisodes(
        [
          event("3/1/2020", "Resigned"),
          event("2/1/2020", "Resigned"),
          event("1/1/2020", "Hired"),
        ],
        [{ ...affiliation, status: "Inactive" }],
      ),
    ).toEqual({
      assignments: [
        {
          agencyId: "7",
          startDate: "2020-01-01",
          endDate: "2020-02-01",
          title: "Officer",
          active: false,
        },
      ],
      issues: [],
      rows: ["ended", "assigned", "assigned"],
    });
  });
  it("uses the first separation after a leave and counts the later one and a second leave", () => {
    expect(
      buildEmploymentEpisodes(
        [
          event("6/1/2020", "LOA"),
          event("5/1/2020", "Deceased"),
          event("4/1/2020", "Retired", "Sergeant"),
          event("3/1/2020", "Mil-LOA"),
          event("2/1/2020", "LOA"),
          event("1/1/2020", "Hired"),
        ],
        [{ ...affiliation, status: "Inactive" }],
      ),
    ).toEqual({
      assignments: [
        {
          agencyId: "7",
          startDate: "2020-01-01",
          endDate: "2020-04-01",
          title: "Sergeant",
          active: false,
        },
      ],
      issues: [],
      rows: [
        "leave-while-inactive",
        "ended",
        "assigned",
        "leave-while-inactive",
        "assigned",
        "assigned",
      ],
    });
  });
  it("preserves overlapping employment under one source label", () => {
    const result = buildEmploymentEpisodes(
      [
        event("10/31/2018", "Resigned", "Dpty Shrf"),
        event("6/30/2017", "Resigned", "Police Off"),
        event("6/19/2017", "Hired", "Dpty Shrf"),
        event("1/12/2015", "Hired", "Police Off"),
      ],
      [{ ...affiliation, status: "Inactive" }],
    );
    expect(result).toEqual({
      assignments: [
        {
          agencyId: "7",
          startDate: "2015-01-12",
          endDate: "2017-06-30",
          title: "Police Off",
          active: false,
        },
        {
          agencyId: "7",
          startDate: "2017-06-19",
          endDate: "2018-10-31",
          title: "Dpty Shrf",
          active: false,
        },
      ],
      issues: [],
      rows: ["assigned", "assigned", "assigned", "assigned"],
    });
  });
  it("does not choose between indistinguishable concurrent hires", () => {
    const result = buildEmploymentEpisodes(
      [
        event("3/1/2020", "Resigned"),
        event("2/1/2020", "Hired"),
        event("1/1/2020", "Hired"),
      ],
      [affiliation],
    );
    expect(result.assignments).toEqual([]);
    expect(result.issues.join(" ")).toContain(
      "matches 2 open AgencyPersonnel records",
    );
    expect(result.issues.join(" ")).not.toContain("without hire");
  });
  it("preserves overlapping employment at separately identified agencies", () => {
    const otherAgency = {
      ...affiliation,
      agencyId: "8",
      agencyName: "County SO",
    };
    const result = buildEmploymentEpisodes(
      [
        { ...event("2/1/2020", "Hired"), agencyName: otherAgency.agencyName },
        event("1/1/2020", "Hired"),
      ],
      [affiliation, otherAgency],
    );
    expect(result.issues).toEqual([]);
    expect(result.assignments).toEqual([
      {
        agencyId: "7",
        startDate: "2020-01-01",
        endDate: null,
        title: "Officer",
        active: true,
      },
      {
        agencyId: "8",
        startDate: "2020-02-01",
        endDate: null,
        title: "Officer",
        active: true,
      },
    ]);
  });
  it("omits internal instructor applications without resolving an agency", () => {
    const result = buildEmploymentEpisodes(
      [{ ...event("1/1/2020", "InstrApp", ""), agencyName: "DPSST Use Only" }],
      [],
    );
    expect(result).toEqual({
      assignments: [],
      issues: [],
      rows: ["certification-action"],
    });
  });
  it("starts restored employment without altering a prior separation", () => {
    const result = buildEmploymentEpisodes(
      [
        event("3/1/2020", "Reinstated", "Sergeant"),
        event("2/1/2020", "Discharged"),
        event("1/1/2020", "Hired"),
      ],
      [affiliation],
    );
    expect(result.issues).toEqual([]);
    expect(result.assignments).toEqual([
      {
        agencyId: "7",
        startDate: "2020-01-01",
        endDate: "2020-02-01",
        title: "Officer",
        active: true,
      },
      {
        agencyId: "7",
        startDate: "2020-03-01",
        endDate: null,
        title: "Sergeant",
        active: true,
      },
    ]);
  });
  it("starts new AgencyPersonnel on reinstatement after leave", () => {
    const result = buildEmploymentEpisodes(
      [
        event("3/1/2020", "Reinstated", "Sergeant"),
        event("2/1/2020", "LOA"),
        event("1/1/2020", "Hired"),
      ],
      [affiliation],
    );
    expect(result.issues).toEqual([]);
    expect(result.assignments).toEqual([
      {
        agencyId: "7",
        startDate: "2020-01-01",
        endDate: "2020-02-01",
        title: "Officer",
        active: true,
      },
      {
        agencyId: "7",
        startDate: "2020-03-01",
        endDate: null,
        title: "Sergeant",
        active: true,
      },
    ]);
  });
  it("uses reinstatement as the first known start without inventing earlier service", () => {
    const result = buildEmploymentEpisodes(
      [event("3/1/2020", "Reinstated")],
      [affiliation],
    );
    expect(result.issues).toEqual([]);
    expect(result.assignments).toEqual([
      {
        agencyId: "7",
        startDate: "2020-03-01",
        endDate: null,
        title: "Officer",
        active: true,
      },
    ]);
  });
  it.each([
    ["CertDenied", "1/1/2020"],
    ["CertDenied", "2/1/2020"],
    ["Cert Riens", "1/1/2020"],
    ["Cert Riens", "2/1/2020"],
    ["CertRevoke", "1/1/2020"],
    ["CertRevoke", "2/1/2020"],
    ["CertSuspnd", "1/1/2020"],
    ["CertSuspnd", "2/1/2020"],
    ["InstrApp", "1/1/2020"],
    ["InstrApp", "2/1/2020"],
  ])("preserves employment through %s on %s", (action, date) => {
    const result = buildEmploymentEpisodes(
      [event(date, action, "Different title"), event("1/1/2020", "Hired")],
      [affiliation],
    );
    expect(result.issues).toEqual([]);
    expect(result.assignments).toEqual([
      {
        agencyId: "7",
        startDate: "2020-01-01",
        endDate: null,
        title: "Officer",
        active: true,
      },
    ]);
  });
  it.each(["CertDenied", "Cert Riens", "CertRevoke", "CertSuspnd", "InstrApp"])(
    "does not create employment from %s alone",
    (action) => {
      const result = buildEmploymentEpisodes(
        [event("1/1/2020", action)],
        [affiliation],
      );
      expect(result).toEqual({
        assignments: [],
        issues: [],
        rows: ["certification-action"],
      });
    },
  );
  it("uses Active to start employment and update an existing title", () => {
    const result = buildEmploymentEpisodes(
      [event("2/1/2020", "Active", "Sergeant"), event("1/1/2020", "Active")],
      [affiliation],
    );
    expect(result.issues).toEqual([]);
    expect(result.assignments).toEqual([
      {
        agencyId: "7",
        startDate: "2020-01-01",
        endDate: null,
        title: "Sergeant",
        active: true,
      },
    ]);
  });
  it.each([
    "Inactive",
    "InactiveAG",
    "Deceased",
    "Terminated",
    "Rtrd Disab",
    "DOC-Transf",
  ])("closes employment on %s", (action) => {
    const result = buildEmploymentEpisodes(
      [event("2/1/2020", action), event("1/1/2020", "Hired")],
      [{ ...affiliation, status: "Inactive" }],
    );
    expect(result.issues).toEqual([]);
    expect(result.assignments).toEqual([
      {
        agencyId: "7",
        startDate: "2020-01-01",
        endDate: "2020-02-01",
        title: "Officer",
        active: false,
      },
    ]);
  });
  it.each(["DPSSTRecla"])(
    "retains employment through %s without inventing a start",
    (action) => {
      const result = buildEmploymentEpisodes(
        [event("2/1/2020", action, "Sergeant"), event("1/1/2020", "Hired")],
        [affiliation],
      );
      expect(result.issues).toEqual([]);
      expect(result.assignments).toEqual([
        {
          agencyId: "7",
          startDate: "2020-01-01",
          endDate: null,
          title: "Sergeant",
          active: true,
        },
      ]);
      const withoutStart = buildEmploymentEpisodes(
        [event("2/1/2020", action)],
        [affiliation],
      );
      expect(withoutStart.assignments).toEqual([]);
      expect(withoutStart.issues).toEqual([
        `City PD: ${action} on 2020-02-01 without hire`,
      ]);
    },
  );
  it("uses explicit hires, retains rank changes and separates rehires", () => {
    const result = buildEmploymentEpisodes(
      [
        event("4/1/2020", "Hired"),
        event("3/1/2020", "Resigned"),
        event("2/1/2020", "Promotion", "Sergeant"),
        event("1/1/2020", "Hired"),
      ],
      [affiliation],
    );
    expect(result.issues).toEqual([]);
    expect(result.assignments).toEqual([
      {
        agencyId: "7",
        startDate: "2020-01-01",
        endDate: "2020-03-01",
        title: "Officer",
        active: true,
      },
      {
        agencyId: "7",
        startDate: "2020-04-01",
        endDate: null,
        title: "Officer",
        active: true,
      },
    ]);
  });
  it("does not fabricate a start from a promotion or transfer departure", () => {
    for (const action of ["Promotion", "DOC-Transf", "Mystery"]) {
      const r = buildEmploymentEpisodes(
        [event("1/1/2020", action)],
        [affiliation],
      );
      expect(r.assignments).toEqual([]);
      expect(r.issues.length).toBeGreaterThan(0);
    }
  });
  it("keeps an open hire with an Inactive affiliation and marks it inactive", () => {
    const r = buildEmploymentEpisodes(
      [event("1/1/2020", "Hired")],
      [{ ...affiliation, status: "Inactive" }],
    );
    expect(r.assignments).toEqual([
      {
        agencyId: "7",
        startDate: "2020-01-01",
        endDate: null,
        title: "Officer",
        active: false,
      },
    ]);
    expect(r.issues).toEqual([]);
    expect(r.rows).toEqual(["assigned"]);
  });
  it("keeps an open hire with an Active affiliation and marks it active", () => {
    const r = buildEmploymentEpisodes(
      [event("1/1/2020", "Hired")],
      [affiliation],
    );
    expect(r.assignments).toEqual([
      {
        agencyId: "7",
        startDate: "2020-01-01",
        endDate: null,
        title: "Officer",
        active: true,
      },
    ]);
  });
  it("still reports a period with no title and does not emit it", () => {
    const r = buildEmploymentEpisodes(
      [event("1/1/2020", "Hired", "")],
      [affiliation],
    );
    expect(r.assignments).toEqual([]);
    expect(r.rows).toEqual(["untitled-period"]);
    expect(r.issues.length).toBeGreaterThan(0);
  });
  it("keeps two open hires at one agency with an Inactive affiliation", () => {
    const r = buildEmploymentEpisodes(
      [event("2/1/2020", "Hired"), event("1/1/2020", "Hired")],
      [{ ...affiliation, status: "Inactive" }],
    );
    expect(r.assignments).toEqual([
      {
        agencyId: "7",
        startDate: "2020-01-01",
        endDate: null,
        title: "Officer",
        active: false,
      },
      {
        agencyId: "7",
        startDate: "2020-02-01",
        endDate: null,
        title: "Officer",
        active: false,
      },
    ]);
    expect(r.issues).toEqual([]);
    expect(r.rows).toEqual(["assigned", "assigned"]);
  });
  it("deduplicates repeated evidence and preserves latest dated rank", () => {
    const hired = event("1/1/2020", "Hired");
    const r = buildEmploymentEpisodes(
      [
        event("3/1/2020", "LOA", "Sergeant"),
        event("2/1/2020", "Promotion", "Sergeant"),
        hired,
        hired,
      ],
      [affiliation],
    );
    expect(r.assignments).toEqual([
      {
        agencyId: "7",
        startDate: "2020-01-01",
        endDate: "2020-03-01",
        title: "Sergeant",
        active: true,
      },
    ]);
  });
  it("states the outcome of each row in the order the rows were given", () => {
    const hired = event("1/1/2020", "Hired");
    const r = buildEmploymentEpisodes(
      [
        event("5/1/2020", "Retired"),
        event("4/1/2020", "CertRevoke"),
        event("3/1/2020", "Resigned"),
        hired,
        hired,
        event("12/1/2019", "Promotion"),
      ],
      [affiliation],
    );
    expect(r.rows).toEqual([
      "ended",
      "certification-action",
      "assigned",
      "repeated",
      "assigned",
      "no-start",
    ]);
  });
  it("rejects invalid calendar dates", () => {
    expect(() => sourceDate("2/30/2020")).toThrow();
    expect(() => sourceDate("junk")).toThrow();
    expect(sourceDate("2/29/2020")).toBe("2020-02-29");
  });
  it("does not use another officer's active affiliation to mark this officer's open AgencyPersonnel record active", () => {
    const own = { ...affiliation, status: "Inactive" };
    const other = { ...affiliation, officerId: "99", status: "Active" };
    const r = buildEmploymentEpisodes(
      [event("1/1/2020", "Hired")],
      [own],
      [own, other],
    );
    expect(r.assignments).toEqual([
      {
        agencyId: "7",
        startDate: "2020-01-01",
        endDate: null,
        title: "Officer",
        active: false,
      },
    ]);
  });
  it("uses DOC-Transf departure and Transfered arrival as separate agency dates", () => {
    const departing = {
      ...affiliation,
      agencyName: "DOC/Eastern Oregon Correctional Institut",
      status: "Inactive",
    };
    const receiving = {
      ...affiliation,
      agencyName: "DOC/Deer Ridge Correctional Institution",
      agencyId: "8",
      status: "Inactive",
    };
    const result = buildEmploymentEpisodes(
      [
        { ...event("8/31/2022", "Resigned"), agencyName: receiving.agencyName },
        {
          ...event("8/7/2016", "Transfered"),
          agencyName: receiving.agencyName,
        },
        {
          ...event("8/6/2016", "DOC-Transf"),
          agencyName: departing.agencyName,
        },
        { ...event("5/29/2016", "Hired"), agencyName: departing.agencyName },
      ],
      [departing, receiving],
    );
    expect(result.issues).toEqual([]);
    expect(result.assignments).toEqual([
      {
        agencyId: "7",
        startDate: "2016-05-29",
        endDate: "2016-08-06",
        title: "Officer",
        active: false,
      },
      {
        agencyId: "8",
        startDate: "2016-08-07",
        endDate: "2022-08-31",
        title: "Officer",
        active: false,
      },
    ]);
  });
  it("opens employment from arrival without requiring a departure elsewhere", () => {
    const result = buildEmploymentEpisodes(
      [event("8/7/2016", "Transfered")],
      [affiliation],
    );
    expect(result.issues).toEqual([]);
    expect(result.assignments).toEqual([
      {
        agencyId: "7",
        startDate: "2016-08-07",
        endDate: null,
        title: "Officer",
        active: true,
      },
    ]);
  });
  it("reports missing and nonunique agency identities", () => {
    for (const known of [
      [],
      [affiliation, { ...affiliation, agencyId: "8" }],
    ]) {
      const r = buildEmploymentEpisodes(
        [event("1/1/2020", "Hired")],
        [],
        known,
      );
      expect(r.assignments).toEqual([]);
      expect(r.issues.join(" ")).toMatch(
        /agency name has [02] source identities/,
      );
    }
  });
  it("retains a same-day hire and separation in bottom-to-top source sequence", () => {
    const r = buildEmploymentEpisodes(
      [event("1/1/2020", "Resigned"), event("1/1/2020", "Hired")],
      [affiliation],
    );
    expect(r).toEqual({
      assignments: [
        {
          agencyId: "7",
          startDate: "2020-01-01",
          endDate: "2020-01-01",
          title: "Officer",
          active: true,
        },
      ],
      issues: [],
      rows: ["assigned", "assigned"],
    });
  });
});

it("uses source sequence for same-day title changes", () => {
  const result = buildEmploymentEpisodes(
    [
      event("4/18/2022", "Reclassed", "Supervisor"),
      event("4/18/2022", "Hired", "Dispatcher"),
    ],
    [affiliation],
  );
  expect(result).toEqual({
    assignments: [
      {
        agencyId: "7",
        startDate: "2022-04-18",
        endDate: null,
        title: "Supervisor",
        active: true,
      },
    ],
    issues: [],
    rows: ["assigned", "assigned"],
  });
});
