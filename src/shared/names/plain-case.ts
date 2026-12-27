import { nameWords } from "./name-variants.js";
import { officerNamed, readLastFirstName } from "./exact-name.js";
import type { Officer } from "./officer-match.js";

/** Cells of a file that write one name beside one badge on one date. */
export type BadgeCell = {
  badge: string;
  /** The name as the source wrote it: "LAST,FIRST MIDDLE". */
  name: string;
  /** `YYYY-MM-DD`. */
  date: string;
  /** How many cells of the file this is. */
  cells: number;
};

/** One name on a badge. Two spellings that read as the same name are one. */
export type BadgeName<T extends Officer> = {
  /** Each spelling as the source wrote it, in the order given. */
  spellings: string[];
  cells: number;
  /** The period: the first and the last date of its cells, both part of it. */
  first: string;
  last: string;
  /** False when all its cells are inside the period of another name on the badge. */
  holder: boolean;
  /** The one officer the name is by the exact-name rule, if any. */
  officer: T | undefined;
};

/**
 * What a badge is:
 * - `plain`: the plain case, the badge of `officer`;
 * - `inside-own-other-badge`: its one holder is `officer`, whose cells on it
 *   are inside the officer's own period on another badge;
 * - `officer-with-several-badges`: its one holder is `officer`, who is the one
 *   holder of more than one badge;
 * - `holder-not-on-roster`: its one holder is not the name of exactly one
 *   officer;
 * - `several-holders`, `no-holder`: it has more than one holder, or none.
 */
export type BadgeKind =
  | "plain"
  | "inside-own-other-badge"
  | "officer-with-several-badges"
  | "holder-not-on-roster"
  | "several-holders"
  | "no-holder";

export type BadgeRead<T extends Officer> = {
  badge: string;
  /** By the first date, the longer period first. */
  names: BadgeName<T>[];
  kind: BadgeKind;
  /** The officer of the one holder, when the holder is one officer's name. */
  officer: T | undefined;
};

/** The key of a name on a badge: two texts with one key are one name. */
export function badgeNameKey(name: string): string {
  return readLastFirstName(name)?.key ?? `text:${nameWords(name).join(" ")}`;
}

const inside = (
  inner: { first: string; last: string },
  outer: { first: string; last: string },
) => outer.first <= inner.first && inner.last <= outer.last;

/**
 * Reads every badge of a file against the officers of one agency (design
 * decision 1 of `link-arrests-by-badge`): its names, which of them are
 * holders, and whether it is the plain case and whose. A badge is compared as
 * the source wrote it; a letter in it has no meaning. Nothing is kept.
 */
export function readBadges<T extends Officer>(
  cells: Iterable<BadgeCell>,
  officers: readonly T[],
): Map<string, BadgeRead<T>> {
  const byBadge = new Map<string, Map<string, BadgeName<T>>>();
  for (const cell of cells) {
    let names = byBadge.get(cell.badge);
    if (names === undefined) byBadge.set(cell.badge, (names = new Map()));
    const key = badgeNameKey(cell.name);
    const name = names.get(key);
    if (name === undefined) {
      const read = readLastFirstName(cell.name);
      names.set(key, {
        spellings: [cell.name],
        cells: cell.cells,
        first: cell.date,
        last: cell.date,
        holder: true,
        officer: read === null ? undefined : officerNamed(read, officers),
      });
      continue;
    }
    if (!name.spellings.includes(cell.name)) name.spellings.push(cell.name);
    name.cells += cell.cells;
    if (cell.date < name.first) name.first = cell.date;
    if (cell.date > name.last) name.last = cell.date;
  }

  const badges = new Map<string, BadgeRead<T>>();
  // The badges each officer is the one holder of.
  const heldBy = new Map<T, { read: BadgeRead<T>; holder: BadgeName<T> }[]>();
  for (const [badge, byKey] of byBadge) {
    const names = [...byKey.values()].sort(
      (left, right) =>
        (left.first < right.first ? -1 : left.first > right.first ? 1 : 0) ||
        (left.last > right.last ? -1 : left.last < right.last ? 1 : 0) ||
        (left.spellings[0]! < right.spellings[0]! ? -1 : 1),
    );
    for (const name of names)
      name.holder = !names.some(
        (other) => other !== name && inside(name, other),
      );
    const holders = names.filter(({ holder }) => holder);
    const [holder] = holders;
    const read: BadgeRead<T> = {
      badge,
      names,
      kind:
        holder === undefined
          ? "no-holder"
          : holders.length > 1
            ? "several-holders"
            : holder.officer === undefined
              ? "holder-not-on-roster"
              : "plain",
      officer: holders.length === 1 ? holder!.officer : undefined,
    };
    badges.set(badge, read);
    if (read.kind === "plain") {
      const held = heldBy.get(holder!.officer!);
      if (held === undefined)
        heldBy.set(holder!.officer!, [{ read, holder: holder! }]);
      else held.push({ read, holder: holder! });
    }
  }

  // A second badge counts only when the officer is its one holder: a badge
  // another name holds, with a stray cell of the officer, is not in `heldBy`.
  // Of the badges an officer holds, one whose cells are inside the officer's
  // own period on another is no second badge; when more than one badge is
  // left, none is the plain case.
  for (const held of heldBy.values()) {
    if (held.length === 1) continue;
    const left = held.filter(
      ({ holder }) =>
        !held.some(
          (other) => other.holder !== holder && inside(holder, other.holder),
        ),
    );
    for (const entry of held)
      if (!left.includes(entry)) entry.read.kind = "inside-own-other-badge";
      else if (left.length > 1) entry.read.kind = "officer-with-several-badges";
  }
  return badges;
}
