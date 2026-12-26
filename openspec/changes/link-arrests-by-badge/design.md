## Context

The source `gov/irvingtx/arrests` reads the workbook `arrests.xlsx`. Its `Arrest Data` sheet has 41,757 rows for 41,211 bookings. Each row gives the arresting officer twice: `Arr_Officer_Badge` (column D) and `Arrest_Officer_Name` (column E, written "LAST,FIRST"). No row has a blank badge or a blank name. The rows of one booking never disagree on either; the transform stops if they do (`records.ts:bookingValues`).

Today the transform sends each distinct name to `resolvePersonnel`, with the agency's ID as the record and no date (`shared-officer-matching` decision 19). A match is saved by source, record and text, and is never made again (decision 25). The badge is stored on the arrest (`arrest.arr_officer_badge`) and used for nothing.

How a source names a record of another source: intake keeps a source-name mapping for each namespace (`SourceNameToCanonicalId`, in `state/intake/namespaces/<namespace>/`). It maps the source's own ID of a record to the record's canonical ID. `resolvePersonnel` returns such an ID for the matched `agency_personnel` row (`sourceIdFor`; ADR 0023), and `data generate` resolves it. A mapping is written once and is kept through a reset.

### Owner decisions

- 2026-11-22: "agency_personnel.badge_number is the current badge - historical badge numbers are not needed yet".
- 2026-12-20, 2026-12-24: a match is saved and "once matched, it should never move". "I never said, including "no officer found" - only matches stay fixed".
- 2026-12-24, on the merged Arturo Torres profile: "this is bad and needs a manual fix - it also needs some way to detect when this happens".
- 2026-12-24, asked how a manual correction tells the matcher which officer a source name belongs to: "right now, its not. I will do this in the future if I have a concrete example". Arturo Torres is that example.
- 2026-12-26: "use the badge list to link officers".
- 2026-12-26, card answer "Automatic, plus your fills": "Intake sets the badge on an officer when the name on that badge matches exactly one Irving officer. For the blank ones, you fill the PID in the spreadsheet and intake imports your rows as manual records. Arrests then link by badge first, by name only when a badge has no officer."
- 2026-12-26: "I think that needs to come out of irvingtx source in some way - the file needs to be part of an acquire,etc - everything follows the same workflow".
- 2026-12-26: "it can be input, but the first version can and should be derrived from the existing doc - adding more can be done via cache and the cli, right? the matching going forward needs to be by source id, not name - only the initial matching is by name".
- Standing rules: an officer lookup always includes the agency; data changes only through the intake CLI; workspace state is never edited by hand; no database row ID in code or config; the site is a view of the database; an arrest finding is one annotation for each agency with a count; no backward compatibility.

The last 2026-12-26 decision is the latest. It replaces two parts of the card answer: the spreadsheet of fills, and the fall back to the name.

### Measured

Measured on 2026-12-26 on columns D and E of the acquired workbook, against the 496 people of the Irving PD TCOLE roster. A throwaway script made these counts with its own reading of names. Task 2.1 repeats them with intake's code before anything is imported. Counts are `Arrest Data` rows, not bookings.

- 459 badges, 619 names, 682 pairs of a badge and a name. 86 badges have more than one name. 58 names have more than one badge. 226 pairs are on one row only. 30 badges have a letter, such as `C2321`.
- With the assisting and transporting columns added, the coordinator counted 757 pairs, 492 badges and 669 names.
- Badge 1266 has "DERONCEY,MATHEW" on 280 rows and "WAGNER,ANIBAL" on 1 row. The roster has Matthew R DeRoncey and Anibal J Wagner. Only "WAGNER,ANIBAL" is a roster name letter for letter.
- Badge 1257 has only "TORRES,ARTURO" (127 rows). Badge 1268 has only "TORRES,ARTURO L" (221 rows). The roster has Arturo Torres (TCOLE `PUBLIC_GUID` 1609464) and Arturo L Torres (1551153).
- Badge 1020 has only "STUMP,DAVID" (33 rows). The roster has only Kenneth D Stump (1342670).
- 40 badges have names of two different roster officers. On each, one officer has from 6 to 645 rows and the other has 1 or 2.

Outcome of the rule of decision 3, with the options marked Recommended:

| Result                                                | Badges | Rows   |
| ----------------------------------------------------- | ------ | ------ |
| The badge gets an officer                             | 320    | 34,559 |
| No name on the badge is one roster officer            | 131    | 6,048  |
| Names of one officer are on half of the rows or fewer | 8      | 1,150  |

The 320 badges go to 317 officers. Two officers get a second badge, each from a single row. On the 320 badges, 46 rows carry the name of one other roster officer, and 38 rows carry a name that is no single roster officer. Of the 139 badges with no officer, 65 are on 20 rows or more and 25 are on one row.

Today the name matcher links 34,622 of 41,211 bookings to 330 officers.

## Goals / Non-Goals

**Goals:**

- Link each Irving arrest to the officer its badge names.
- Match a badge to an officer once. Never move it.
- Let the owner add a badge through the cache and the CLI.
- Show the owner every badge with no officer, and every case of two badges on one officer.

**Non-Goals:**

- Other agencies. Nothing is built for a source other than `gov/irvingtx/arrests`.
- Linking assisting, transporting or booking officers (decision 9).
- A command that changes a badge that is already mapped, or a saved name match. The owner deferred it on 2026-12-24.
- Badge history with dates.
- Any change to `resolvePersonnel`, its rules or the saved matches of other sources.
- Showing badge numbers on the website.

## Decisions

The spec and the tasks are written for the options marked Recommended under Open Questions. An owner answer for another option changes them before approval. The requirements of the spec replace the requirement "Resolved officers are recorded links" of `import-arrest-records` and the counting rule of its requirement "Arrests without an identified officer are annotated" (task 1.2).

### 1. The badge is the source's own ID of the officer

In the namespace `gov/irvingtx/arrests`, the badge as the source wrote it (`clean()` of `Arr_Officer_Badge`, such as `1257` or `C2321`) is a source ID of kind `AgencyPersonnel`. The source-name mapping of that namespace maps it to the canonical ID of one Irving `agency_personnel` row. That mapping is the one place where intake records which officer a badge names.

- It is what the owner asked for: "the matching going forward needs to be by source id, not name".
- It is where every other source ID is kept (`AGENTS.md`, Stable IDs).
- It never moves. A mapped source ID is returned as it is, and `cache canonical-id` refuses to map it to another row.
- It is kept through a reset, so a reset links the same arrests to the same officers.
- Two badges can name one row. One badge names one row only.

The database holds the result: one `arrest_agency_personnel` row for each linked arrest, and the badge on `arrest.arr_officer_badge`. Whether `agency_personnel.badge_number` is filled too is open question 1.

### 2. Acquire writes the badge list

`data acquire gov/irvingtx/arrests` writes `<sourceDir>/arrest-officer-badges.json`: one entry for each distinct `Arr_Officer_Badge`, with each `Arrest_Officer_Name` written beside it on any row, as the source wrote it, and the number of `Arrest Data` rows for that name. This is the list the owner asked for, made by the source's own acquire.

- Only columns D and E count. Only the arresting officer is linked (decision 9), so a badge that is only in the assisting, transporting or booking columns needs no officer.
- The normalized booking gains the badge. `arrest.ts:parseNormalizedArrest` is strict, so an older normalized file is rejected, and a new acquire is needed.
- Acquire matches nothing.

### 3. The first match of a badge, by name, once

The transform gives the data context every badge of the list with its names and row counts. The data context does the matching; the source has no matching rule of its own (`shared-officer-matching`, "One matcher for every source"). The new method is `resolvePersonnelBySourceId`: for an agency, a source ID and the names written beside it, it returns the source's own ID of the `agency_personnel` row, or no officer.

For each badge, in this order:

1. **Already mapped.** The mapped row is returned. No name is read and the roster is not compared. The row must be at the agency given; if it is at another agency, the transform stops and names the badge.
2. **Not mapped.** Each name on the badge is compared with the officers of the agency given, and of no other agency:
   - The name is read as "LAST,FIRST MIDDLE", with a suffix as `resolvePersonnel` reads one. A name with no comma is no officer.
   - The first name and the last name must be the same as the officer's stored names. Capitals, accents and punctuation do not count, and spaces and hyphens in a last name do not count. No short name, no initial and no other variant fits: "MATHEW" is not Matthew, and "DAVID" is not Kenneth D.
   - What happens when several officers have that first and last name waits for open question 2.
   - A name is the name of an officer when exactly one officer is left.
3. **The officer of the badge.** Which names decide waits for open question 3. With the option marked Recommended: the badge gets an officer when the names of that one officer are on more than half of the badge's rows.
4. **The row.** When the person has several `agency_personnel` rows at the agency, the row is the one `shared-officer-matching` decision 16 gives with no date: the row that started last. This is what the arrest link uses today. Open question 7 of `import-arrest-records` (the arrest date) stays open there.
5. **Saved or not.** A badge that gets an officer is mapped, and step 1 answers on every later run. A badge that gets no officer saves nothing and is tried again on the next run (owner, 2026-12-24: only matches stay fixed).

The returned ID is the row's source ID in the namespace as `sourceIdFor` gives it today, so the record names of officers who are already linked do not change. The badge is a second source ID of the same row.

Examples, with the options marked Recommended:

| Badge | Names and rows                           | Result                                     |
| ----- | ---------------------------------------- | ------------------------------------------ |
| 1257  | "TORRES,ARTURO" 127                      | Arturo Torres                              |
| 1268  | "TORRES,ARTURO L" 221                    | Arturo L Torres                            |
| 1020  | "STUMP,DAVID" 33                         | No officer. The owner adds it (decision 5) |
| 1266  | "DERONCEY,MATHEW" 280, "WAGNER,ANIBAL" 1 | No officer. The owner adds it              |

### 4. An arrest is linked by its badge only

For each booking, the transform looks up the booking's badge in the results of decision 3. When the badge has an officer, it emits one `ArrestAgencyPersonnel` record: the arrest, the officer's `agency_personnel` row, and `source_officer_name` as the source wrote it. When the badge has no officer, it emits none. The name is never used to link an arrest (owner, 2026-12-26: "the matching going forward needs to be by source id, not name").

- The source no longer calls `resolvePersonnel`.
- A booking has one arresting badge, so it has at most one link.
- `ArrestProfiles`, which the source produces until task 4.2 of `import-arrest-records`, are built from the same links.
- A row whose name is another roster officer than the badge's officer (46 rows) waits for open question 4.

### 5. The owner adds a badge through the cache and the CLI

Checked in `src/cli/cache/index.ts`, `src/shared/io/property-corrections.ts` and `src/cli/import/artifacts/` on 2026-12-26, for "badge 1020 at Irving PD is the officer with TCOLE `PUBLIC_GUID` 1342670":

| Command                                                               | What it can express                                                                                                                                                                                                                                                                                                                                | When it is read                                                                       | Public annotation                                                                                             | Links Irving arrests                                                                    |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `cache set <namespace> <kind> <source-id> <property> <value>`         | A value for one property of one record that a source emits. `cache set gov/texas/tcole AgencyPersonnel '<TCOLE key>' badge_number 1020 --message "..."` puts 1020 in `agency_personnel.badge_number` of that row. The TCOLE key of the row is `PUBLIC_GUID\|DEPARTMENT_NUMBER\|APPOINTMENT\|LICENSE\|ST_DATE\|END_DATE`.                           | `data generate gov/texas/tcole`. Its help says: "transforms do not read corrections". | Yes: a `correction` on that `agency_personnel` row, with the message, the field `badge_number` and the value. | No. The link is made in the transform, which reads no correction and no `badge_number`. |
| `cache canonical-id <namespace> <kind> <source-id> <canonical-id>`    | Maps a source ID to a record another source made. `cache canonical-id gov/irvingtx/arrests AgencyPersonnel 1020 <agency_personnel ID> --evidence "..."` maps badge 1020 to that row. It needs the row's database ID, not the TCOLE ID. It refuses when the row already has a source ID in the namespace, which the 330 officers linked today have. | At once: it writes the mapping.                                                       | None. The mapping record keeps the evidence text and the command ID.                                          | Not today: the transform links by name. Yes with this change (decision 3, step 1).      |
| `cache alias <namespace> <kind> <new-source-id> <existing-source-id>` | Gives a record a second source ID. `cache alias gov/irvingtx/arrests AgencyPersonnel 1020 <existing source ID> --evidence "..."` works for a row that already has a source ID in the namespace. That ID is one intake made up, which the owner does not know.                                                                                      | At once.                                                                              | None.                                                                                                         | As `cache canonical-id`.                                                                |
| A manual record (`data acquire org/policeconduct/manual`)             | Nothing for a badge today. `AgencyPersonnel` is not a handled kind, and the manual transform writes no partial update.                                                                                                                                                                                                                             |                                                                                       |                                                                                                               | No.                                                                                     |

So the cache holds the right place for a badge (the source-name mapping), and `cache canonical-id` writes it today. What is missing is a way to name the officer by a TCOLE ID. Which form the command takes is open question 6. With the option marked Recommended, the owner's command for badge 1020 is:

```bash
npm run cli -- cache alias gov/irvingtx/arrests AgencyPersonnel 1020 \
  '1342670|<DEPARTMENT_NUMBER>|<APPOINTMENT>|<LICENSE>|2008-01-28|' \
  --existing-namespace gov/texas/tcole \
  --evidence "arrests.xlsx: STUMP,DAVID with badge 1020 on 33 arrest rows; TCOLE lists Kenneth D Stump"
```

- The command changes no database row. The next `data transform gov/irvingtx/arrests` links the badge's arrests; `data generate` and `data up` load them.
- A badge that is already mapped cannot be given to another officer. The command refuses, as `cache alias` and `cache canonical-id` do today. A command that changes a mapped badge is not built (Non-Goals).
- An owner addition publishes no annotation. The mapping record holds who ran which command and the evidence text.

### 6. The saved name matches of this source

The source no longer calls `resolvePersonnel`, so its saved name matches are not read. Nothing deletes or changes them: they stay in the call cache of `gov/irvingtx/arrests`. No saved match moves. What changes is that this source stops using them.

The effect on the site, against today's `arrest_profile` rows: the 127 arrests under "ARTURO TORRES" go from Arturo L Torres to Arturo Torres. An officer who is linked today only because a name variant fitted, such as a short first name, loses those arrests until the owner adds the badge. Task 2.2 lists every such difference for the owner before anything is imported.

Whether the saved name matches are used for the first match of a badge instead is open question 5.

### 7. Annotations

One annotation for each agency with a count, reported as the four arrest findings are (`import-arrest-records` D3: a partial update of the agency by selector, the count as the finding's `value`, no annotation for a count of zero).

| Code                                       | Counts                                                                                                                | Message                                                                                                                                                                                                              |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `arrest_officer_not_matched` (existing)    | Bookings whose badge has no officer                                                                                   | Unchanged: "The records for 12 of this agency's arrests name an arresting officer who is not matched to an officer on this agency's roster."                                                                         |
| `arrest_officer_not_identified` (existing) | Bookings with no badge and no name. A booking with a name and no badge is counted under `arrest_officer_not_matched`. | Unchanged                                                                                                                                                                                                            |
| `arrest_badge_without_officer` (new)       | Badge numbers with no officer                                                                                         | "39 badge numbers in this agency's arrest records are not linked to an officer."                                                                                                                                     |
| `arrest_badge_and_name_differ` (new)       | Bookings whose badge has an officer and whose name is another roster officer                                          | "In 46 of this agency's arrest records, the badge number and the officer's name point to two different officers. Each arrest is linked to the officer with that badge." The second sentence follows open question 4. |

### 8. How the owner sees two names on one officer

The owner asked on 2026-12-24 for "some way to detect when this happens": two source names on one officer while another officer fits one of them. The badge shows it directly. The transform writes `<state>/arrest-badge-report.json` and logs its totals:

- every badge, with its names and row counts, whether it has an officer, and whether this run mapped it or an earlier run or the owner did;
- for a badge with no officer, how many of its names are one roster officer, several, or none, so the owner knows what to add;
- every officer who holds more than one badge, with the badges and their rows. Arturo L Torres with badges 1257 and 1268 would be on this list;
- every pair of a badge and a name counted in `arrest_badge_and_name_differ`.

The report names an officer by the source's own ID only, as the data context allows (ADR 0023). It holds officer names from the workbook, which are public, and no arrestee data.

Nothing stops the transform for these. They are counts and a list for a person.

### 9. Assisting, transporting and booking officers are not linked

`arrest_agency_personnel` is "one row per resolved arresting officer of a booking" (`import-arrest-records` D1) and has no column for an officer's part in the arrest. The assisting and transporting columns hold text such as "STUMP,DAVID #1020" and also "ATF-JENTRY YOST #5758 #X" and "AGENT MILLER". The booking column holds a badge with no name. They stay as text on `arrest` (`assisting_officers`, `transporting_officers`, `booking_officer`). Linking them needs a new column and a new decision; it is not part of this change.

### 10. What does not change

- `resolvePersonnel`, its rules and the saved matches of every other source.
- The arrest tables and views of `import-arrest-records`.
- `agency_personnel.employee_number` and the roster request to Irving.

## Risks / Trade-offs

- [A badge mapped to the wrong officer stays] → No command changes a mapped badge. Task 2.1 runs the transform on a throwaway copy of the workspace (`shared-officer-matching` decision 25) and the owner reads the report before the real run writes any mapping.
- [Fewer arrests linked than today until the owner adds badges] → 139 badges and 7,198 rows have no officer after the first match, against 6,589 bookings with no officer today. 65 of those badges are on 20 rows or more. The report lists the badges with the most rows first.
- [A badge reused by a second officer] → The mapping has no dates. All arrests of the badge go to the first officer. The report shows a badge with two names; a dated mapping is a later change.
- [A person with two `agency_personnel` rows at Irving] → All arrests of the badge are linked to the row that started last, as today.
- [The first import runs before this change] → Link records would be named by the name match and get new IDs afterwards. This change is built first (task 5.1).
- [The report cannot show TCOLE IDs] → A source sees only its own IDs. The owner looks up the officer in the TCOLE roster.
- [The exact-name rule is a second name rule beside `resolvePersonnel`] → It is in shared code, used only for the first match of a source ID, and is the rule of the owner's card: "the name on that badge matches exactly one Irving officer".

## Migration Plan

1. Build the change. No migration.
2. Owner: `data acquire gov/irvingtx/arrests`.
3. `data transform gov/irvingtx/arrests` on a throwaway copy of the workspace. The owner reads the report and the comparison with today's links.
4. Owner: `data transform gov/irvingtx/arrests` on the workspace, the cache commands for the badges to add, the transform again, then `data generate gov/irvingtx/arrests` and `data up`.

Rollback: revert the change. Mapped badges stay in the workspace and are not read.

## Open Questions

Each has one option marked Recommended. None is decided.

1. **Is the badge also stored on the officer in the database?** The card answer of 2026-12-26 says "Intake sets the badge on an officer". The accepted text of `import-arrest-records` says only a roster fills `agency_personnel.badge_number` and "Intake SHALL NOT infer a number".
   - **Not stored (Recommended).** The mapping links the arrests. The badge is on each arrest. Example: Arturo Torres has 127 linked arrests, each with `arr_officer_badge` 1257; his `badge_number` stays empty until Irving's roster arrives.
   - **Stored in `agency_personnel.badge_number`.** One badge for each row, the current one (owner, 2026-11-22). Example: Arturo Torres's row holds 1257. It needs a rule for an officer with two badges, and a partial update by source ID, which the import does not have today.
   - **A new table with every badge of an officer.** Example: an officer with badges 1209 and C2321 has two rows. It needs a migration and a new record kind.
2. **Several officers have the first and last name on a badge. Which one is it?** Irving has Arturo Torres and Arturo L Torres.
   - **None.** The badge waits for the owner. Example: badges 1257 and 1268 both get no officer. 4 badges and 356 rows.
   - **The middle name decides (Recommended).** A middle initial in the file must fit the officer's. A name with no middle name is the officer with no middle name, when there is exactly one. Example: "TORRES,ARTURO L" is Arturo L Torres and "TORRES,ARTURO" is Arturo Torres. 1 badge and 1 row are left.
3. **A badge has several names. Which names decide its officer?** Badge 1266 has "DERONCEY,MATHEW" on 280 rows, which is no roster name, and "WAGNER,ANIBAL" on 1 row, which is.
   - **Any name that is one officer.** The card's words, read letter by letter. Example: badge 1266 goes to Anibal Wagner, with 281 arrests. 22 badges and 3,652 rows are like this.
   - **Every name must be the same officer.** Example: badge 1266 gets no officer; so does a badge with 398 rows of one officer and 1 row of another. 265 badges and 25,329 rows get an officer.
   - **The officer whose names are on more than half of the badge's rows (Recommended).** Example: badge 1266 gets no officer; the badge with 398 rows and 1 row goes to the officer with 398. 320 badges and 34,559 rows get an officer.
4. **A row has the badge of one officer and the name of another. Who is linked?** 46 rows. Example: one row has badge 1177, which is another officer's badge, and the name "DERONCEY,MATHEW", who is on 280 rows with badge 1266.
   - **The officer with the badge (Recommended).** The owner's rule: by source ID, not name. The row is counted in the annotation `arrest_badge_and_name_differ`.
   - **Nobody.** The arrest has no officer link and is counted in `arrest_officer_not_matched` and in `arrest_badge_and_name_differ`.
5. **What becomes of today's saved name matches for Irving?** Today "ARTURO TORRES" is saved on Arturo L Torres.
   - **Not used (Recommended).** A badge's first match uses only the exact-name rule. Example: badge 1257 goes to Arturo Torres. An officer linked today through a short first name has no arrests until the owner adds the badge.
   - **Used first.** A badge whose name has a saved match gets that officer. Example: badge 1257 goes to Arturo L Torres, as today, and cannot be moved afterwards.
   - **Used only when the exact-name rule finds no officer.** Example: badge 1257 goes to Arturo Torres; a badge under a short first name keeps today's officer. A wrong saved match can still reach a badge this way.
6. **How does the owner name the officer when adding a badge?**
   - **By the database ID of the row.** Today's `cache canonical-id`, no code change. Example: `cache canonical-id gov/irvingtx/arrests AgencyPersonnel 1020 <agency_personnel ID> --evidence "..."`. The owner reads the ID with a read-only query. It fails for an officer who already has arrests linked.
   - **By the TCOLE key of the row (Recommended).** A new option `--existing-namespace` of `cache alias`. Example: the command in decision 5. It names the exact row and reads no database.
   - **By the TCOLE `PUBLIC_GUID` and the department number.** A new option of `cache canonical-id`. Example: `cache canonical-id gov/irvingtx/arrests AgencyPersonnel 1020 --personnel gov/texas/tcole 1342670 --agency gov/texas/tcole <DEPARTMENT_NUMBER> --evidence "..."`. Less to type. The command must read the database and pick the row that started last.
