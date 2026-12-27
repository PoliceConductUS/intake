import { describe, expect, it } from "vitest";
import {
  readBadges,
  type BadgeCell,
} from "../../../src/shared/names/plain-case.js";

const officer = (
  first: string,
  last: string,
  middle: string | null = null,
) => ({
  name: { first, middle, last, suffix: null },
});

const cell = (badge: string, name: string, date: string): BadgeCell => ({
  badge,
  name,
  date,
  cells: 1,
});

// `count` cells of a name on a badge, from `first` to `last`.
const run = (badge: string, name: string, first: string, last: string) => [
  cell(badge, name, first),
  cell(badge, name, last),
];

const deroncey = officer("Matthew", "DeRoncey", "R");
const wagner = officer("Anibal", "Wagner", "J");
const torres = officer("Arturo", "Torres");
const torresL = officer("Arturo", "Torres", "L");
const foust = officer("Sabine", "Foust", "M");
const lecroy = officer("Dylan", "Lecroy", "L");
const nash = officer("Clay", "Nash", "S");
const gannam = officer("Andrew", "Gannam");
const mitchell = officer("Jayson", "Mitchell");
const roster = [
  deroncey,
  wagner,
  torres,
  torresL,
  foust,
  lecroy,
  nash,
  gannam,
  mitchell,
];

describe("readBadges: one holder at a time", () => {
  it("makes the one name of a badge its holder", () => {
    const badge = readBadges(
      run("1257", "TORRES,ARTURO", "2020-01-05", "2026-03-01"),
      roster,
    ).get("1257")!;
    expect(badge.names).toMatchObject([
      {
        spellings: ["TORRES,ARTURO"],
        cells: 2,
        first: "2020-01-05",
        last: "2026-03-01",
        holder: true,
      },
    ]);
    expect(badge.names[0]!.officer).toBe(torres);
    expect(badge.kind).toBe("plain");
    expect(badge.officer).toBe(torres);
  });

  it("gives each of two officers with one first and last name the badge of the middle initial", () => {
    const badges = readBadges(
      [
        ...run("1257", "TORRES,ARTURO", "2020-01-05", "2026-03-01"),
        ...run("1268", "TORRES,ARTURO L", "2020-02-01", "2026-04-01"),
      ],
      roster,
    );
    expect(badges.get("1257")!.officer).toBe(torres);
    expect(badges.get("1268")!.officer).toBe(torresL);
    expect(badges.get("1268")!.kind).toBe("plain");
  });

  it("makes a name on one cell inside another name's period no holder (badge 1266)", () => {
    const badge = readBadges(
      [
        ...run("1266", "DERONCEY,MATHEW", "2020-01-01", "2026-04-25"),
        cell("1266", "WAGNER,ANIBAL", "2024-10-18"),
      ],
      roster,
    ).get("1266")!;
    expect(
      badge.names.map(({ spellings, holder }) => [spellings[0], holder]),
    ).toEqual([
      ["DERONCEY,MATHEW", true],
      ["WAGNER,ANIBAL", false],
    ]);
    // The holder is no roster name letter for letter.
    expect(badge.kind).toBe("holder-not-on-roster");
    expect(badge.officer).toBeUndefined();
  });

  it("makes a name on many cells inside another name's period no holder: the number of cells does not decide", () => {
    const badge = readBadges(
      [
        ...run("77", "TORRES,ARTURO", "2020-01-01", "2026-01-01"),
        ...Array.from({ length: 9 }, (_, day) =>
          cell("77", "WAGNER,ANIBAL", `2023-05-0${day + 1}`),
        ),
      ],
      roster,
    ).get("77")!;
    expect(badge.names.map(({ holder }) => holder)).toEqual([true, false]);
    expect(badge.kind).toBe("plain");
    expect(badge.officer).toBe(torres);
  });

  it.each(["2020-01-01", "2026-01-01"])(
    "counts a cell on %s, the first or the last date of the other name's period, as inside it",
    (date) => {
      const badge = readBadges(
        [
          ...run("77", "TORRES,ARTURO", "2020-01-01", "2026-01-01"),
          cell("77", "WAGNER,ANIBAL", date),
        ],
        roster,
      ).get("77")!;
      expect(badge.names.map(({ holder }) => holder)).toEqual([true, false]);
    },
  );

  it("makes neither of two names with the same period a holder", () => {
    const badge = readBadges(
      [
        ...run("77", "TORRES,ARTURO", "2020-01-01", "2026-01-01"),
        ...run("77", "WAGNER,ANIBAL", "2020-01-01", "2026-01-01"),
      ],
      roster,
    ).get("77")!;
    expect(badge.names.map(({ holder }) => holder)).toEqual([false, false]);
    expect(badge.kind).toBe("no-holder");
    expect(badge.officer).toBeUndefined();
  });

  it("makes names one after another each a holder, whatever the names are (badge 1249)", () => {
    const badge = readBadges(
      [
        ...run("1249", "HOPSON,SABINE", "2020-01-03", "2022-01-20"),
        ...run("1249", "BROWN,SABINE", "2022-02-01", "2024-12-10"),
        ...run("1249", "FOUST,SABINE", "2025-03-02", "2026-04-01"),
      ],
      roster,
    ).get("1249")!;
    expect(badge.names.map(({ holder }) => holder)).toEqual([true, true, true]);
    expect(badge.names.map(({ officer }) => officer)).toEqual([
      undefined,
      undefined,
      foust,
    ]);
    expect(badge.kind).toBe("several-holders");
    expect(badge.officer).toBeUndefined();
  });

  it("makes two roster officers in turn two holders (badge 1360)", () => {
    const badge = readBadges(
      [
        cell("1360", "GANNAM,ANDREW", "2022-06-19"),
        ...run("1360", "MITCHELL,JAYSON", "2022-06-22", "2026-04-01"),
      ],
      roster,
    ).get("1360")!;
    expect(badge.kind).toBe("several-holders");
    expect(badge.officer).toBeUndefined();
  });

  it("counts two spellings that read as the same name as one name on a badge", () => {
    const badge = readBadges(
      [
        cell("1105", "MITCHELL,JAYSON", "2020-01-01"),
        cell("1105", "MITCHELL, JAYSON", "2021-01-01"),
        cell("1105", "MITCHELL,JAYSON", "2022-01-01"),
      ],
      roster,
    ).get("1105")!;
    expect(badge.names).toMatchObject([
      {
        spellings: ["MITCHELL,JAYSON", "MITCHELL, JAYSON"],
        cells: 3,
        first: "2020-01-01",
        last: "2022-01-01",
        holder: true,
      },
    ]);
    expect(badge.kind).toBe("plain");
  });

  it("adds up the cells of each entry", () => {
    const badge = readBadges(
      [
        {
          badge: "1105",
          name: "MITCHELL,JAYSON",
          date: "2020-01-01",
          cells: 3,
        },
      ],
      roster,
    ).get("1105")!;
    expect(badge.names[0]!.cells).toBe(3);
  });
});

describe("readBadges: the plain case", () => {
  it("is not a badge whose one holder is no roster name (badge 1020)", () => {
    const badge = readBadges(
      run("1020", "STUMP,DAVID", "2020-01-01", "2024-01-01"),
      [...roster, officer("Kenneth", "Stump", "D")],
    ).get("1020")!;
    expect(badge.kind).toBe("holder-not-on-roster");
  });

  it("is not a badge whose one holder is a name with no comma", () => {
    expect(
      readBadges(
        run("X", "AGENT MILLER", "2020-01-01", "2024-01-01"),
        roster,
      ).get("X")!.kind,
    ).toBe("holder-not-on-roster");
  });

  it("is the one badge left when the officer's other badges are inside the officer's own period on it (Lecroy)", () => {
    const badges = readBadges(
      [
        ...run("1209", "LECROY,DYLAN", "2020-01-02", "2026-04-28"),
        cell("C2321", "LECROY,DYLAN", "2024-01-11"),
        cell("C2038", "LECROY,DYLAN", "2024-03-12"),
      ],
      roster,
    );
    expect(badges.get("1209")!.kind).toBe("plain");
    expect(badges.get("1209")!.officer).toBe(lecroy);
    for (const badge of ["C2321", "C2038"]) {
      expect(badges.get(badge)!.kind).toBe("inside-own-other-badge");
      // The report names whose badge it would be; it is not the plain case.
      expect(badges.get(badge)!.officer).toBe(lecroy);
    }
  });

  it("is none of the badges of an officer who is the one holder of two whose periods cross (Nash)", () => {
    const badges = readBadges(
      [
        ...run("470", "NASH,CLAY", "2020-07-26", "2023-02-15"),
        ...run("R470", "NASH,CLAY", "2021-12-02", "2025-08-01"),
      ],
      roster,
    );
    expect(badges.get("470")!.kind).toBe("officer-with-several-badges");
    expect(badges.get("R470")!.kind).toBe("officer-with-several-badges");
  });

  it("is none of the badges of an officer who is the one holder of two, one after the other", () => {
    const badges = readBadges(
      [
        cell("415", "NASH,CLAY", "2020-09-27"),
        ...run("R415", "NASH,CLAY", "2021-01-17", "2021-03-07"),
      ],
      roster,
    );
    expect(badges.get("415")!.kind).toBe("officer-with-several-badges");
    expect(badges.get("R415")!.kind).toBe("officer-with-several-badges");
  });

  it("does not count a badge where the officer is no holder as a second badge (Wagner's 1231)", () => {
    const badges = readBadges(
      [
        ...run("1266", "DERONCEY,MATHEW", "2020-01-01", "2026-04-25"),
        cell("1266", "WAGNER,ANIBAL", "2024-10-18"),
        ...run("1231", "WAGNER,ANIBAL", "2020-01-17", "2026-04-04"),
      ],
      roster,
    );
    expect(badges.get("1231")!.kind).toBe("plain");
    expect(badges.get("1231")!.officer).toBe(wagner);
  });

  it("does not count a later cell on a badge another name holds as a second badge: the officer must be a holder of it", () => {
    // The officer holds 1207. One cell on 1469 is after the last cell on
    // 1207, so it is not inside the officer's own period; the officer is no
    // holder of 1469, whose holder's period it is inside. 1207 stays plain.
    const badges = readBadges(
      [
        ...run("1207", "WAGNER,ANIBAL", "2020-01-17", "2026-04-04"),
        ...run("1469", "MITCHELL,JAYSON", "2025-01-01", "2026-04-28"),
        cell("1469", "WAGNER,ANIBAL", "2026-04-21"),
      ],
      roster,
    );
    expect(badges.get("1207")).toMatchObject({
      kind: "plain",
      officer: wagner,
    });
    expect(badges.get("1469")).toMatchObject({
      kind: "plain",
      officer: mitchell,
    });
  });

  it("gives a badge value with a letter the same rules: the same cells under another badge value give the same result", () => {
    const cells = (badge: string, other: string) => [
      ...run(badge, "LECROY,DYLAN", "2020-01-02", "2026-04-28"),
      cell(other, "LECROY,DYLAN", "2024-01-11"),
      ...run(`${badge}9`, "NASH,CLAY", "2020-07-26", "2023-02-15"),
    ];
    const kinds = (badge: string, other: string) => {
      const badges = readBadges(cells(badge, other), roster);
      return [badge, other, `${badge}9`].map((key) => badges.get(key)!.kind);
    };
    expect(kinds("C2321", "1209")).toEqual(kinds("1209", "C2321"));
    expect(kinds("X", "R470")).toEqual([
      "plain",
      "inside-own-other-badge",
      "plain",
    ]);
  });

  it("compares only the officers given", () => {
    const cells = run("1257", "TORRES,ARTURO", "2020-01-05", "2026-03-01");
    expect(readBadges(cells, [wagner]).get("1257")!.kind).toBe(
      "holder-not-on-roster",
    );
    expect(readBadges(cells, [torres]).get("1257")!.kind).toBe("plain");
  });
});
