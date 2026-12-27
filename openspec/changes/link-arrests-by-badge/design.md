## Decisions made by the owner

All on 2026-12-26 unless a date is given.

- "use the badge list to link officers".
- The badge list comes from Irving's own file: "I think that needs to come out of irvingtx source in some way - the file needs to be part of an acquire,etc - everything follows the same workflow". "it can be input, but the first version can and should be derrived from the existing doc - adding more can be done via cache and the cli, right? the matching going forward needs to be by source id, not name - only the initial matching is by name".
- The badge is stored on the officer: "show the badge on the officer in the database".
- The owner adds a badge with a cache command: "there is already a way to cache a property for a record". The later direction below asks for an ID link in the cache; `cache set ... badge_number` cannot make one (decision 6, open question 1).
- The order: "going forward, arrests can match on badge number, TCOLE ID, employee id, and then name, in that order".
- More officers than the arresting one: "it should include linking N officers with various roles like arresting, assisting, et al".
- One holder of a badge at a time: "I assume badge numbers can be reissued but only one is active at a time - in this case, does the data support that? if not, if they have overlapping service time for example, they don't set wagners badge number since it is only one instance". Asked "A badge has one holder at a time. A name that appears on a badge only inside another name's period (Wagner's 1 row on badge 1266) does not set the badge. The holder is the name whose rows cover the period.", the owner chose "Yes, that rule". The text of that option: "Stray rows inside another name's period never set a badge. For badge 1266 the holder is DERONCEY,MATHEW; since that spelling is not on the roster, the badge waits for you to add it by command." The owner did not choose the option that added an annotation counting rows where the badge and the name point to different officers. This change adds no such annotation.
- A name on a badge that is no roster name, on badge 1249 ("HOPSON,SABINE", then "BROWN,SABINE", then "FOUST,SABINE"; only "FOUST,SABINE" is a roster name): "Sabine may have started after the data from TCOLE was sent, I suspect that is the issue and will continue to happen. Since there is no name to match it to, what do you think you should do?"
- An officer seen with more than one badge (Dylan L Lecroy: 1209 on 798 entries, C2321 and C2038 on 1 each; Clay S Nash: 470 from 2020-07 to 2023-02 and R470 from 2021-12 to 2025-08): "how the fuck would I know which one is correct? 1289 matches the badge number pattern - I have no idea about C or R prefixes I will have to send that to Irving - same for sabine - so now I need one more bit of output from this task - a data request to Irving PD asking about every single data error in the arrest or other data supplied by irving pd so these issues can be resolved by them"
- What follows from the two answers above is the main session's reading, not an owner quote. Intake does not decide a case the file cannot settle. A badge is set from the file only in the plain case (decision 4, step 5). Every other case, badge 1249 included ("same for sabine"), is a question for Irving PD: it goes on a list (decision 8) that is added to the owner's request to Irving, and the owner enters Irving's answer by command or in the badge list file (decision 6). Intake gives a letter at the start of a badge value (`C`, `R`, `M`, `X`) no meaning.
- Two officers with one first and last name: "middle initial decides, but also are you 100% sure that they are two different people? they sound like the same person and the records use middle initial inconsistently". They are two people (Measured).
- The first match of a badge by name, from the card answer "Automatic, plus your fills": "Intake sets the badge on an officer when the name on that badge matches exactly one Irving officer."
- 2026-11-22: "agency_personnel.badge_number is the current badge - historical badge numbers are not needed yet".
- 2026-12-20, 2026-12-24: a name match is saved and "once matched, it should never move". "I never said, including "no officer found" - only matches stay fixed".
- 2026-12-24, on the merged Arturo Torres profile: "this is bad and needs a manual fix - it also needs some way to detect when this happens".
- An arrest was linked by name, and later the owner sets the badge and it names another officer (the 1 arrest with badge 1266 and the name "WAGNER,ANIBAL"): "not worth thinking about this right now - unlikely to ever happen". This change has no rule and no code for that case (Non-Goals).
- The badge is today's bridge, not the lasting link: "whoa, linking by badge all we can do today - but that is not the long term path -- there needs to a an id linking them together in the future - so update the cache now, and maybe insert TCOLE ids into the spreadsheet now so it continues to work - but going forward the source will match by the earlier described algorithm".
- What follows from that answer is the main session's reading, not an owner quote:
  1. The badge is the only bridge today. The lasting link is an ID link between Irving's officer and our officer record. It is held in intake's cache, the store that a reset keeps, and the officer is named by TCOLE ID (`PUBLIC_GUID`), not by name.
  2. Now, in this change: the first badge list is derived from Irving's file, and each badge of the plain case carries the officer's TCOLE ID; that result is written to the cache now, so that no later run derives it again by name; the badge list with its TCOLE ID column is a file of the source's own workflow and can also be an input, where the owner or Irving fills the TCOLE ID of a badge that waits ("so it continues to work"). Adding a badge still goes through the cache and the CLI.
  3. Going forward the source matches in the stated order: badge number, TCOLE ID, employee ID, name. When Irving supplies an officer ID (an employee number, or a roster that ties a badge to a state ID), the ID step takes over with no new design.
  4. The badge is still stored on the officer's `agency_personnel` row, to be shown ("show the badge on the officer in the database").
- Standing rules: an officer lookup always includes the agency; data changes only through the intake CLI; workspace state is never edited by hand; no database row ID in code or config; the site is a view of the database; an arrest finding is one annotation for each agency with a count; no backward compatibility.

The order ruling is the latest. Where it differs from "by source id, not name", the order stands: the name is still used, last.

## Open questions

For the owner: one. It has an Irving example and one option marked Recommended. It is not decided. The spec and the tasks are written for the Recommended option; another answer changes them before approval. The options are under Open Questions at the end.

1. To add one badge by command, does `cache alias` get one new option? Badge 1020 for Kenneth D Stump (TCOLE `PUBLIC_GUID` 1342670).

## Context

The source `gov/irvingtx/arrests` reads the workbook `arrests.xlsx`. Its `Arrest Data` sheet has 41,757 rows for 41,211 bookings. Each row names up to four officers:

| Column                                         | Holds                                    | Example                   |
| ---------------------------------------------- | ---------------------------------------- | ------------------------- |
| D `Arr_Officer_Badge`, E `Arrest_Officer_Name` | The arresting officer: badge and name    | `1105`, "JONES,MATTHEW"   |
| N `assisting officers`                         | One assisting officer: name and badge    | "PATTERSON,KENNETH #1167" |
| O `transporting officers`                      | One transporting officer: name and badge | "JONES,MATTHEW #1105"     |
| P `booking officer`                            | The booking officer: badge only          | `1105`, `C1245`           |

Today the transform links only the arresting officer, and only by name. It sends each distinct name to `resolvePersonnel` with the agency's ID as the record and no date (`shared-officer-matching` decision 19). A match is saved by source, record and text and is never made again (decision 25). The badge is stored on the arrest (`arrest.arr_officer_badge`) and used for nothing. The other three columns are stored as text on `arrest` (`assisting_officers`, `transporting_officers`, `booking_officer`).

By name only, two names land on one officer: "ARTURO TORRES" (badge 1257) and "ARTURO L TORRES" (badge 1268) are both linked to Arturo L Torres, and Arturo Torres has no arrests.

Intake's cache already holds ID links. The source-name mapping (the `SourceNameToCanonicalId` ledger, ADR 0008) maps a namespace, a record kind and a source name to one record. It is in the workspace under `state/intake/namespaces/<namespace>/<Kind>/`, and `data reset` keeps it (README: "Reset preserves acquired files, canonical identity mappings, slug caches, and durable manual records"). Two commands write it: `cache alias <namespace> <kind> <new-source-id> <existing-source-id>`, where both names are in one namespace, and `cache canonical-id <namespace> <kind> <source-id> <canonical-id>`, where the owner types a canonical ID. The name matcher writes it too, when it gives a source its own ID for a matched officer (ADR 0023). In `gov/texas/tcole` the source name of a `Personnel` record is the officer's `PUBLIC_GUID`, and the source name of an `AgencyPersonnel` record starts with it.

`agency_personnel.badge_number` exists (`text null`) and is empty for Irving. The transform data context already reads Irving's `agency_personnel` rows from the database (`src/cli/transform/personnel-resolver.ts`).

The arrest tables are empty. The first import of the workbook has not run.

### Measured

Measured on 2026-12-26 on the acquired workbook, against the 496 people of the Irving PD TCOLE roster, with throwaway scripts. The roster is the one in the local database on that day: the `gov/texas/tcole` acquire of 2026-08-25 (workspace folder `command/2026-08-25T22-25-07-031Z-z8jcofzm0onuzg52b3dmsifz/gov/texas/tcole/output`), transformed on 2026-12-23. Task 2.1 repeats every count with intake's code before anything is imported, and compares them with "Expected numbers of the practice run" below.

The four columns:

- D, E and P are filled on every row. N has a value on 10,427 bookings and O on 23,143.
- N and O hold one officer in a cell, written "NAME #BADGE". No cell holds two officers, and no cell has a separator (`;`, `/`, `&`, "AND", a line break). Two cells have two `#`: "ATF-JENTRY YOST #5758 #X" and "ATF-GILBERTO NIEVES #7052 #X". Each is one outside agent, with the agent's own number and then the badge `X`.
- The rows of one booking never disagree on D, E, N, O or P.
- The same officer is written in different ways: "MALONE,KARLI" in E and "MALONE, KARLI #1277" in N.
- Values that are no Irving roster officer: the badge `X` and badges that start with `X` (222 arresting rows; "AGENT MILLER #X", "ELLISON FBI #X8313", "VALENTINE 11152 (DALLAS PD) #X"); badges that start with `M` (924 arresting rows, 908 booking rows) or `C` (7 arresting rows, 4,451 booking rows).
- On 37,753 bookings one badge is in more than one of the four columns. On 16,126 it is the arresting, transporting and booking officer.

Badges with more than one name, for the owner's question "does the data support that?". Measured on columns D and E with dates from `Arrest_Date`. 73 badges have more than one arresting-officer name:

- 58 have one main name, and other names on 1 or 2 rows inside the main name's period. Badge 1266: "DERONCEY,MATHEW" on 280 rows from 2020-01-01 to 2026-04-25, and "WAGNER,ANIBAL" on 1 row on 2024-10-18. Wagner's own badge, 1231, has 91 rows from 2020-01-17 to 2026-04-04.
- 14 have names one after another with no overlap. In most, the first name stays and the last name changes. Badge 1249: "HOPSON,SABINE" to 2022-01, "BROWN,SABINE" to 2024-12, "FOUST,SABINE" from 2025-03. Badge 1134: "GREENE,MADDISON", then "STONE,MADDISON".
- 1 is the badge value `X`, used for outside agencies (FBI, DEA, ATF).

So the data supports one holder at a time. An earlier count gave 86 badges with more than one name. It counted two spellings of one name as two names; 73 counts them as one.

Are Arturo Torres and Arturo L Torres two people? Yes:

- TCOLE has two officers at Irving PD, both with open appointments. Arturo L Torres: `PUBLIC_GUID` 1551153, peace officer license first awarded 2016-12-02, Irving start 2019-04-11. Arturo Torres: `PUBLIC_GUID` 1609464, license 2019-05-23, Irving start 2019-05-23.
- Badge 1268 has "TORRES,ARTURO L" on all 221 rows. Badge 1257 has "TORRES,ARTURO" on all 127 rows. No row mixes them.
- Both badges are used from 2020 to 2026.
- On 2020-02-29 and on 2020-12-18 the two badges have arrests within an hour of each other at different locations.

The first derivation of a badge (decision 4), measured two ways:

| Result                                                              | Columns D and E only | With N and O |
| ------------------------------------------------------------------- | -------------------- | ------------ |
| Pairs of a badge and a name                                         | 682                  | 756          |
| Badges                                                              | 459                  | 490          |
| One holder, who is a roster officer                                 | 315                  | 331          |
| Of those: the plain case, **the badge is set**                      | 312                  | 323          |
| Of those: cells of an officer inside that officer's own other badge | 3                    | 4            |
| Of those: an officer seen with more than one badge                  | 0                    | 4            |
| One holder, who is no roster name                                   | 130                  | 145          |
| More than one holder                                                | 14                   | 14           |
| Officers who get a badge                                            | 312                  | 323          |

323 badges are set from the file by the plain case (decision 4, step 5), one for each of 323 officers. The other 167 badges of the list wait for Irving PD. This is a throwaway measurement; task 2.1 repeats it. Two earlier counts are replaced: 331, which counted every badge with one holder who is a roster officer, and 339, which also gave a badge with more than one holder to the roster officer named on it.

The 8 badges with one holder, who is a roster officer, that are not set:

- 4 are cells of an officer inside that officer's period on another badge. Dylan L Lecroy: badge 1209 in 798 cells from 2020-01-02 to 2026-04-28; C2321 in 1 cell on 2024-01-11; C2038 in 1 cell on 2024-03-12. Nicholas C Resor: 1273 in 264 cells; 542 in 1 cell on 2025-06-19. Collin N Seaton: 1229 in 297 cells; 1221 in 1 cell on 2022-04-29. Badges 1209, 1273 and 1229 are set. C2321, C2038, 542 and 1221 are not.
- 4 belong to 2 officers seen with more than one badge. Clay S Nash: 470 in 7 cells from 2020-07-26 to 2023-02-15, R470 in 6 cells from 2021-12-02 to 2025-08-01. Mark W Allen: 415 in 1 cell on 2020-09-27, R415 in 2 cells from 2021-01-17 to 2021-03-07. None of the four is set.

The 14 badges with more than one holder, with N and O. None is set:

- 5 have one roster officer among the holders. 1249: "HOPSON,SABINE", "BROWN,SABINE", then "FOUST,SABINE" (Sabine M Foust). 1134: "GREENE,MADDISON", then "STONE,MADDISON". 1274: "NISSEN,AMANDA", then "SEATON,AMANDA". 1063: "HALL,SAMUEL" in 1 cell, then "HALL,SAMUEL D". 1426: "CASTANEDA,CRYSTAL" from 2024-12-26 to 2026-02-27, then "RIVAS,CRYSTAL" from 2026-03-01, which is no roster name.
- 3 have two roster officers in turn. 1360: "GANNAM,ANDREW" in 1 cell on 2022-06-19, then "MITCHELL,JAYSON" in 479 cells from 2022-06-22. 1384: "VIDAURRI,BETHANY" in 1 cell on 2023-04-15, then "GRIEGO,STEVEN" in 219 cells from 2023-04-17. 1107: "FRULLA,JANAYA" in 11 cells from 2020-01-17 to 2025-02-13, then "DONAHUE,LANA" in 1 cell on 2025-02-14; Lana Donahue's other badge is 1351, in 187 cells.
- 6 have no roster name among the holders: `X`, `X8313` and `X27909`, and 798, 995 and 1012.

TCOLE has Sabine M Foust (`PUBLIC_GUID` 1606587) at Irving PD since 2019-04-04. The roster has no Sabine Hopson and no Sabine Brown.

Badge values that start with a letter: the four columns hold 583 distinct badge values, and 130 start with a letter. `C`: 101 values, 90 of them only in the `booking officer` column. `X`, `XX`, `XXX` and `XP`: 19. `M`: 7. `R`: 2. `F`: 1. 40 of them are on the badge list. None is the plain case, so none is set.

No badge has two names with the same period. An earlier count of the pairs with N and O gave 757 pairs and 492 badges. Which count is right is not known. Task 2.1 settles it before the practice run, by the method under "Expected numbers of the practice run", and the settled numbers are recorded there.

Bookings whose badge then has an officer, with N and O used: arresting 33,445 of 41,211; assisting 8,979 of 10,427; transporting 19,586 of 23,143; booking 29,904 of 41,211. How many more the name step links is not measured. Today the name matcher links 34,622 of the 41,211 bookings to 330 officers.

Other examples:

- Badge 1020 has only "STUMP,DAVID" (33 arresting rows). The roster has only Kenneth D Stump (`PUBLIC_GUID` 1342670).
- The roster has Matthew R DeRoncey and Anibal J Wagner. "DERONCEY,MATHEW" is no roster name letter for letter.

### Expected numbers of the practice run

Task 2.1 compares the practice run with this table, number by number. The numbers are the ones measured above, with N and O used, against the roster named above (496 people). A number of the run that is not equal to its expected number stops the work (task 2.1).

| ID  | Number                                                                    | Expected |
| --- | ------------------------------------------------------------------------- | -------- |
| E1  | Pairs of a badge and a name in the badge list                             | 756      |
| E2  | Badges in the badge list                                                  | 490      |
| E3  | Badges with one holder, who is a roster officer                           | 331      |
| E4  | Badges of the plain case: links derived in the run                        | 323      |
| E5  | Officers who get a badge                                                  | 323      |
| E6  | Badges not set: cells of an officer inside that officer's own other badge | 4        |
| E7  | Badges not set: of an officer seen with more than one badge               | 4        |
| E8  | Officers seen with more than one badge left (Nash, Allen)                 | 2        |
| E9  | Badges with one holder, who is no roster name                             | 145      |
| E10 | Badges with more than one holder                                          | 14       |
| E11 | Of E10: one roster officer among the holders                              | 5        |
| E12 | Of E10: two roster officers in turn                                       | 3        |
| E13 | Of E10: no roster name among the holders                                  | 6        |
| E14 | Badges of the badge list with no link after the run                       | 167      |
| E15 | Bookings whose arresting badge has a link                                 | 33,445   |
| E16 | Bookings whose assisting badge has a link                                 | 8,979    |
| E17 | Bookings whose transporting badge has a link                              | 19,586   |
| E18 | Bookings whose booking badge has a link                                   | 29,904   |
| E19 | Bookings                                                                  | 41,211   |
| E20 | Bookings with an assisting officer                                        | 10,427   |
| E21 | Bookings with a transporting officer                                      | 23,143   |
| E22 | People of the Irving PD roster the run compared against                   | 496      |

E1 and E2 are not settled: one throwaway count gave 756 pairs and 490 badges, an earlier one 757 and 492. The method that settles them, before the practice run:

1. Count the rows and the distinct `badge` values of the `arrest-officer-badges.csv` that `data acquire gov/irvingtx/arrests` wrote (task 4.2).
2. Count the same two numbers from the workbook with a second script that is written from the text of decision 4 and uses none of intake's code.
3. When the two counts are equal, they are the settled E1 and E2. When they are not, the pairs that are in one count and not in the other go to the owner, and the work stops.
4. When the settled numbers are 756 and 490, the table stands. When they are not, the settled numbers and the pairs and badges that make the difference are recorded here, and the list goes to the owner before the practice run, because E3 to E18 were measured on 756 pairs. The practice run starts after the owner's answer.

Settled E1 and E2: not yet recorded.

Today's links, which task 2.2 compares with: the name matcher links 34,622 of the 41,211 bookings to 330 officers.

## Goals / Non-Goals

**Goals:**

- Hold, in intake's cache, an ID link from each Irving badge to the officer's record.
- Link each Irving arrest to its arresting, assisting, transporting and booking officers.
- Identify each of them by the owner's order: badge, TCOLE ID, employee ID, name. Always within the agency.
- Derive a badge's officer from the file once, and save the link in the cache in that run.
- Keep a badge list file with a TCOLE ID column that intake writes and that a person can fill.
- Let the owner add a badge by naming the officer with the TCOLE ID.
- Show the badge on the officer's `agency_personnel` row.
- Show the owner every badge with no officer, and list every case that waits for Irving PD.

**Non-Goals:**

- Other agencies' arrest files. Only `gov/irvingtx/arrests` changes.
- Badge history with dates (owner, 2026-11-22).
- A new cache command. One option is added to `cache alias` (open question 1).
- Any change to the rules of the name matcher or to a saved name match.
- An ID from Irving other than the badge. The file has none today. Decision 1 says where it goes when Irving supplies one.
- An arrest that was linked by name, when the owner later links the badge and the badge names another officer. Owner, 2026-12-26: "not worth thinking about this right now - unlikely to ever happen". This change does not handle the case: it has no rule and no code for it. What then happens is what intake does today: the arrest keeps its link to the officer the name gave, the next run adds a link to the officer the badge names, and the first link is not removed, because intake never deletes a record. Example: the 1 arrest with badge 1266 and the name "WAGNER,ANIBAL" is linked to Anibal J Wagner; if the owner links badge 1266 to Matthew R DeRoncey, that arrest is then linked to both.

## Decisions

### 1. One fact: the link in the cache from the badge to the officer's record

Which officer a badge names is one entry of the source-name mapping:

| Part                  | Value                                                 | Example                    |
| --------------------- | ----------------------------------------------------- | -------------------------- |
| Namespace             | `gov/irvingtx/arrests`                                |                            |
| Kind                  | `AgencyPersonnel`                                     |                            |
| Source name (the key) | `badge:` and the badge as the source wrote it         | `badge:1257`               |
| Maps to (the value)   | The officer's `agency_personnel` record at the agency | Arturo Torres's Irving row |

- This is the only record of the fact. No second list, no call result and no database column says which officer a badge names. `agency_personnel.badge_number` shows the badge and decides nothing (decision 5). The badge list file is input and output, never the fact (decision 4).
- The entry is in the workspace under `state/intake/namespaces/gov/irvingtx/arrests/AgencyPersonnel/`. `data reset` keeps it, as it keeps every source-name mapping, so a rebuilt database gets the same links and no name is read again.
- The mapping's own files hold the canonical ID of the record, as they do for every mapped record of every source. Nothing else does. No command the owner types holds a canonical ID or a database row ID, and neither does the badge list file or the badge report. A person and a file name the officer by TCOLE ID: the `PUBLIC_GUID` in the badge list file, and the officer's TCOLE source ID, which starts with the `PUBLIC_GUID`, in the owner's command (decision 6).
- A link is written in three ways: by the first derivation from the names (decision 4), from a TCOLE ID in the badge list file (decision 4), and by the owner's command (decision 6). All three write the same entry.
- The source name starts with `badge:` so that a later ID of another type cannot be read as a badge. When Irving supplies an employee number, `employee:<number>` becomes a second source name of the same record, and step 3 of the order reads it. This change does not build that.

This replaces the text of `import-arrest-records` that says only a roster fills `badge_number` and "Intake SHALL NOT infer a number" (task 1.2).

### 2. The order: badge, TCOLE ID, employee ID, name

For each officer an arrest record names, the transform asks the data context. The data context looks only at officers of the arresting agency, and uses the first step that identifies an officer:

1. **Badge.** The cache has a link for the badge as the source wrote it (decision 1), and the linked record is a row of the arresting agency.
2. **TCOLE ID**, when the source record carries one. For Irving, the badge list file carries one for a badge whose row has a `tcole_public_guid` (decision 4). The officer is the person at the arresting agency whose TCOLE roster `Personnel` record has that `PUBLIC_GUID`.
3. **Employee ID**, when the source record carries one: `agency_personnel.employee_number`.
4. **Name.** The existing shared name matching (`resolvePersonnel`), with its saved matches, unchanged: the agency is always included, a saved match never moves, and only matches are saved.

A later step is used only when no earlier step identifies an officer.

- Irving's workbook carries a badge and a name. It has no TCOLE ID and no employee number today; the employee number is expected with Irving's roster reply (`import-arrest-records` D2). The badge list file carries a TCOLE ID for a badge once a person enters one, so this change builds step 2. Step 3 has its place in the order and is built with the first source that carries an employee ID.
- A badge that step 2 identifies gets its link in the cache in that run, so the next run finds it at step 1.
- Step 2 finds the person through the source-name mapping of the `Personnel` records of `gov/texas/tcole`, whose source name is the `PUBLIC_GUID`, and then takes the person's rows at the arresting agency. The database has no column with the `PUBLIC_GUID`. The data context does this as root intake, which owns identity across sources (ADR 0015); the source reads no other namespace.
- A `PUBLIC_GUID` that names nobody with a row at the arresting agency identifies nobody.
- The booking officer has a badge only. When the badge identifies nobody, the booking officer is not linked.
- The 127 arrests with badge 1257 link to Arturo Torres once badge 1257 is linked to him. The saved name match of "ARTURO TORRES" to Arturo L Torres is not read for them, because the badge comes first. No saved name match is deleted or edited.
- A row whose badge is one officer's and whose name is another's is linked by the badge. Example: one row has badge 1177 and the name "DERONCEY,MATHEW". The arrest is linked to the officer badge 1177 is linked to.
- "DERONCEY,MATHEW" with badge 1266: the badge has no officer (decision 4), so the name step decides, as today.
- A badge has one link, so a badge never names two people.
- When a person found by TCOLE ID or by the first derivation has several `agency_personnel` rows at the agency, the link is made to the row that started last (`shared-officer-matching` decision 16).

The data context does this, not the source (`shared-officer-matching`, "One matcher for every source"). It returns the source's own ID of the `agency_personnel` row, as `resolvePersonnel` does (ADR 0023).

### 3. An arrest links any number of officers, each with a role

`arrest_agency_personnel` gains the column `role`. One row is one officer in one role on one arrest.

| `role`         | From                                       |
| -------------- | ------------------------------------------ |
| `arresting`    | `Arr_Officer_Badge`, `Arrest_Officer_Name` |
| `assisting`    | `assisting officers`                       |
| `transporting` | `transporting officers`                    |
| `booking`      | `booking officer`                          |

- `role` is `text not null` with a check constraint that limits it to these four values. It is no enum: the checked text columns of the arrest migration (`20261225010000_arrest_records.sql`) are written the same way. The words are the source's column names.
- Unique: `(arrest_id, agency_personnel_id, role)`. It replaces `(arrest_id, agency_personnel_id)`.
- An officer with two roles on one arrest has two rows. Example: on 16,126 bookings one badge is the arresting, transporting and booking officer; that officer has three rows for the arrest.
- `source_officer_name` becomes nullable. It holds the name as the source wrote it, and is empty for a booking officer, whom the source gives by badge only.
- For "PATTERSON,KENNETH #1167" the badge is `1167` and the name is "PATTERSON,KENNETH": the text after the last `#`, and the text before it.
- A new forward migration changes the table. The table is empty. Nothing keeps the old shape. The shared local database gets the migration with `npx supabase migration up`, with no reset (task 3.3).
- The source text of all four columns stays on `arrest`, as today.

### 4. Acquire writes the badge list; a badge's officer is derived from it once

`data acquire gov/irvingtx/arrests` writes `<sourceDir>/arrest-officer-badges.csv`: each badge with each name written beside it, the number of cells for that name, the first and last `Arrest_Date` of those cells, and the TCOLE ID that a person entered for the badge, when there is one. Acquire matches nothing. The file and its columns are under "The badge list file" below.

- The pairs come from columns D and E, and from N and O. The owner's own example of a pair, when asking for the list, is in the form of N and O: "STUMP,DAVID #1020". With N and O the list has 756 pairs and 490 badges, and 323 badges get an officer; without them 682, 459 and 312.
- Column P has no name, so it adds no pair.
- Two spellings that read as the same name are one name on a badge: "MALONE,KARLI" and "MALONE, KARLI".

The transform gives the list to the data context. For a badge that has no link in the cache and no TCOLE ID in the list, the data context derives the officer:

1. **Read each name** as "LAST,FIRST MIDDLE", with a suffix as `resolvePersonnel` reads one. A name with no comma is no officer.
2. **Compare it with the agency's officers, and no other agency's.** The first name and the last name must be the same as the officer's stored names. Capitals, accents and punctuation do not count; spaces and hyphens in a last name do not count. No short name, no initial and no other variant fits: "MATHEW" is not Matthew, and "DAVID" is not Kenneth D.
3. **The middle initial decides** when several officers of the agency have that first and last name (owner: "middle initial decides"). A middle initial in the source name must fit the officer's middle name. A source name with no middle name is the officer with no middle name, when there is exactly one. "TORRES,ARTURO L" is Arturo L Torres; "TORRES,ARTURO" is Arturo Torres.
4. **One holder at a time** (owner: "Yes, that rule").
   - The period of a name on a badge is from the first to the last `Arrest_Date` of the cells with that badge and that name. Both dates are part of the period. Every row has an `Arrest_Date`.
   - A name whose cells all fall inside the period of another name on that badge is not a holder. Every other name on the badge is a holder. The number of cells does not decide.
   - Two names with the same period on a badge are each inside the other's period. By the rule as written neither is a holder, and the badge gets no officer. No badge in the file is like this.
5. **Only the plain case sets a badge.** Intake does not decide a case the file cannot settle (owner, on which of an officer's badges is right: "how the fuck would I know which one is correct?"; "I will have to send that to Irving - same for sabine"). The plain case is all of:
   - The badge has exactly one holder.
   - The holder's name is the name of exactly one officer of the agency (steps 2 and 3).
   - That officer is seen with one badge. Cells of the officer inside the officer's own period on another badge do not count as a second badge, as a name inside another name's period is no holder of a badge. Dylan L Lecroy is seen with badge 1209; his 1 cell with C2321 and his 1 cell with C2038 are inside his period on 1209. When more than one badge is left for an officer, none is set: Clay S Nash, 470 and R470.

   Every other badge gets no officer from the file and waits for Irving PD (decision 8): a badge with more than one holder, whatever the names are (1249, 1360); a badge whose holder is no roster name (1020, 1266); a badge with cells of an officer inside that officer's other badge (C2321); the badges of an officer seen with more than one (470, R470). The owner enters Irving's answer by command or in the badge list file (decision 6).
   - A badge that gets an officer gets its link in the cache in that run (owner: "update the cache now"). No later run derives it again.
   - A badge that gets no officer saves nothing and is derived again on every later run, so an officer who is added to the roster later is found then (owner: "only matches stay fixed").
   - Intake gives a letter in a badge value no meaning. A badge is compared as the source wrote it, and `C2321`, `R470` and `X` are badge values like `1209`. This rule has no line for letters: a value with a letter would be set in the plain case, as any other value is. In the file no value with a letter is the plain case (Measured), so none is set. What the letters mean is a question for Irving PD.

6. **A derived link never replaces a link.** A badge is derived only when the cache has no link for it, and only for an officer who has no linked badge.

| Badge | Names                                                              | Result                                                                            |
| ----- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| 1257  | "TORRES,ARTURO"                                                    | Arturo Torres                                                                     |
| 1268  | "TORRES,ARTURO L"                                                  | Arturo L Torres                                                                   |
| 1020  | "STUMP,DAVID"                                                      | No roster name. No officer. On the list for Irving PD                             |
| 1266  | "DERONCEY,MATHEW" 280 rows, "WAGNER,ANIBAL" 1 row inside           | The holder is "DERONCEY,MATHEW", which is no roster name. No officer. On the list |
| 1249  | "HOPSON,SABINE", "BROWN,SABINE", "FOUST,SABINE", one after another | Three holders. No officer. On the list for Irving PD                              |
| 1360  | "GANNAM,ANDREW" 1 row, then "MITCHELL,JAYSON" 361 rows             | Two holders. No officer. On the list for Irving PD                                |
| 1209  | "LECROY,DYLAN"                                                     | Dylan L Lecroy                                                                    |
| C2321 | "LECROY,DYLAN" 1 cell, inside his period on badge 1209             | No officer. On the list for Irving PD                                             |
| 470   | "NASH,CLAY"; badge R470 has "NASH,CLAY" too, and the periods cross | No officer for 470 or R470. On the list for Irving PD                             |

The name is used for this first derivation only. After the link is in the cache, no name is read for the badge, in that workspace or after a `data reset`.

#### The badge list file

The file is `arrest-officer-badges.csv`. It has one row for each badge and each name written beside it.

| Column                                  | Holds                                                           | Example       |
| --------------------------------------- | --------------------------------------------------------------- | ------------- |
| `badge`                                 | The badge as the source wrote it                                | `1020`        |
| `name`                                  | The name as the source wrote it beside that badge               | "STUMP,DAVID" |
| `cells`                                 | The number of cells with that badge and that name               | `33`          |
| `first_arrest_date`, `last_arrest_date` | The period of the name on the badge                             |               |
| `tcole_public_guid`                     | The TCOLE `PUBLIC_GUID` of the badge's officer, or empty        | `1342670`     |
| `set`                                   | How the badge's officer was set: `derived`, `entered`, or empty | `entered`     |

`derived` means that intake made the link from the names. `entered` means that a person named the officer: by a TCOLE ID in this file, or by the owner's command.

Where the file is in the workflow:

1. **Input, optional.** A person places a filled copy beside `arrests.xlsx`, in the folder acquire reads the workbook from: `<workspace>/gov/irvingtx/arrests/source/` today. When the workbook moves to `data acquire --from-local` (ADR 0045), the badge list input moves with it. The person fills `tcole_public_guid` on the rows of a badge that waits. The other columns stay as intake wrote them.
2. **Acquire** writes `<sourceDir>/arrest-officer-badges.csv` from the workbook. When the input file is there, acquire copies each `tcole_public_guid` of the input to the rows of that badge, with `set` `entered`. Acquire reads no roster and matches nothing. It stops and names the row when an input row has a badge and name that the workbook does not have, when the rows of one badge have two different TCOLE IDs, or when a `tcole_public_guid` is not a number.
3. **Transform** uses the acquired file. A badge with no link and with a TCOLE ID is identified by step 2 of the order, and its link is written to the cache. A badge with no link and no TCOLE ID goes to the first derivation.
4. **Transform** writes `<state>/arrest-officer-badges.csv`: the same rows, where every linked badge has the TCOLE ID of its officer and how it was set. This is the file a person copies, fills and places as input. A file that intake wrote is a valid input as it is. The transform command writes this file, and the badge report of decision 8, from what the data context returns. The source's own transform writes no file (ADR 0044 rule 5) and holds no TCOLE ID but the ones acquire read from the placed file (ADR 0015, ADR 0023). ADR 0044 records the two files (task 1.4).

When a row of the file and the cache disagree, the cache is the fact. The file never changes a link.

- The badge has a link, and the file's TCOLE ID is that officer's: nothing happens.
- The badge has a link, and the file's TCOLE ID is another officer's: the transform stops and names the badge, the TCOLE ID in the file and the TCOLE ID of the linked officer. No link changes. The owner corrects the file, or the link.
- The file's TCOLE ID names nobody with a row at the agency: the badge gets no link, and the report lists the row.

### 5. The badge on the officer's record is shown, and is written from the link

`agency_personnel.badge_number` holds the badge so that it is shown with the officer (owner: "show the badge on the officer in the database"). It decides nothing: no step of the order reads it.

On every run, the Irving transform emits one `AgencyPersonnel` record for each linked badge: a partial update (`metadata.action: PATCH`) of the linked row that sets `badge_number` to the badge and nothing else. `data generate gov/irvingtx/arrests` and `data up` write it, as they write every record.

- The column is equal to the link because the link is the only thing it is written from, on every run. A link that did not change gives the same record and an empty diff.
- The record names the row by the source name of the link, `badge:1257`. `PATCH` by name is declared in the record metadata and is not built: `resolver-kit.ts:facadeSelectorOrIdResolver` throws "not yet implemented". This change builds it: the name is looked up in the source-name mapping, an unmapped name fails, and no ID is made.
- No other source writes `badge_number` for Irving. TCOLE's records have no badge. `cache set ... badge_number` on a roster record makes no link, and this change does not use it.
- The badge on the row publishes no annotation.

### 6. The owner adds a badge by naming the officer with the TCOLE ID

For "badge 1020 at Irving PD is Kenneth D Stump (TCOLE `PUBLIC_GUID` 1342670)":

```bash
npm run cli -- cache alias gov/irvingtx/arrests AgencyPersonnel 'badge:1020' \
  '1342670|<DEPARTMENT_NUMBER>|<APPOINTMENT>|<LICENSE>|<ST_DATE>|' \
  --existing-namespace gov/texas/tcole \
  --evidence "Irving arrests.xlsx writes STUMP,DAVID with badge 1020; TCOLE lists Kenneth D Stump, PUBLIC_GUID 1342670"
```

The last ID is the source ID of his Irving row in TCOLE's `Services` sheet: his `PUBLIC_GUID`, Irving PD's TCOLE department number, the appointment and the license as that row writes them, the row's start date (his Irving start is 2008-01-28), and an empty end date because the appointment is open.

- `cache alias` exists. Today it reads the existing source ID in the namespace of the command, so it can only add a second name inside one source. The smallest addition is one option, `--existing-namespace <namespace>`: the existing source ID is read in that namespace, and the new name is written in the namespace of the command. The checks, the `SourceNameToCanonicalId` envelope and the command log stay as they are. No database row changes. This is the Recommended option of open question 1; the owner has not decided it.
- `cache set gov/texas/tcole AgencyPersonnel <source-id> badge_number 1020` cannot make the link. It writes a property of the TCOLE roster record. It writes nothing in Irving's namespace, so no ID link exists, and the column would be the fact again.
- `cache canonical-id` exists and can write the link, but the owner would type the canonical ID of the row, which is a database row ID. It is not used.
- Then `data transform gov/irvingtx/arrests`, `data generate gov/irvingtx/arrests` and `data up`: step 1 of the order finds the link, the arrests with badge 1020 are linked to him, and his row shows badge 1020. No TCOLE command runs.
- The other way needs no command: the owner enters `1342670` in `tcole_public_guid` on the row of badge `1020` in a copy of the badge list file, places it beside `arrests.xlsx`, and runs acquire, transform, generate and `data up` for `gov/irvingtx/arrests` (decision 4).
- When Irving PD answers a case of the list (decision 8), the owner enters the answer in one of these two ways.
- No command moves or removes a link today. `cache alias` stops when the new name already maps to another record. See "For the main session".

### 7. How a link record is named

The link record of an arrest is named by the booking, the officer and the role: `<Booking_No>|<agency_personnel ID>|<role>`. This is today's name, `<Booking_No>|<agency_personnel ID>`, with the role added, because one officer can have several roles on one booking (decision 3).

A run emits a link for each officer the order gives in that run. Intake never deletes a record, so a link that is loaded is never removed. This change has no rule for a link whose officer a later run gives differently (Non-Goals).

### 8. Annotations and the report

One annotation for each agency with a count, reported as the four arrest findings are (`import-arrest-records` D3).

| Code                                            | Counts                                                       | Message                                                                                                                                      |
| ----------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `arrest_officer_not_matched` (existing)         | Bookings whose arresting officer no step identifies          | Unchanged: "The records for 12 of this agency's arrests name an arresting officer who is not matched to an officer on this agency's roster." |
| `arrest_officer_not_identified` (existing)      | Bookings with no arresting badge and no arresting name       | Unchanged                                                                                                                                    |
| `arrest_badge_without_officer` (new)            | Badge numbers, in any of the four columns, that have no link | "39 badge numbers in this agency's arrest records are not linked to an officer."                                                             |
| `arrest_assisting_officer_not_matched` (new)    | Bookings whose assisting officer no step identifies          | "The records for 12 of this agency's arrests name an assisting officer who is not matched to an officer on this agency's roster."            |
| `arrest_transporting_officer_not_matched` (new) | Bookings whose transporting officer no step identifies       | "The records for 12 of this agency's arrests name a transporting officer who is not matched to an officer on this agency's roster."          |
| `arrest_booking_officer_not_matched` (new)      | Bookings whose booking officer no step identifies            | "The records for 12 of this agency's arrests name a booking officer who is not matched to an officer on this agency's roster."               |

In each message the number is the count; 12 and 39 are examples. The texts of the last three are the text of `arrest_officer_not_matched` with the role's word in place of "an arresting".

The last three were not asked of the owner. The main session applies the owner's standing rule: an arrest finding is one annotation for each agency with a count. The owner gave that answer four times, for `arrest_without_beat`, `arrest_officer_not_identified`, `arrest_officer_not_matched` and `arrest_without_charge_records` (`import-arrest-records` D3). An outside agent ("AGENT MILLER #X") and a badge no roster officer has (`C1245`) are counted there. No rule names outside agencies.

No annotation counts the rows whose badge is one officer's and whose name is another's.

The transform writes `<state>/arrest-badge-report.json` and logs its totals. The owner asked on 2026-12-24 for "some way to detect when this happens". The report has:

- every badge, with its names, their cells and periods, which names are holders, and whether it has a link: from an earlier run, derived in this run, from a TCOLE ID of the badge list file in this run, or none;
- for a badge with no officer, how many of its names are one roster officer, several, or none, so the owner knows what to set;
- every row of the badge list file whose TCOLE ID names nobody with a row at the agency;
- every officer seen with more than one badge, with the cells and the period of each;
- for each role, the cells that no step identified, most frequent first;
- every pair of a badge and a name where the badge is one officer's and the name is another's.

The report also holds the list for Irving PD: every case that the file cannot settle, each with its kind, its badge, its names, their cells and periods. The owner asked for "a data request to Irving PD asking about every single data error in the arrest or other data supplied by irving pd so these issues can be resolved by them". The kinds:

- a badge with more than one holder (1249, 1360);
- a badge whose holder is no roster name (1020 "STUMP,DAVID", 1266 "DERONCEY,MATHEW");
- an officer seen with more than one badge, also when one of them is set (Lecroy: 1209, C2321, C2038; Nash: 470, R470);
- a name on a badge inside another name's period (badge 1266, "WAGNER,ANIBAL" on 1 row);
- a badge value that starts with a letter, with the columns it is in and its number of cells (`C1245`, `R470`, `X`);
- a badge value that is only in the `booking officer` column and that has no link.

The transform writes the list on every run, so it is made again after a new acquire or after the owner links a badge. A badge that has a link is no longer on the list as a badge with more than one holder or as a badge whose holder is no roster name. The list is added to the owner's records request to Irving PD: `import-arrest-records` task 5.1, the request for the sworn roster with employee numbers and badge numbers. The request document is drafted outside this change.

The report names an officer by the source's own ID only (ADR 0023). It holds officer names from the workbook, which are public, and no arrestee data. The TCOLE ID of a linked officer is in `<state>/arrest-officer-badges.csv` (decision 4), not in the report.

### 9. The site's arrest counts keep their meaning

An officer's arrest total and the arrest views (`site_arrest_coverage`, `site_arrest_breakdown`) count arrests where the officer is the arresting officer, as today. The migration changes the views to read `arrest_agency_personnel` rows with `role` `arresting` only. Links with the other roles are stored and not counted there. Showing them on the site is a later decision.

`agency_personnel.badge_number` is already in the site's views (`headline_badge_number`). Where the site shows it, it now shows Irving's linked badges (decision 5). A cross-repo note goes to `policeconduct.org`.

### 10. What does not change

- The rules of `resolvePersonnel` and every saved name match.
- The cache commands, but for the one option of `cache alias` (decision 6). `cache set` and `cache unset` do not change.
- `agency_personnel.employee_number` and the roster request to Irving.
- The source text on `arrest`.

What a run must not do, each with its check:

- **Change a saved name match.** Every saved name match of `gov/irvingtx/arrests` that exists before a run exists after it with the same content. The saved matches are the officer matcher's call results with a succeeded outcome, under `state/intake/namespaces/gov/irvingtx/arrests/CallResult/`. A run may save a match for a text that had none, as the name step does today; the assisting and transporting names are new texts for it. Checks: tasks 5.5 and 2.1.
- **Write to the real workspace in the practice run.** The practice run of task 2.1 writes to the throwaway copy only. Check: task 2.1 compares the real workspace's state for `gov/irvingtx/arrests` before and after.
- **Change another source's records.** Transform and generate of `gov/irvingtx/arrests` record changes to records of `gov/irvingtx/arrests` and to `badge_number` on `agency_personnel` rows of Irving PD, and to nothing else: no other field of those rows, no row of another agency, no new `personnel` or `agency_personnel` row. Checks: tasks 6.2 and 8.3.
- **Change a number the site shows today.** After `data up` (task 8.6):
  - the number of `personnel` rows and of `agency_personnel` rows, in all and at Irving PD, is the same as before task 8.3;
  - every `personnel` row, and every `agency_personnel` row in every column but `badge_number`, is the same as before task 8.3, slugs included; `badge_number` changes only on rows of Irving PD;
  - Irving PD has 41,211 arrests, one for each booking;
  - an officer whose badge and saved name match agree has the arrest count of today: `site_arrest_coverage.arrest_count` is equal to the officer's arrests today in the list of task 2.2. The badge and the saved name match of an officer agree when every booking that today's links give the officer has an arresting badge that is linked to the officer, and every booking whose arresting badge is linked to the officer is given to the officer today;
  - every other officer has the arrest count that the list of task 2.2 gives after the change, which the owner read.

## Risks / Trade-offs

- [A badge linked to the wrong officer] → Task 2.1 runs the transform on a throwaway copy of the workspace, so the links of that run are in the copy only, and the owner reads the report before the real run. After the real run, no command moves or removes a link (see "For the main session"), and links of arrests that are already loaded are not removed (decision 7).
- [A badge reused by a second officer] → The link holds the current officer, with no dates (owner, 2026-11-22). A badge with more than one holder is never linked from the file; it waits for Irving PD. After the owner links it, all arrests with that badge link to that officer.
- [The roster changes between the measurement and the run] → The first derivation compares names with the roster that is in the database on the day of the run. The numbers under Measured were taken against the `gov/texas/tcole` acquire of 2026-08-25, with 496 people at Irving PD. A later TCOLE acquire can add or remove an officer, and then a badge is derived that was not, or the reverse. Task 2.1 records the roster's acquire folder, its date and the number of Irving PD people the run compared against, next to the run's numbers. When that roster is not the one named here, the expected numbers do not hold: the work stops and the owner gets the two rosters' dates and row counts.
- [The practice run writes to the real workspace] → Task 2.1 checks before the run that `INTAKE_WORKSPACE` is the throwaway copy and not the real workspace, and after the run that the real workspace's state for `gov/irvingtx/arrests` is unchanged.
- [167 badges wait for Irving PD] → Until the owner links them, their arrests link by the name step, as today.
- [An empty workspace] → `data reset` keeps the cache, so the links stay. A workspace with no cache has no links, and badges are derived again, against the roster of that day.
- [A person enters a wrong TCOLE ID in the badge list file] → A TCOLE ID that names nobody at the agency links nothing and is in the report. A TCOLE ID of another officer than the linked one stops the transform. A TCOLE ID of a wrong officer of the agency, for a badge with no link, makes a wrong link; the report shows every link made in the run.
- [Two writers of `badge_number`] → TCOLE's records have no badge. A `cache set ... badge_number` on a roster record would show a badge that no link uses; this change does not use that command for a badge.
- [The exact-name rule is a second name rule beside `resolvePersonnel`] → It is in shared code, is used only for the first derivation of a badge, and is the rule of the owner's card: "the name on that badge matches exactly one Irving officer".
- [The badge is the only ID Irving gives] → The link is keyed by the badge until Irving supplies an officer ID. Then the ID is a second source name of the same record (decision 1), and the links stay.

## Migration Plan

1. Build the change, with the migration for `arrest_agency_personnel.role` and the views. The shared local database gets the migration with `npx supabase migration up`, after the check that no other session is using the database (task 3.3). No reset is run: the arrest tables are empty, and a reset would empty every table that every other worktree uses.
2. Owner: `data acquire gov/irvingtx/arrests`.
3. `data transform gov/irvingtx/arrests` on a throwaway copy of the workspace (task 2.1). Every number of the run is equal to its expected number, or the work stops. The owner reads the report, the badge list file and the comparison with today's links (task 2.2).
4. Owner: transform, generate and `data up` for `gov/irvingtx/arrests`. This writes the links to the cache, and the badges and the arrest links to the database.
5. Owner: add the report's list for Irving PD to the records request (`import-arrest-records` task 5.1).
6. Owner: for each badge to add, from Irving's answer, the `cache alias` command of decision 6 or a TCOLE ID in the badge list file; then acquire when the file changed, and transform, generate and `data up` for `gov/irvingtx/arrests` again.

Rollback: revert the change and its migration before the first import. The tables are empty. Links that a run wrote to the cache stay in the workspace; nothing reads them after the revert.

## Open Questions

### For the owner

1. **To add one badge by command, does `cache alias` get one new option?** The owner's words: "adding more can be done via cache and the cli, right?" and "there is already a way to cache a property for a record". The command that sets a property, `cache set ... badge_number`, cannot make an ID link (decision 6). Example: badge 1020 is Kenneth D Stump, TCOLE `PUBLIC_GUID` 1342670.
   - **Yes: `cache alias` gets `--existing-namespace` (Recommended).** One command names the badge and the officer's TCOLE source ID. Example: `cache alias gov/irvingtx/arrests AgencyPersonnel 'badge:1020' '1342670|...' --existing-namespace gov/texas/tcole --evidence "..."`, then transform, generate and `data up`.
   - **No: a badge is added only in the badge list file.** No cache command changes. Example: the owner enters `1342670` on the row of badge `1020` in a copy of `arrest-officer-badges.csv`, places it beside `arrests.xlsx`, and runs acquire, transform, generate and `data up`.

### Answered

- **Is the badge stored on the officer?** Owner, 2026-12-26: "show the badge on the officer in the database". It is shown there and is written from the link. Decision 5.
- **Is the badge the lasting link?** No. Owner, 2026-12-26: "whoa, linking by badge all we can do today - but that is not the long term path -- there needs to a an id linking them together in the future - so update the cache now, and maybe insert TCOLE ids into the spreadsheet now so it continues to work - but going forward the source will match by the earlier described algorithm". The main session's reading is at the top. The link is an entry of the cache (decision 1), written in the run that derives it (decision 4), and the badge list file has a TCOLE ID column that a person can fill (decision 4).
- **Is the first derivation saved, so that it is not made again by name?** Yes. Owner, 2026-12-26: "update the cache now". The saved thing is the link itself, so there is no second record of the fact. Decision 1.
- **How does the owner add a badge?** Owner, 2026-12-26: "there is already a way to cache a property for a record". With the later direction for an ID link, `cache set ... badge_number` is not enough, and `cache alias --existing-namespace` is proposed again. Open question 1.
- **What becomes of today's saved name matches for Irving?** Asked whether the badge replaces them (the saved match puts the 127 arrests of badge 1257 on Arturo L Torres; the badge puts them on Arturo Torres), the owner answered, 2026-12-26: "going forward, arrests can match on badge number, TCOLE ID, employee id, and then name, in that order". Decision 2. The saved matches stay and are read at the name step.
- **Several officers have the first and last name on a badge. Which one is it?** Owner, 2026-12-26: "middle initial decides, but also are you 100% sure that they are two different people? they sound like the same person and the records use middle initial inconsistently". They are two people (Measured). Decision 4, step 3.
- **A badge has several names. Which names decide its officer?** Owner, 2026-12-26: "Yes, that rule" (the full quotes are at the top). Decision 4, step 4. Badge 1266 gets no officer until the owner links it.
- **A badge has more than one holder. Which officer gets it?** Owner, 2026-12-26, on badge 1249: "Sabine may have started after the data from TCOLE was sent, I suspect that is the issue and will continue to happen. Since there is no name to match it to, what do you think you should do?" Then, the same day: "I will have to send that to Irving - same for sabine". No officer from the file. The badge is on the list for Irving PD, and the owner enters Irving's answer by command or in the badge list file (decision 6). Decision 4, step 5, and decision 8. The options "The last holder" and "The only roster officer among the holders" are dropped.
- **One officer is seen with more than one badge. Which badge goes on the record?** Owner, 2026-12-26: "how the fuck would I know which one is correct? 1289 matches the badge number pattern - I have no idea about C or R prefixes I will have to send that to Irving - same for sabine - so now I need one more bit of output from this task - a data request to Irving PD asking about every single data error in the arrest or other data supplied by irving pd so these issues can be resolved by them" The main session's reading: intake does not decide it. Cells of an officer inside the officer's own period on another badge do not count as a second badge, as the owner's holder rule says of names; Lecroy gets 1209. An officer with more than one badge left gets none; Nash gets none. Every such officer is on the list for Irving PD. Decision 4, step 5. "1289" in the answer is not a badge of the examples; the example's badge with no letter is 1209.
- **What do the letters in a badge value mean?** Not known. Owner, 2026-12-26: "I have no idea about C or R prefixes I will have to send that to Irving". Intake gives them no meaning, and the values are on the list for Irving PD. Decision 4, step 5.
- **A row has the badge of one officer and the name of another. Who is linked?** The officer with the badge. It follows from the owner's rules of 2026-12-26: "the matching going forward needs to be by source id, not name - only the initial matching is by name", and the badge first in the order. Decision 2. No annotation counts these rows.
- **An arrest was linked by name. Later the badge is set and names another officer. Does the arrest move?** Owner, 2026-12-26: "not worth thinking about this right now - unlikely to ever happen". This change builds no rule and no code for the case. What happens to such an arrest is under Non-Goals. The options "It moves" and "It stays" are dropped.
- **Assisting, transporting and booking officers that no step identifies: a count on the agency for each role?** Not asked of the owner. The main session applies the owner's standing rule, "an arrest finding is one annotation for each agency with a count", which the owner gave four times (`arrest_without_beat`, `arrest_officer_not_identified`, `arrest_officer_not_matched`, `arrest_without_charge_records`). One annotation on the agency for each role, with the count. The codes and the message texts are in decision 8. Measured before the name step: 1,448 of 10,427 assisting, 3,557 of 23,143 transporting, 11,307 of 41,211 booking. The option "None" is dropped.
- **Are assisting, transporting and booking officers linked?** Owner, 2026-12-26: "it should include linking N officers with various roles like arresting, assisting, et al". Decision 3.

### For the main session, not the owner

Internal mechanics.

Settled. Each had one answer that fits the rest of the design, and is now in a decision, the spec and the tasks:

- **How the data context finds an officer by TCOLE ID.** Through the source-name mapping of the TCOLE roster's `Personnel` records, then the person's rows at the arresting agency. Decision 2; task 5.5.
- **Who writes the TCOLE ID into `<state>/arrest-officer-badges.csv`.** The transform command writes that file and the badge report from what the data context returns; the source's transform writes no file. Decision 4; tasks 1.4, 6.5 and 6.7.
- **The hand-placed input folder.** The badge list input is read where `arrests.xlsx` is read, and moves with it. Decision 4; task 4.3.
- **`role` as text with a check, or as an enum.** Text with a check constraint. Decision 3; task 3.1.
- **How the migration reaches the shared local database.** `npx supabase migration up`, with no reset. Decision 3; task 3.3.

Waits for the owner's answer on the mechanism (open question 1; decisions 1, 5 and 6). Not settled here. The spec and the tasks are written for the Recommended choices, but for the last item, which is in neither.

- **How the badge gets on the row.** Waits for the owner's answer on the mechanism. Recommended: a `PATCH` record named by the link's source name (decision 5), which needs the unbuilt `PATCH` by name. Other: a `PATCH` by a selector on names (it cannot tell the two Arturo Torres rows apart).
- **How a later run knows whether a link was `derived` or `entered`.** Waits for the owner's answer on the mechanism. Recommended: from the `SourceNameToCanonicalId` envelope that each write of a link already records, with its `operation`.
- **Which source name the data context returns for a linked officer.** Waits for the owner's answer on the mechanism. An officer whom the name matcher found earlier already has a minted source ID in `gov/irvingtx/arrests`, and `cache alias` makes the new name the preferred one. A link record is named with that ID (decision 7), so the name must be one for each officer and the same on every run. Recommended: the data context always returns the first source ID the officer got in the namespace, and a link's `badge:` name is used only as the key of step 1 and of the `PATCH` record.
- **Moving or removing a link, and an officer with two linked badges.** Waits for the owner's answer on the mechanism. No command moves or removes a source-name mapping today, so a wrong link cannot be corrected by command. An officer with two linked badges would get two `PATCH` records for one `badge_number`. Recommended: the transform stops and names both badges when one row has two linked badges; a way to move a link (`--force` on `cache alias`, the word `cache set` already uses) is settled before approval. Neither is in the spec or the tasks yet.
