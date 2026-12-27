## Decisions made by the owner

All on 2026-12-26 unless a date is given.

- "use the badge list to link officers".
- The badge list comes from Irving's own file: "I think that needs to come out of irvingtx source in some way - the file needs to be part of an acquire,etc - everything follows the same workflow". "it can be input, but the first version can and should be derrived from the existing doc - adding more can be done via cache and the cli, right? the matching going forward needs to be by source id, not name - only the initial matching is by name".
- The badge is stored on the officer: "show the badge on the officer in the database".
- The owner adds a badge with the command that exists: "there is already a way to cache a property for a record". No new command and no new option.
- The order: "going forward, arrests can match on badge number, TCOLE ID, employee id, and then name, in that order".
- More officers than the arresting one: "it should include linking N officers with various roles like arresting, assisting, et al".
- One holder of a badge at a time: "I assume badge numbers can be reissued but only one is active at a time - in this case, does the data support that? if not, if they have overlapping service time for example, they don't set wagners badge number since it is only one instance". Asked "A badge has one holder at a time. A name that appears on a badge only inside another name's period (Wagner's 1 row on badge 1266) does not set the badge. The holder is the name whose rows cover the period.", the owner chose "Yes, that rule". The text of that option: "Stray rows inside another name's period never set a badge. For badge 1266 the holder is DERONCEY,MATHEW; since that spelling is not on the roster, the badge waits for you to add it by command." The owner did not choose the option that added an annotation counting rows where the badge and the name point to different officers. This change adds no such annotation.
- A name on a badge that is no roster name, on badge 1249 ("HOPSON,SABINE", then "BROWN,SABINE", then "FOUST,SABINE"; only "FOUST,SABINE" is a roster name): "Sabine may have started after the data from TCOLE was sent, I suspect that is the issue and will continue to happen. Since there is no name to match it to, what do you think you should do?"
- An officer seen with more than one badge (Dylan L Lecroy: 1209 on 798 entries, C2321 and C2038 on 1 each; Clay S Nash: 470 from 2020-07 to 2023-02 and R470 from 2021-12 to 2025-08): "how the fuck would I know which one is correct? 1289 matches the badge number pattern - I have no idea about C or R prefixes I will have to send that to Irving - same for sabine - so now I need one more bit of output from this task - a data request to Irving PD asking about every single data error in the arrest or other data supplied by irving pd so these issues can be resolved by them"
- What follows from the two answers above is the main session's reading, not an owner quote. Intake does not decide a case the file cannot settle. A badge is set from the file only in the plain case (decision 4, step 5). Every other case, badge 1249 included ("same for sabine"), is a question for Irving PD: it goes on a list (decision 8) that is added to the owner's request to Irving, and the owner enters Irving's answer with `cache set`. Intake gives a letter at the start of a badge value (`C`, `R`, `M`, `X`) no meaning.
- Two officers with one first and last name: "middle initial decides, but also are you 100% sure that they are two different people? they sound like the same person and the records use middle initial inconsistently". They are two people (Measured).
- The first match of a badge by name, from the card answer "Automatic, plus your fills": "Intake sets the badge on an officer when the name on that badge matches exactly one Irving officer."
- 2026-11-22: "agency_personnel.badge_number is the current badge - historical badge numbers are not needed yet".
- 2026-12-20, 2026-12-24: a name match is saved and "once matched, it should never move". "I never said, including "no officer found" - only matches stay fixed".
- 2026-12-24, on the merged Arturo Torres profile: "this is bad and needs a manual fix - it also needs some way to detect when this happens".
- An arrest was linked by name, and later the owner sets the badge and it names another officer (the 1 arrest with badge 1266 and the name "WAGNER,ANIBAL"): "not worth thinking about this right now - unlikely to ever happen". This change has no rule and no code for that case (Non-Goals).
- Standing rules: an officer lookup always includes the agency; data changes only through the intake CLI; workspace state is never edited by hand; no database row ID in code or config; the site is a view of the database; an arrest finding is one annotation for each agency with a count; no backward compatibility.

The order ruling is the latest. Where it differs from "by source id, not name", the order stands: the name is still used, last.

## Open questions

Open questions: none. No question waits for the owner. Each question and its answer is under Answered at the end. The list of internal mechanics for the main session is there too.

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

`agency_personnel.badge_number` exists (`text null`) and is empty for Irving. The transform data context already reads Irving's `agency_personnel` rows from the database (`src/cli/transform/personnel-resolver.ts`).

The arrest tables are empty. The first import of the workbook has not run.

### Measured

Measured on 2026-12-26 on the acquired workbook, against the 496 people of the Irving PD TCOLE roster, with throwaway scripts. Task 2.1 repeats every count with intake's code before anything is imported.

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

No badge has two names with the same period. An earlier count of the pairs with N and O gave 757 pairs and 492 badges; task 2.1 settles the difference.

Bookings whose badge then has an officer, with N and O used: arresting 33,445 of 41,211; assisting 8,979 of 10,427; transporting 19,586 of 23,143; booking 29,904 of 41,211. How many more the name step links is not measured. Today the name matcher links 34,622 of the 41,211 bookings to 330 officers.

Other examples:

- Badge 1020 has only "STUMP,DAVID" (33 arresting rows). The roster has only Kenneth D Stump (`PUBLIC_GUID` 1342670).
- The roster has Matthew R DeRoncey and Anibal J Wagner. "DERONCEY,MATHEW" is no roster name letter for letter.

## Goals / Non-Goals

**Goals:**

- Store the badge on the officer's `agency_personnel` row.
- Link each Irving arrest to its arresting, assisting, transporting and booking officers.
- Identify each of them by the owner's order: badge, TCOLE ID, employee ID, name. Always within the agency.
- Derive a badge's officer from the file once. Let the owner add or correct a badge with `cache set`.
- Show the owner every badge with no officer, and list every case that waits for Irving PD.

**Non-Goals:**

- Other agencies' arrest files. Only `gov/irvingtx/arrests` changes.
- Badge history with dates (owner, 2026-11-22).
- A new cache command or option.
- Any change to the rules of the name matcher or to a saved name match.
- An arrest that was linked by name, when the owner later sets the badge and the badge names another officer. Owner, 2026-12-26: "not worth thinking about this right now - unlikely to ever happen". This change does not handle the case: it has no rule and no code for it. What then happens is what intake does today: the arrest keeps its link to the officer the name gave, the next run adds a link to the officer the badge names, and the first link is not removed, because intake never deletes a record. Example: the 1 arrest with badge 1266 and the name "WAGNER,ANIBAL" is linked to Anibal J Wagner; if the owner sets badge 1266 on Matthew R DeRoncey, that arrest is then linked to both.

## Decisions

### 1. One fact: the badge on the officer's record

`agency_personnel.badge_number` is the one place that says which officer a badge names. A badge that Irving's file gives (decision 4) and a badge the owner sets (decision 6) are both stored there. Nothing else records it: no mapping of badges, no second list.

This replaces the text of `import-arrest-records` that says only a roster fills `badge_number` and "Intake SHALL NOT infer a number" (task 1.2).

### 2. The order: badge, TCOLE ID, employee ID, name

For each officer an arrest record names, the transform asks the data context. The data context looks only at officers of the arresting agency, and uses the first step that identifies an officer:

1. **Badge.** One person at the agency has an `agency_personnel` row whose `badge_number` is the badge as the source wrote it.
2. **TCOLE ID**, when the source record carries one.
3. **Employee ID**, when the source record carries one: `agency_personnel.employee_number`.
4. **Name.** The existing shared name matching (`resolvePersonnel`), with its saved matches, unchanged: the agency is always included, a saved match never moves, and only matches are saved.

A later step is used only when no earlier step identifies an officer.

- Irving's workbook carries a badge and a name. It has no TCOLE ID and no employee number today; the employee number is expected with Irving's roster reply (`import-arrest-records` D2). Steps 2 and 3 have their place in the order. Each lookup is built with the first source that carries that ID.
- The booking officer has a badge only. When the badge identifies nobody, the booking officer is not linked.
- The 127 arrests with badge 1257 link to Arturo Torres once badge 1257 is on his record. The saved name match of "ARTURO TORRES" to Arturo L Torres is not read for them, because the badge comes first. No saved name match is deleted or edited.
- A row whose badge is one officer's and whose name is another's is linked by the badge. Example: one row has badge 1177 and the name "DERONCEY,MATHEW". The arrest is linked to the officer who has badge 1177.
- "DERONCEY,MATHEW" with badge 1266: the badge has no officer (decision 4), so the name step decides, as today.
- When rows of two different people at the agency hold the same badge, the badge identifies nobody. The report lists it (decision 8).
- When the person has several `agency_personnel` rows at the agency, the row is the one that holds the badge; if several do, the one that started last (`shared-officer-matching` decision 16).

The data context does this, not the source (`shared-officer-matching`, "One matcher for every source"). It returns the source's own ID of the `agency_personnel` row, as `resolvePersonnel` does (ADR 0023).

### 3. An arrest links any number of officers, each with a role

`arrest_agency_personnel` gains the column `role`. One row is one officer in one role on one arrest.

| `role`         | From                                       |
| -------------- | ------------------------------------------ |
| `arresting`    | `Arr_Officer_Badge`, `Arrest_Officer_Name` |
| `assisting`    | `assisting officers`                       |
| `transporting` | `transporting officers`                    |
| `booking`      | `booking officer`                          |

- `role` is `text not null`, limited to these four values. The words are the source's column names.
- Unique: `(arrest_id, agency_personnel_id, role)`. It replaces `(arrest_id, agency_personnel_id)`.
- An officer with two roles on one arrest has two rows. Example: on 16,126 bookings one badge is the arresting, transporting and booking officer; that officer has three rows for the arrest.
- `source_officer_name` becomes nullable. It holds the name as the source wrote it, and is empty for a booking officer, whom the source gives by badge only.
- For "PATTERSON,KENNETH #1167" the badge is `1167` and the name is "PATTERSON,KENNETH": the text after the last `#`, and the text before it.
- A new forward migration changes the table. The table is empty. Nothing keeps the old shape.
- The source text of all four columns stays on `arrest`, as today.

### 4. Acquire writes the badge list; a badge's officer is derived from it once

`data acquire gov/irvingtx/arrests` writes `<sourceDir>/arrest-officer-badges.json`: each badge with each name written beside it, the number of cells for that name, and the first and last `Arrest_Date` of those cells. Acquire matches nothing.

- The pairs come from columns D and E, and from N and O. The owner's own example of a pair, when asking for the list, is in the form of N and O: "STUMP,DAVID #1020". With N and O the list has 756 pairs and 490 badges, and 323 badges get an officer; without them 682, 459 and 312.
- Column P has no name, so it adds no pair.
- Two spellings that read as the same name are one name on a badge: "MALONE,KARLI" and "MALONE, KARLI".

The transform gives the list to the data context. For a badge that no officer of the agency has, the data context derives the officer:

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

   Every other badge gets no officer from the file and waits for Irving PD (decision 8): a badge with more than one holder, whatever the names are (1249, 1360); a badge whose holder is no roster name (1020, 1266); a badge with cells of an officer inside that officer's other badge (C2321); the badges of an officer seen with more than one (470, R470). The owner enters Irving's answer with `cache set` (decision 6).
   - A badge that gets no officer saves nothing and is derived again on every later run, so an officer who is added to the roster later is found then (owner: "only matches stay fixed").
   - Intake gives a letter in a badge value no meaning. A badge is compared as the source wrote it, and `C2321`, `R470` and `X` are badge values like `1209`. This rule has no line for letters: a value with a letter would be set in the plain case, as any other value is. In the file no value with a letter is the plain case (Measured), so none is set. What the letters mean is a question for Irving PD.

6. **A derived badge never replaces a badge.** A badge is derived only when no officer of the agency has it, and only for an officer whose record has no badge.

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

The name is used for this first derivation only. After the badge is on the officer's record, no name is read for it.

### 5. How a derived badge gets on the officer's record

The Irving transform emits one `AgencyPersonnel` record for each derived badge: a partial update (`metadata.action: PATCH`) of the officer's row that sets `badge_number` and nothing else. `data generate gov/irvingtx/arrests` and `data up` write it, as they write every record.

- The record names the row by the source's own ID, which the data context returns (ADR 0023). `PATCH` by name is declared in the record metadata and is not built: `resolver-kit.ts:facadeSelectorOrIdResolver` throws "not yet implemented". This change builds it: the name is looked up in the source-name mapping, an unmapped name fails, and no ID is made.
- In the run that derives a badge, the links use the derived officer. In every later run the badge is on the record and step 1 of the order finds it; no record for it is emitted again, and no name is read.
- A derived badge publishes no annotation.
- Nothing else is saved. A badge that got no officer is derived again on the next run (owner: "only matches stay fixed").

### 6. The owner adds or corrects a badge with `cache set`

For "badge 1020 at Irving PD is Kenneth D Stump (TCOLE `PUBLIC_GUID` 1342670)":

```bash
npm run cli -- cache set gov/texas/tcole AgencyPersonnel \
  '1342670|<DEPARTMENT_NUMBER>|<APPOINTMENT>|<LICENSE>|<ST_DATE>|' \
  badge_number 1020 \
  --message "Irving arrests.xlsx writes STUMP,DAVID with badge 1020; TCOLE lists Kenneth D Stump"
```

The source ID is the ID of his Irving row in TCOLE's `Services` sheet: his `PUBLIC_GUID`, Irving PD's TCOLE department number, the appointment and the license as that row writes them, the row's start date (his Irving start is 2008-01-28), and an empty end date because the appointment is open.

- The command exists today. Nothing in `src/cli/cache/` changes. It writes a property correction for that roster record.
- `data generate gov/texas/tcole` applies it and `data up` writes `badge_number` 1020 to his row. It publishes a `correction` annotation on the row with the message, as every `cache set` does.
- The next `data transform gov/irvingtx/arrests` finds badge 1020 on his record at step 1 and links its arrests. `data generate gov/irvingtx/arrests` and `data up` load them.
- When Irving PD answers a case of the list (decision 8), the owner enters the answer with this command.
- To move a badge that is on the wrong officer: `cache unset` it on that officer's record and `cache set` it on the right one, then the same commands.
- A derived badge that is only unset is derived again on the next run, because no officer has it then.

### 7. How a link record is named

The link record of an arrest is named by the booking, the officer and the role: `<Booking_No>|<agency_personnel ID>|<role>`. This is today's name, `<Booking_No>|<agency_personnel ID>`, with the role added, because one officer can have several roles on one booking (decision 3).

A run emits a link for each officer the order gives in that run. Intake never deletes a record, so a link that is loaded is never removed. This change has no rule for a link whose officer a later run gives differently (Non-Goals).

### 8. Annotations and the report

One annotation for each agency with a count, reported as the four arrest findings are (`import-arrest-records` D3).

| Code                                            | Counts                                                         | Message                                                                                                                                      |
| ----------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `arrest_officer_not_matched` (existing)         | Bookings whose arresting officer no step identifies            | Unchanged: "The records for 12 of this agency's arrests name an arresting officer who is not matched to an officer on this agency's roster." |
| `arrest_officer_not_identified` (existing)      | Bookings with no arresting badge and no arresting name         | Unchanged                                                                                                                                    |
| `arrest_badge_without_officer` (new)            | Badge numbers, in any of the four columns, that no officer has | "39 badge numbers in this agency's arrest records are not linked to an officer."                                                             |
| `arrest_assisting_officer_not_matched` (new)    | Bookings whose assisting officer no step identifies            | "The records for 12 of this agency's arrests name an assisting officer who is not matched to an officer on this agency's roster."            |
| `arrest_transporting_officer_not_matched` (new) | Bookings whose transporting officer no step identifies         | "The records for 12 of this agency's arrests name a transporting officer who is not matched to an officer on this agency's roster."          |
| `arrest_booking_officer_not_matched` (new)      | Bookings whose booking officer no step identifies              | "The records for 12 of this agency's arrests name a booking officer who is not matched to an officer on this agency's roster."               |

In each message the number is the count; 12 and 39 are examples. The texts of the last three are the text of `arrest_officer_not_matched` with the role's word in place of "an arresting".

The last three were not asked of the owner. The main session applies the owner's standing rule: an arrest finding is one annotation for each agency with a count. The owner gave that answer four times, for `arrest_without_beat`, `arrest_officer_not_identified`, `arrest_officer_not_matched` and `arrest_without_charge_records` (`import-arrest-records` D3). An outside agent ("AGENT MILLER #X") and a badge no roster officer has (`C1245`) are counted there. No rule names outside agencies.

No annotation counts the rows whose badge is one officer's and whose name is another's.

The transform writes `<state>/arrest-badge-report.json` and logs its totals. The owner asked on 2026-12-24 for "some way to detect when this happens". The report has:

- every badge, with its names, their cells and periods, which names are holders, and whether an officer has it: from an earlier run, derived in this run, or none;
- for a badge with no officer, how many of its names are one roster officer, several, or none, so the owner knows what to set;
- every badge that two people at the agency hold;
- every officer seen with more than one badge, with the cells and the period of each;
- for each role, the cells that no step identified, most frequent first;
- every pair of a badge and a name where the badge is one officer's and the name is another's.

The report also holds the list for Irving PD: every case that the file cannot settle, each with its kind, its badge, its names, their cells and periods. The owner asked for "a data request to Irving PD asking about every single data error in the arrest or other data supplied by irving pd so these issues can be resolved by them". The kinds:

- a badge with more than one holder (1249, 1360);
- a badge whose holder is no roster name (1020 "STUMP,DAVID", 1266 "DERONCEY,MATHEW");
- an officer seen with more than one badge, also when one of them is set (Lecroy: 1209, C2321, C2038; Nash: 470, R470);
- a name on a badge inside another name's period (badge 1266, "WAGNER,ANIBAL" on 1 row);
- a badge value that starts with a letter, with the columns it is in and its number of cells (`C1245`, `R470`, `X`);
- a badge value that is only in the `booking officer` column and that no officer has.

The transform writes the list on every run, so it is made again after a new acquire or after the owner sets a badge. A badge that is on an officer's record is no longer on the list as a badge with more than one holder or as a badge whose holder is no roster name. The list is added to the owner's records request to Irving PD: `import-arrest-records` task 5.1, the request for the sworn roster with employee numbers and badge numbers. The request document is drafted outside this change.

The report names an officer by the source's own ID only (ADR 0023). It holds officer names from the workbook, which are public, and no arrestee data.

### 9. The site's arrest counts keep their meaning

An officer's arrest total and the arrest views (`site_arrest_coverage`, `site_arrest_breakdown`) count arrests where the officer is the arresting officer, as today. The migration changes the views to read `arrest_agency_personnel` rows with `role` `arresting` only. Links with the other roles are stored and not counted there. Showing them on the site is a later decision.

`agency_personnel.badge_number` is already in the site's views (`headline_badge_number`). Where the site shows it, it now shows Irving's badges. A cross-repo note goes to `policeconduct.org`.

### 10. What does not change

- The rules of `resolvePersonnel` and every saved name match.
- The cache commands.
- `agency_personnel.employee_number` and the roster request to Irving.
- The source text on `arrest`.

## Risks / Trade-offs

- [A badge derived for the wrong officer] → Task 2.1 runs the transform on a throwaway copy of the workspace and the owner reads the report before the real run. Afterwards the owner corrects it with `cache unset` and `cache set`; links that are already loaded for the first officer are not removed (decision 7).
- [A badge reused by a second officer] → The record holds the current badge, with no dates (owner, 2026-11-22). A badge with more than one holder is never set from the file; it waits for Irving PD. After the owner sets it, all arrests with that badge link to that officer.
- [167 badges wait for Irving PD] → Until the owner sets them, their arrests link by the name step, as today.
- [Building the chain again from an empty workspace] → Badges are derived again, against the roster of that day. The saved name matches stay; a derived badge is kept only by the chain and the database.
- [Two sources write `badge_number`] → TCOLE's records have no badge, so they never overwrite it. A `cache set` on the roster record overwrites a derived badge, which is what a correction is for. A derived badge never overwrites anything (decision 4, step 6).
- [The exact-name rule is a second name rule beside `resolvePersonnel`] → It is in shared code, is used only for the first derivation of a badge, and is the rule of the owner's card: "the name on that badge matches exactly one Irving officer".
- [The report cannot show TCOLE IDs] → A source sees only its own IDs. The owner looks up the officer in the TCOLE roster.

## Migration Plan

1. Build the change, with the migration for `arrest_agency_personnel.role` and the views.
2. Owner: `data acquire gov/irvingtx/arrests`.
3. `data transform gov/irvingtx/arrests` on a throwaway copy of the workspace. The owner reads the report and the comparison with today's links.
4. Owner: transform, generate and `data up` for `gov/irvingtx/arrests`. This writes the derived badges and the links.
5. Owner: add the report's list for Irving PD to the records request (`import-arrest-records` task 5.1).
6. Owner: `cache set` for each badge to add, from Irving's answer, `data generate gov/texas/tcole`, `data up`, then transform, generate and `data up` for `gov/irvingtx/arrests` again.

Rollback: revert the change and its migration before the first import. The tables are empty.

## Open Questions

### For the owner

None.

### Answered

- **Is the badge stored on the officer?** Owner, 2026-12-26: "show the badge on the officer in the database". Decision 1.
- **How does the owner add a badge?** Owner, 2026-12-26: "there is already a way to cache a property for a record". `cache set`, decision 6. The proposals for `cache canonical-id` and `cache alias --existing-namespace` are dropped.
- **What becomes of today's saved name matches for Irving?** Asked whether the badge replaces them (the saved match puts the 127 arrests of badge 1257 on Arturo L Torres; the badge puts them on Arturo Torres), the owner answered, 2026-12-26: "going forward, arrests can match on badge number, TCOLE ID, employee id, and then name, in that order". Decision 2. The saved matches stay and are read at the name step.
- **Several officers have the first and last name on a badge. Which one is it?** Owner, 2026-12-26: "middle initial decides, but also are you 100% sure that they are two different people? they sound like the same person and the records use middle initial inconsistently". They are two people (Measured). Decision 4, step 3.
- **A badge has several names. Which names decide its officer?** Owner, 2026-12-26: "Yes, that rule" (the full quotes are at the top). Decision 4, step 4. Badge 1266 gets no officer until the owner sets it.
- **A badge has more than one holder. Which officer gets it?** Owner, 2026-12-26, on badge 1249: "Sabine may have started after the data from TCOLE was sent, I suspect that is the issue and will continue to happen. Since there is no name to match it to, what do you think you should do?" Then, the same day: "I will have to send that to Irving - same for sabine". No officer from the file. The badge is on the list for Irving PD, and the owner enters Irving's answer with `cache set`. Decision 4, step 5, and decision 8. The options "The last holder" and "The only roster officer among the holders" are dropped.
- **One officer is seen with more than one badge. Which badge goes on the record?** Owner, 2026-12-26: "how the fuck would I know which one is correct? 1289 matches the badge number pattern - I have no idea about C or R prefixes I will have to send that to Irving - same for sabine - so now I need one more bit of output from this task - a data request to Irving PD asking about every single data error in the arrest or other data supplied by irving pd so these issues can be resolved by them" The main session's reading: intake does not decide it. Cells of an officer inside the officer's own period on another badge do not count as a second badge, as the owner's holder rule says of names; Lecroy gets 1209. An officer with more than one badge left gets none; Nash gets none. Every such officer is on the list for Irving PD. Decision 4, step 5. "1289" in the answer is not a badge of the examples; the example's badge with no letter is 1209.
- **What do the letters in a badge value mean?** Not known. Owner, 2026-12-26: "I have no idea about C or R prefixes I will have to send that to Irving". Intake gives them no meaning, and the values are on the list for Irving PD. Decision 4, step 5.
- **A row has the badge of one officer and the name of another. Who is linked?** The officer with the badge. It follows from the owner's rules of 2026-12-26: "the matching going forward needs to be by source id, not name - only the initial matching is by name", and the badge first in the order. Decision 2. No annotation counts these rows.
- **An arrest was linked by name. Later the badge is set and names another officer. Does the arrest move?** Owner, 2026-12-26: "not worth thinking about this right now - unlikely to ever happen". This change builds no rule and no code for the case. What happens to such an arrest is under Non-Goals. The options "It moves" and "It stays" are dropped.
- **Assisting, transporting and booking officers that no step identifies: a count on the agency for each role?** Not asked of the owner. The main session applies the owner's standing rule, "an arrest finding is one annotation for each agency with a count", which the owner gave four times (`arrest_without_beat`, `arrest_officer_not_identified`, `arrest_officer_not_matched`, `arrest_without_charge_records`). One annotation on the agency for each role, with the count. The codes and the message texts are in decision 8. Measured before the name step: 1,448 of 10,427 assisting, 3,557 of 23,143 transporting, 11,307 of 41,211 booking. The option "None" is dropped.
- **Are assisting, transporting and booking officers linked?** Owner, 2026-12-26: "it should include linking N officers with various roles like arresting, assisting, et al". Decision 3.

### For the main session, not the owner

Internal mechanics. The owner's command is settled: `cache set ... badge_number`.

- **How a derived badge reaches the row.** Recommended: a `PATCH` record named by the source's own ID (decision 5), which needs the unbuilt `PATCH` by name. Others: resolve the link at `data generate` by a selector on the agency and `badge_number` (the selector fails on no row, and the later steps of the order would have to move into generate); or a `PATCH` by a selector on names (it cannot tell the two Arturo Torres rows apart).
- **Is the first derivation also saved in the call cache**, as a name match is, so that building the chain again gives the same badges? Recommended: no; it would be a second record of the fact.
- **`role` as text with a check**, as the other text columns of the arrest migration are checked, or as an enum.
- **A badge on the rows of two people** identifies nobody and is in the report (decision 2). The other choice is to stop the transform.
