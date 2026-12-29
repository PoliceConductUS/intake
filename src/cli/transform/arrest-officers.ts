import {
  agencyPersonnelOnDate,
  type AgencyPersonnel,
} from "../../shared/names/agency-personnel-on-date.js";
import {
  officerNamed,
  readLastFirstName,
} from "../../shared/names/exact-name.js";
import type { Officer } from "../../shared/names/officer-match.js";
import {
  badgeNameKey,
  readBadges,
  type BadgeKind,
  type BadgeName,
} from "../../shared/names/plain-case.js";
import type {
  ArrestOfficerEntry,
  ArrestOfficerFill,
  ArrestOfficerLink,
  ArrestOfficerLinks,
  ArrestOfficerRole,
} from "./source-transform.js";

// Links the officers of an agency's arrests by TCOLE ID, fills the TCOLE ID of
// an entry that has none, and builds the two files the transform command
// writes (`link-arrests-by-badge` decisions 1 to 5 and 8; ADR 0051, ADR 0044).

/** The namespace whose `Personnel` source name is the officer's `PUBLIC_GUID`. */
export const TCOLE_ROSTER_NAMESPACE = "gov/texas/tcole";

export const TCOLE_ID_FILE = "arrest-officer-tcole-ids.csv";
export const BADGE_REPORT_FILE = "arrest-badge-report.json";

/** A file the transform command writes into the source's state folder. */
export type TransformStateFile = { name: string; content: string };

/** One person at the agency, with all the person's agency_personnel rows there. */
export type ArrestRosterPerson = Officer & {
  personnelId: string;
  agencyPersonnel: (AgencyPersonnel & { badgeNumber: string | null })[];
  /** The TCOLE roster's source record IDs in the person's provenance. */
  tcoleIds: string[];
};

/** How the filling filled an entry: every way but the placed file. */
type Filling = Exclude<ArrestOfficerFill, "file">;

/** The saved match of a badge and a name: the officer's row, by the source's own ID. */
export type SavedArrestOfficerMatch = {
  agencyPersonnelId: string;
  filledBy: Filling;
};

export type ArrestOfficerDeps = {
  namespace: string;
  logger: { info(message: string): void };
  /** The people of the agency. Throws for a source ID that is no agency. */
  people(agencyId: string): Promise<ArrestRosterPerson[]>;
  /** The person the TCOLE roster's `Personnel` record of a `PUBLIC_GUID` is. */
  personOfTcoleId(tcolePublicGuid: string): Promise<string | undefined>;
  /** The source's own ID of an agency_personnel row. */
  sourceIdOfRow(agencyPersonnelRowId: string): Promise<string>;
  /** The agency_personnel row of one of the source's own IDs, when it has one. */
  rowOfSourceId(agencyPersonnelId: string): Promise<string | undefined>;
  /**
   * The officer's row, by the source's own ID, of the name match an earlier
   * run of the shared name matching saved for the text at the agency;
   * undefined when there is none or it links more or fewer than one officer.
   */
  savedNameMatch(agencyId: string, text: string): Promise<string | undefined>;
  savedMatch(
    agencyId: string,
    badge: string,
    name: string | null,
  ): Promise<SavedArrestOfficerMatch | undefined>;
  saveMatch(
    agencyId: string,
    badge: string,
    name: string | null,
    match: SavedArrestOfficerMatch,
  ): Promise<void>;
  /** The links that are loaded for the agency's arrests. */
  loadedLinks(
    agencyId: string,
  ): Promise<{ booking: string; role: string; agencyPersonnelRowId: string }[]>;
};

const ROLES = ["arresting", "assisting", "transporting", "booking"] as const;

type EmptyReason =
  "badge-officer-name-nobody" | "nobody" | "badge-nobody" | "no-tcole-record";

const REASON: Record<EmptyReason, string> = {
  "badge-officer-name-nobody":
    "the badge is one officer's and the name is no officer's",
  nobody: "the badge and the name are no officer's",
  "badge-nobody": "the badge is no officer's",
  "no-tcole-record": "the officer has no TCOLE roster record",
};

/** What a badge and a name give every entry that has no TCOLE ID from the file. */
type Resolution =
  | { person: ArrestRosterPerson; tcolePublicGuid: string; filledBy: Filling }
  | {
      reason: EmptyReason;
      badgePerson?: ArrestRosterPerson;
      namePerson?: ArrestRosterPerson;
    };

/**
 * The text the shared name matching saved a "LAST,FIRST" name under: the
 * source gave it "FIRST LAST", and a name with no comma as written.
 */
function nameMatchText(name: string): string {
  const comma = name.indexOf(",");
  if (comma === -1) return name;
  return `${name.slice(comma + 1).trim()} ${name.slice(0, comma).trim()}`.trim();
}

const byText = (left: string, right: string) =>
  left < right ? -1 : left > right ? 1 : 0;

const csvField = (value: string) =>
  /[",\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;

const pairKey = (badge: string, name: string | null) =>
  JSON.stringify([badge, name]);

export async function linkArrestOfficers(
  deps: ArrestOfficerDeps,
  input: {
    agencyId: string;
    bookings: number;
    entries: readonly ArrestOfficerEntry[];
  },
): Promise<{ result: ArrestOfficerLinks; files: TransformStateFile[] }> {
  const { namespace } = deps;
  const { agencyId, entries } = input;
  const people = await deps.people(agencyId);
  const personOfRow = new Map<string, ArrestRosterPerson>();
  const personOfPersonnelId = new Map<string, ArrestRosterPerson>();
  for (const person of people) {
    personOfPersonnelId.set(person.personnelId, person);
    for (const row of person.agencyPersonnel) personOfRow.set(row.id, person);
  }

  // The row an arrest is linked to: of a person's rows at the agency, the one
  // that started last (`shared-officer-matching` decision 16). No date is
  // given, so every row is in range and no filing period is asked for.
  const rowOf = (person: ArrestRosterPerson) => {
    const row = agencyPersonnelOnDate(person.agencyPersonnel, null, () => {
      throw new Error(`${namespace}: no filing period is read for an arrest.`);
    });
    if (row === undefined)
      throw new Error(
        `${namespace}: a person at the agency has no agency_personnel row (invariant broken).`,
      );
    return row;
  };
  const sourceIds = new Map<ArrestRosterPerson, Promise<string>>();
  const sourceIdOf = (person: ArrestRosterPerson): Promise<string> => {
    let known = sourceIds.get(person);
    if (known === undefined) {
      known = deps.sourceIdOfRow(rowOf(person).id);
      sourceIds.set(person, known);
    }
    return known;
  };
  const sourceIdOrNull = async (person: ArrestRosterPerson | undefined) =>
    person === undefined ? null : sourceIdOf(person);

  // The person of a `PUBLIC_GUID`, among the people of the agency.
  const guidPeople = new Map<string, Promise<ArrestRosterPerson | undefined>>();
  const personOfGuid = (guid: string) => {
    let known = guidPeople.get(guid);
    if (known === undefined) {
      known = deps
        .personOfTcoleId(guid)
        .then((id) =>
          id === undefined ? undefined : personOfPersonnelId.get(id),
        );
      guidPeople.set(guid, known);
    }
    return known;
  };
  // The `PUBLIC_GUID` of a person: the one source record ID of the TCOLE
  // roster in the person's provenance that the source-name mapping maps to
  // the person. Undefined when that is not exactly one.
  const guids = new Map<ArrestRosterPerson, Promise<string | undefined>>();
  const guidOf = (person: ArrestRosterPerson) => {
    let known = guids.get(person);
    if (known === undefined) {
      known = (async () => {
        const mapped: string[] = [];
        for (const candidate of person.tcoleIds)
          if ((await deps.personOfTcoleId(candidate)) === person.personnelId)
            mapped.push(candidate);
        return mapped.length === 1 ? mapped[0] : undefined;
      })();
      guids.set(person, known);
    }
    return known;
  };
  const personOfSourceId = async (agencyPersonnelId: string) => {
    const row = await deps.rowOfSourceId(agencyPersonnelId);
    return row === undefined ? undefined : personOfRow.get(row);
  };

  // A TCOLE ID of the placed file that is nobody's at the agency stops the
  // run before anything is saved.
  const filePeople = new Map<ArrestOfficerEntry, ArrestRosterPerson>();
  for (const entry of entries) {
    if (entry.tcolePublicGuid === null) continue;
    const person = await personOfGuid(entry.tcolePublicGuid);
    if (person === undefined)
      throw new Error(
        `${namespace}: the TCOLE ID ${entry.tcolePublicGuid} of the ${entry.role} officer of booking ${entry.booking} is not the PUBLIC_GUID of a person with an agency_personnel row at the arresting agency.`,
      );
    filePeople.set(entry, person);
  }

  // Every badge, read from all the cells that write a name beside it.
  const named = entries.filter(
    (entry): entry is ArrestOfficerEntry & { name: string } =>
      entry.name !== null && entry.badge !== "",
  );
  const badges = readBadges(named, people);
  const plainBadgeOf = new Map<ArrestRosterPerson, string>();
  for (const read of badges.values())
    if (read.kind === "plain") plainBadgeOf.set(read.officer!, read.badge);

  // The saved name match of each name, read for the filling and for the report.
  const savedNames = new Map<string, ArrestRosterPerson | undefined>();
  for (const entry of entries) {
    if (entry.name === null || savedNames.has(entry.name)) continue;
    const saved = await deps.savedNameMatch(
      agencyId,
      nameMatchText(entry.name),
    );
    savedNames.set(
      entry.name,
      saved === undefined ? undefined : await personOfSourceId(saved),
    );
  }

  function fill(
    badge: string,
    name: string | null,
  ):
    | { person: ArrestRosterPerson; filledBy: Filling }
    | Extract<Resolution, { reason: EmptyReason }> {
    const read = badge === "" ? undefined : badges.get(badge);
    const badgePerson = read?.kind === "plain" ? read.officer : undefined;
    if (name === null)
      return badgePerson === undefined
        ? { reason: "badge-nobody" }
        : { person: badgePerson, filledBy: "badge alone" };
    const written = readLastFirstName(name);
    const exact = written === null ? undefined : officerNamed(written, people);
    // A saved name match is read only for a name that is no officer's name
    // by the exact-name rule.
    const namePerson = exact ?? savedNames.get(name);
    const bySavedName = exact === undefined;
    if (namePerson === undefined)
      return badgePerson === undefined
        ? { reason: "nobody" }
        : { reason: "badge-officer-name-nobody", badgePerson };
    // The entry is the named officer's, also when the badge is another
    // officer's plain-case badge (owner, 2026-12-27).
    return {
      person: namePerson,
      filledBy: bySavedName
        ? "saved name match"
        : badgePerson === namePerson
          ? "badge and name"
          : "name alone",
    };
  }
  // The officer whose plain-case badge the badge of an entry filled by its
  // name is, when that is another officer than the entry's.
  const badgeOfficerOfAnother = (
    badge: string,
    found: { person: ArrestRosterPerson; filledBy: Filling },
  ) => {
    const read = badges.get(badge);
    return (found.filledBy === "name alone" ||
      found.filledBy === "saved name match") &&
      read?.kind === "plain" &&
      read.officer !== found.person
      ? read.officer
      : undefined;
  };

  // Each badge and name once: its saved match, else the filling, which is
  // saved when it gives an officer.
  const saved = new Map<
    string,
    { person: ArrestRosterPerson; filledBy: Filling } | undefined
  >();
  const resolutions = new Map<string, Resolution>();
  for (const entry of entries) {
    const key = pairKey(entry.badge, entry.name);
    if (!saved.has(key)) {
      const match = await deps.savedMatch(agencyId, entry.badge, entry.name);
      if (match === undefined) saved.set(key, undefined);
      else {
        const person = await personOfSourceId(match.agencyPersonnelId);
        if (person === undefined)
          throw new Error(
            `${namespace}: the saved match of badge ${JSON.stringify(entry.badge)} and name ${JSON.stringify(entry.name)} names ${match.agencyPersonnelId}, which is no agency_personnel row at the arresting agency.`,
          );
        saved.set(key, { person, filledBy: match.filledBy });
      }
    }
    if (entry.tcolePublicGuid !== null || resolutions.has(key)) continue;
    const match = saved.get(key);
    const found = match ?? fill(entry.badge, entry.name);
    if ("reason" in found) {
      resolutions.set(key, found);
      continue;
    }
    const tcolePublicGuid = await guidOf(found.person);
    if (tcolePublicGuid === undefined) {
      resolutions.set(key, {
        reason: "no-tcole-record",
        namePerson: found.person,
      });
      continue;
    }
    if (match === undefined)
      await deps.saveMatch(agencyId, entry.badge, entry.name, {
        agencyPersonnelId: await sourceIdOf(found.person),
        filledBy: found.filledBy,
      });
    resolutions.set(key, { ...found, tcolePublicGuid });
  }

  // The row a link is on. A link that is loaded does not move: when a link of
  // the booking and role is loaded on a row of the same person, the run's
  // link is that row, also when the person has a row that started later. Any
  // other link is on the person's row that started last.
  const loadedLinks = await deps.loadedLinks(agencyId);
  const loadedRows = new Map<string, string[]>();
  for (const loaded of loadedLinks) {
    const key = JSON.stringify([loaded.booking, loaded.role]);
    const rows = loadedRows.get(key);
    if (rows === undefined) loadedRows.set(key, [loaded.agencyPersonnelRowId]);
    else rows.push(loaded.agencyPersonnelRowId);
  }
  const linkRowOf = async (
    entry: ArrestOfficerEntry,
    person: ArrestRosterPerson,
  ): Promise<string> => {
    const current = rowOf(person).id;
    const loaded = (
      loadedRows.get(JSON.stringify([entry.booking, entry.role])) ?? []
    ).filter((row) => personOfRow.get(row) === person);
    return loaded.length === 0 || loaded.includes(current)
      ? sourceIdOf(person)
      : deps.sourceIdOfRow(loaded.sort(byText)[0]!);
  };

  // The link of each entry.
  const links: ArrestOfficerLink[] = [];
  const linkedPeople: (ArrestRosterPerson | undefined)[] = [];
  const fileIdIsNotTheSavedMatch = [];
  for (const entry of entries) {
    const key = pairKey(entry.badge, entry.name);
    const filePerson = filePeople.get(entry);
    if (filePerson !== undefined) {
      links.push({
        tcolePublicGuid: entry.tcolePublicGuid,
        filledBy: "file",
        agencyPersonnelId: await linkRowOf(entry, filePerson),
        currentAgencyPersonnelId: await sourceIdOf(filePerson),
      });
      linkedPeople.push(filePerson);
      const match = saved.get(key);
      if (match !== undefined && match.person !== filePerson)
        fileIdIsNotTheSavedMatch.push({
          booking: entry.booking,
          role: entry.role,
          badge: entry.badge,
          name: entry.name,
          fileOfficer: await sourceIdOf(filePerson),
          savedOfficer: await sourceIdOf(match.person),
        });
      continue;
    }
    const found = resolutions.get(key)!;
    if ("reason" in found) {
      links.push({
        tcolePublicGuid: null,
        filledBy: null,
        agencyPersonnelId: null,
        currentAgencyPersonnelId: null,
      });
      linkedPeople.push(undefined);
      continue;
    }
    links.push({
      tcolePublicGuid: found.tcolePublicGuid,
      filledBy: found.filledBy,
      agencyPersonnelId: await linkRowOf(entry, found.person),
      currentAgencyPersonnelId: await sourceIdOf(found.person),
    });
    linkedPeople.push(found.person);
  }

  // The badge number of each plain-case badge, on a row that has none.
  const badgeNumbers: ArrestOfficerLinks["badgeNumbers"] = [];
  const badgeNumberIsAnotherValue = [];
  for (const read of [...badges.values()].sort((left, right) =>
    byText(left.badge, right.badge),
  )) {
    if (read.kind !== "plain") continue;
    const officer = await sourceIdOf(read.officer!);
    const present = rowOf(read.officer!).badgeNumber;
    if (present === null || present === "")
      badgeNumbers.push({
        agencyPersonnelId: officer,
        badgeNumber: read.badge,
      });
    else if (present !== read.badge)
      badgeNumberIsAnotherValue.push({
        officer,
        badgeNumber: present,
        plainCaseBadge: read.badge,
      });
  }

  // --- The report -----------------------------------------------------------

  const nameOf = async (name: BadgeName<ArrestRosterPerson>) => ({
    spellings: name.spellings,
    cells: name.cells,
    first: name.first,
    last: name.last,
    holder: name.holder,
    officer: await sourceIdOrNull(name.officer),
  });
  const badgeList: {
    badge: string;
    kind: BadgeKind;
    plainCase: boolean;
    officer: string | null;
    names: Awaited<ReturnType<typeof nameOf>>[];
  }[] = [];
  for (const read of [...badges.values()].sort((left, right) =>
    byText(left.badge, right.badge),
  ))
    badgeList.push({
      badge: read.badge,
      kind: read.kind,
      plainCase: read.kind === "plain",
      officer: await sourceIdOrNull(read.officer),
      names: await Promise.all(read.names.map(nameOf)),
    });
  const kinds = (kind: BadgeKind) =>
    badgeList.filter((badge) => badge.kind === kind).length;

  // The entries of each badge and name that have no TCOLE ID from the file,
  // by role, with their cells and period.
  type PairUse = {
    badge: string;
    name: string | null;
    entries: Record<ArrestOfficerRole, number>;
    cells: number;
    first: string;
    last: string;
  };
  const uses = new Map<string, PairUse>();
  const roleTotals = Object.fromEntries(
    ROLES.map((role) => [
      role,
      {
        all: 0,
        file: 0,
        badgeAndName: 0,
        badgeAlone: 0,
        nameAlone: 0,
        savedNameMatch: 0,
        empty: 0,
      },
    ]),
  ) as Record<
    ArrestOfficerRole,
    {
      all: number;
      file: number;
      badgeAndName: number;
      badgeAlone: number;
      nameAlone: number;
      savedNameMatch: number;
      empty: number;
    }
  >;
  const totalOf: Record<
    ArrestOfficerFill,
    keyof (typeof roleTotals)["arresting"]
  > = {
    file: "file",
    "badge and name": "badgeAndName",
    "badge alone": "badgeAlone",
    "name alone": "nameAlone",
    "saved name match": "savedNameMatch",
  };
  const writtenPairs = new Set<string>();
  const readPairs = new Set<string>();
  for (const [index, entry] of entries.entries()) {
    const total = roleTotals[entry.role];
    const { filledBy } = links[index]!;
    total.all += 1;
    total[filledBy === null ? "empty" : totalOf[filledBy]] += 1;
    if (entry.name !== null && entry.badge !== "") {
      writtenPairs.add(pairKey(entry.badge, entry.name));
      readPairs.add(pairKey(entry.badge, badgeNameKey(entry.name)));
    }
    if (entry.tcolePublicGuid !== null) continue;
    const key = pairKey(entry.badge, entry.name);
    let use = uses.get(key);
    if (use === undefined) {
      use = {
        badge: entry.badge,
        name: entry.name,
        entries: { arresting: 0, assisting: 0, transporting: 0, booking: 0 },
        cells: 0,
        first: entry.date,
        last: entry.date,
      };
      uses.set(key, use);
    }
    use.entries[entry.role] += 1;
    use.cells += entry.cells;
    if (entry.date < use.first) use.first = entry.date;
    if (entry.date > use.last) use.last = entry.date;
  }
  const sum = (counts: Record<ArrestOfficerRole, number>) =>
    ROLES.reduce((all, role) => all + counts[role], 0);
  const orderedUses = [...uses.entries()].sort(
    ([, left], [, right]) =>
      sum(right.entries) - sum(left.entries) ||
      byText(left.badge, right.badge) ||
      byText(left.name ?? "", right.name ?? ""),
  );

  const entriesWithNoTcoleId = Object.fromEntries(
    ROLES.map((role) => [
      role,
      orderedUses
        .flatMap(([key, use]) => {
          const found = resolutions.get(key)!;
          return "reason" in found && use.entries[role] > 0
            ? [
                {
                  badge: use.badge,
                  name: use.name,
                  entries: use.entries[role],
                  reason: REASON[found.reason],
                },
              ]
            : [];
        })
        .sort((left, right) => right.entries - left.entries),
    ]),
  );
  // The entries whose badge is one officer's and whose name is another's.
  // Each is filled with the named officer.
  const entriesBadgeOneOfficerNameAnother = Object.fromEntries(
    (["arresting", "assisting", "transporting"] as const).map((role) => [
      role,
      orderedUses.reduce((count, [key, use]) => {
        const found = resolutions.get(key)!;
        return !("reason" in found) &&
          badgeOfficerOfAnother(use.badge, found) !== undefined
          ? count + use.entries[role]
          : count;
      }, 0),
    ]),
  );

  const noRecord = new Map<ArrestRosterPerson, number>();
  for (const [key, use] of orderedUses) {
    const found = resolutions.get(key)!;
    if ("reason" in found && found.reason === "no-tcole-record")
      noRecord.set(
        found.namePerson!,
        (noRecord.get(found.namePerson!) ?? 0) + sum(use.entries),
      );
  }
  const officersWithNoTcoleRecord = [];
  for (const [person, count] of noRecord)
    officersWithNoTcoleRecord.push({
      officer: await sourceIdOf(person),
      entries: count,
    });
  officersWithNoTcoleRecord.sort((left, right) =>
    byText(left.officer, right.officer),
  );

  // Each loaded link that is not the link the run gives its booking and role.
  const runOfficers = new Map<string, Set<string>>();
  for (const [index, entry] of entries.entries()) {
    const key = JSON.stringify([entry.booking, entry.role]);
    let officers = runOfficers.get(key);
    if (officers === undefined) runOfficers.set(key, (officers = new Set()));
    const officer = links[index]!.agencyPersonnelId;
    if (officer !== null) officers.add(officer);
  }
  const loadedLinkIsNotTheRuns = [];
  for (const loaded of loadedLinks) {
    const loadedOfficer = await deps.sourceIdOfRow(loaded.agencyPersonnelRowId);
    const officers =
      runOfficers.get(JSON.stringify([loaded.booking, loaded.role])) ??
      new Set<string>();
    if (officers.has(loadedOfficer)) continue;
    loadedLinkIsNotTheRuns.push({
      booking: loaded.booking,
      role: loaded.role,
      loadedOfficer,
      runOfficer: [...officers][0] ?? null,
    });
  }
  loadedLinkIsNotTheRuns.sort(
    (left, right) =>
      byText(left.booking, right.booking) || byText(left.role, right.role),
  );

  // Each saved name match whose officer is not the officer the run gives the
  // entries with that name.
  const savedNameMatchIsNotTheRuns = [];
  for (const [name, savedPerson] of [...savedNames].sort(([left], [right]) =>
    byText(left, right),
  )) {
    if (savedPerson === undefined) continue;
    const others = new Set<ArrestRosterPerson>();
    let count = 0;
    for (const [index, entry] of entries.entries()) {
      const person = linkedPeople[index];
      if (entry.name !== name || person === undefined || person === savedPerson)
        continue;
      others.add(person);
      count += 1;
    }
    if (count === 0) continue;
    savedNameMatchIsNotTheRuns.push({
      name,
      savedOfficer: await sourceIdOf(savedPerson),
      runOfficers: (await Promise.all([...others].map(sourceIdOf))).sort(),
      entries: count,
    });
  }

  // The list for the agency: every case the file cannot settle.
  const listForTheAgency: Record<string, unknown>[] = [];
  for (const badge of badgeList)
    if (badge.kind === "several-holders" || badge.kind === "no-holder")
      listForTheAgency.push({
        kind: "a badge with more than one holder",
        badge: badge.badge,
        names: badge.names,
      });
  for (const badge of badgeList)
    if (badge.kind === "holder-not-on-roster")
      listForTheAgency.push({
        kind: "a badge whose holder is no roster name",
        badge: badge.badge,
        names: badge.names,
      });
  const heldBy = new Map<string, typeof badgeList>();
  for (const badge of badgeList) {
    if (
      badge.kind !== "plain" &&
      badge.kind !== "inside-own-other-badge" &&
      badge.kind !== "officer-with-several-badges"
    )
      continue;
    const held = heldBy.get(badge.officer!);
    if (held === undefined) heldBy.set(badge.officer!, [badge]);
    else held.push(badge);
  }
  for (const [officer, held] of [...heldBy].sort(([left], [right]) =>
    byText(left, right),
  ))
    if (held.length > 1)
      listForTheAgency.push({
        kind: "an officer seen with more than one badge",
        officer,
        badges: held.map(({ badge, kind, names }) => ({ badge, kind, names })),
      });
  for (const badge of badgeList)
    for (const name of badge.names)
      if (!name.holder && badge.names.some(({ holder }) => holder))
        listForTheAgency.push({
          kind: "a name on a badge inside another name's period",
          badge: badge.badge,
          name,
          names: badge.names,
        });
  const columns = new Map<string, Record<ArrestOfficerRole, number>>();
  const emptyInBookingOnly = new Map<string, number>();
  for (const [index, entry] of entries.entries()) {
    if (entry.badge === "") continue;
    let cells = columns.get(entry.badge);
    if (cells === undefined) {
      cells = { arresting: 0, assisting: 0, transporting: 0, booking: 0 };
      columns.set(entry.badge, cells);
    }
    cells[entry.role] += entry.cells;
    if (
      entry.role === "booking" &&
      entry.tcolePublicGuid === null &&
      links[index]!.tcolePublicGuid === null
    )
      emptyInBookingOnly.set(
        entry.badge,
        (emptyInBookingOnly.get(entry.badge) ?? 0) + 1,
      );
  }
  const orderedColumns = [...columns].sort(([left], [right]) =>
    byText(left, right),
  );
  for (const [badge, cells] of orderedColumns)
    if (/^\p{L}/u.test(badge))
      listForTheAgency.push({
        kind: "a badge value that starts with a letter",
        badge,
        cells,
      });
  for (const [badge, cells] of orderedColumns) {
    const empty = emptyInBookingOnly.get(badge);
    if (
      empty !== undefined &&
      cells.arresting + cells.assisting + cells.transporting === 0
    )
      listForTheAgency.push({
        kind: "a badge value that is only in the booking officer column and whose entries have no TCOLE ID",
        badge,
        cells: cells.booking,
        entries: empty,
      });
  }
  const entryCases: [
    "badge-one-name-another" | EmptyReason | "name-alone-other-badge",
    string,
  ][] = [
    [
      "badge-one-name-another",
      "an entry whose badge is one officer's and whose name is another's",
    ],
    [
      "badge-officer-name-nobody",
      "an entry whose badge is a plain-case badge and whose name is no officer's",
    ],
    [
      "name-alone-other-badge",
      "an entry filled by the name alone where the officer's own plain-case badge is another badge",
    ],
  ];
  for (const [reason, kind] of entryCases)
    for (const [key, use] of orderedUses) {
      const found = resolutions.get(key)!;
      const about = {
        kind,
        badge: use.badge,
        name: use.name,
        entries: use.entries,
        cells: use.cells,
        first: use.first,
        last: use.last,
      };
      if ("reason" in found) {
        if (found.reason !== reason) continue;
        listForTheAgency.push({
          ...about,
          badgeOfficer: await sourceIdOrNull(found.badgePerson),
          ...(found.namePerson === undefined
            ? {}
            : { nameOfficer: await sourceIdOf(found.namePerson) }),
        });
        continue;
      }
      const badgeOfficer = badgeOfficerOfAnother(use.badge, found);
      if (badgeOfficer !== undefined) {
        if (reason === "badge-one-name-another")
          listForTheAgency.push({
            ...about,
            badgeOfficer: await sourceIdOf(badgeOfficer),
            nameOfficer: await sourceIdOf(found.person),
          });
        continue;
      }
      const own = plainBadgeOf.get(found.person);
      if (
        reason !== "name-alone-other-badge" ||
        found.filledBy !== "name alone" ||
        own === undefined ||
        own === use.badge
      )
        continue;
      listForTheAgency.push({
        ...about,
        officer: await sourceIdOf(found.person),
        officersPlainCaseBadge: own,
      });
    }
  const listKinds: Record<string, number> = {};
  for (const { kind } of listForTheAgency)
    listKinds[String(kind)] = (listKinds[String(kind)] ?? 0) + 1;

  const totals = {
    bookings: input.bookings,
    badgeAndNamePairsAsWritten: writtenPairs.size,
    badgeAndNamePairs: readPairs.size,
    badgesWithAName: badgeList.length,
    badgesWithOneHolderWhoIsARosterOfficer:
      kinds("plain") +
      kinds("inside-own-other-badge") +
      kinds("officer-with-several-badges"),
    plainCaseBadges: kinds("plain"),
    badgeNumbersSet: badgeNumbers.length,
    badgesInsideTheOfficersOwnOtherBadge: kinds("inside-own-other-badge"),
    badgesOfAnOfficerSeenWithMoreThanOneBadge: kinds(
      "officer-with-several-badges",
    ),
    badgesWithOneHolderWhoIsNoRosterName: kinds("holder-not-on-roster"),
    badgesWithMoreThanOneHolder: kinds("several-holders"),
    badgesWithNoHolder: kinds("no-holder"),
    entries: roleTotals,
    entriesBadgeOneOfficerNameAnother,
    officersWithATcoleId: new Set(
      linkedPeople.filter((person) => person !== undefined),
    ).size,
    rosterPeople: people.length,
    listForTheAgency: listKinds,
    loadedLinksThatAreNotTheRuns: loadedLinkIsNotTheRuns.length,
  };
  const report = {
    totals,
    badges: badgeList,
    badgeNumbersSet: badgeNumbers.map(({ agencyPersonnelId, badgeNumber }) => ({
      officer: agencyPersonnelId,
      badgeNumber,
    })),
    badgeNumberIsAnotherValue,
    entriesWithNoTcoleId,
    officersWithNoTcoleRecord,
    fileIdIsNotTheSavedMatch,
    loadedLinkIsNotTheRuns,
    savedNameMatchIsNotTheRuns,
    listForTheAgency,
  };

  const { listForTheAgency: _list, entries: _entries, ...numbers } = totals;
  deps.logger.info(`${namespace}: arrest officers: ${JSON.stringify(numbers)}`);
  for (const role of ROLES)
    deps.logger.info(
      `${namespace}: ${role} officers: ${JSON.stringify(roleTotals[role])}`,
    );
  deps.logger.info(
    `${namespace}: the list for the agency: ${JSON.stringify(listKinds)}`,
  );

  const csv = [
    "booking_no,role,badge,name,tcole_public_guid,filled_by",
    ...entries.map((entry, index) =>
      [
        entry.booking,
        entry.role,
        entry.badge,
        entry.name ?? "",
        links[index]!.tcolePublicGuid ?? "",
        links[index]!.filledBy ?? "",
      ]
        .map(csvField)
        .join(","),
    ),
  ];
  return {
    result: { links, badgeNumbers },
    files: [
      { name: TCOLE_ID_FILE, content: `${csv.join("\n")}\n` },
      {
        name: BADGE_REPORT_FILE,
        content: `${JSON.stringify(report, null, 2)}\n`,
      },
    ],
  };
}
