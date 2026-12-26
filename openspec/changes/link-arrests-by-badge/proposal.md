## Why

Irving's arrest file gives the arresting officer twice on every row: a badge number (`Arr_Officer_Badge`) and a name (`Arrest_Officer_Name`). Intake links arrests by the name only. Two names can then land on one officer: "ARTURO TORRES" (badge 1257) and "ARTURO L TORRES" (badge 1268) are both linked to Arturo L Torres, and the officer named Arturo Torres has no arrests. The owner called this "bad" on 2026-12-24 and asked for "some way to detect when this happens".

Owner decisions, 2026-12-26:

- "use the badge list to link officers".
- Card answer "Automatic, plus your fills": "Intake sets the badge on an officer when the name on that badge matches exactly one Irving officer. For the blank ones, you fill the PID in the spreadsheet and intake imports your rows as manual records. Arrests then link by badge first, by name only when a badge has no officer."
- "I think that needs to come out of irvingtx source in some way - the file needs to be part of an acquire,etc - everything follows the same workflow".
- "it can be input, but the first version can and should be derrived from the existing doc - adding more can be done via cache and the cli, right? the matching going forward needs to be by source id, not name - only the initial matching is by name".

The last decision replaces two parts of the card answer: the spreadsheet of fills (the owner adds through the cache and the CLI) and the fall back to the name (an arrest is linked by badge only).

## What Changes

- The badge number is the Irving source's own ID for an officer. Intake keeps which `agency_personnel` row a badge names in the source-name mapping of the namespace `gov/irvingtx/arrests`, where every other source ID is kept. Once a badge is mapped, it never moves.
- `data acquire gov/irvingtx/arrests` writes the badge list: each badge of the `Arrest Data` sheet with the officer names written beside it and the number of rows for each name.
- `data transform gov/irvingtx/arrests` links each arrest by its badge. A badge that is already mapped is used as it is, and no name is read. A badge that is not mapped is matched once, by the names on the badge list, with the rule of design decision 3. A badge that gets no officer is tried again on the next run; nothing is saved for it.
- **BREAKING:** the Irving source no longer calls `resolvePersonnel`. An arrest whose badge has no officer has no officer link, whatever its name. The saved name matches of `gov/irvingtx/arrests` are no longer read (design decision 6).
- The owner adds or corrects a badge with a cache command (design decision 5). `cache set` cannot do it; the design says why.
- Annotations, one for each agency with a count: arrests whose badge is not linked (the existing `arrest_officer_not_matched`), badge numbers with no officer, and arrests whose badge and name point to two different officers.
- A report in the source's state folder lists every badge with its names, its rows and what became of it, and every officer who holds more than one badge.
- Assisting, transporting and booking officers are not linked. They stay as text on `arrest`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `arrest-records` (added by `import-arrest-records`, not yet archived): officer links are made by badge; two new agency annotations; the badge report.

## Impact

- **Supabase migrations:** none, unless the owner chooses to store the badge on `agency_personnel` as well (open question 1).
- **Intake sources:** `sources/gov/irvingtx/arrests/` (`acquire.ts`, `arrest.ts`, `transform.ts`, `records.ts`, README). A new `data acquire gov/irvingtx/arrests` is needed: the normalized booking gains the badge, and an older normalized file is rejected.
- **Shared code:** one new method of the transform data context in `src/cli/transform/personnel-resolver.ts` and `source-transform.ts`; the exact-name comparison in `src/shared/names/`; one new option of a `cache` command in `src/cli/cache/index.ts` (open question 6).
- **Generated types:** none.
- **Data reset:** none. The arrest tables are empty: the first import of the Irving workbook has not run. This change must be built before that import, so that no link row gets a new ID later.
- **Production migration plan:** none of its own. The links reach production with the first arrest import of `import-arrest-records`.
- **Downstream contract (website, cross-repo note):** none. The website reads the same views and annotations. Two annotation codes are new; the site shows a finding's stored message and does not read codes.
- **Related changes:** `import-arrest-records` design D2 and its requirement "Resolved officers are recorded links" are rewritten to match (task 1.2). `shared-officer-matching` decision 19 loses its Irving row, and its "Later" item "Irving: arrest records that identify the officer, so that no name is looked up" is done by this change (task 1.3).
- **ADR:** ADR 0051 gets the badge link. ADR 0023 gets the new data context method.
