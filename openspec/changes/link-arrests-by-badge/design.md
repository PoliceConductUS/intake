## Decisions made by the owner

On 2026-12-26 unless a date is given.

- "use the badge list to link officers".
- "I think that needs to come out of irvingtx source in some way - the file needs to be part of an acquire,etc - everything follows the same workflow". "it can be input, but the first version can and should be derrived from the existing doc - adding more can be done via cache and the cli, right? the matching going forward needs to be by source id, not name - only the initial matching is by name".
- "show the badge on the officer in the database".
- "there is already a way to cache a property for a record".
- More officers than the arresting one: "it should include linking N officers with various roles like arresting, assisting, et al".
- One holder of a badge at a time: "I assume badge numbers can be reissued but only one is active at a time - in this case, does the data support that? if not, if they have overlapping service time for example, they don't set wagners badge number since it is only one instance". Asked "A badge has one holder at a time. A name that appears on a badge only inside another name's period (Wagner's 1 row on badge 1266) does not set the badge. The holder is the name whose rows cover the period.", the owner chose "Yes, that rule".
- A name on a badge that is no roster name, on badge 1249 ("HOPSON,SABINE", then "BROWN,SABINE", then "FOUST,SABINE"; only "FOUST,SABINE" is a roster name): "Sabine may have started after the data from TCOLE was sent, I suspect that is the issue and will continue to happen. Since there is no name to match it to, what do you think you should do?"
- An officer seen with more than one badge (Dylan L Lecroy: 1209 on 798 entries, C2321 and C2038 on 1 each; Clay S Nash: 470 from 2020-07 to 2023-02 and R470 from 2021-12 to 2025-08): "how the fuck would I know which one is correct? 1289 matches the badge number pattern - I have no idea about C or R prefixes I will have to send that to Irving - same for sabine - so now I need one more bit of output from this task - a data request to Irving PD asking about every single data error in the arrest or other data supplied by irving pd so these issues can be resolved by them"
- Two officers with one first and last name: "middle initial decides, but also are you 100% sure that they are two different people? they sound like the same person and the records use middle initial inconsistently". They are two people (Measured).
- The first match of a badge by name, from the card answer "Automatic, plus your fills": "Intake sets the badge on an officer when the name on that badge matches exactly one Irving officer."
- 2026-11-22: "agency_personnel.badge_number is the current badge - historical badge numbers are not needed yet".
- 2026-12-20, 2026-12-24: a name match is saved and "once matched, it should never move". "I never said, including "no officer found" - only matches stay fixed".
- 2026-12-24, on the merged Arturo Torres profile: "this is bad and needs a manual fix - it also needs some way to detect when this happens".
- An arrest was linked by name, and later the owner sets the badge and it names another officer: "not worth thinking about this right now - unlikely to ever happen".
- The badge is today's bridge, not the lasting link: "whoa, linking by badge all we can do today - but that is not the long term path -- there needs to a an id linking them together in the future - so update the cache now, and maybe insert TCOLE ids into the spreadsheet now so it continues to work - but going forward the source will match by the earlier described algorithm".
- Superseded on 2026-12-27 by the next two answers: "going forward, arrests can match on badge number, TCOLE ID, employee id, and then name, in that order".
- 2026-12-27, the mechanism: "I think of it as two things - the badge number on the agency_personnel record - and the way the Irving PD source links an arrest record to an agency_personnel id - I told you the heirarchical algorithm for matching but I can simplify it even further - match by TCOLE ID only - so the arrest data needs a new optional column to contain TCOLE ID - you fill in the correct TCOLE ID for eash record with a definitive match between the arrest and the officer".
- 2026-12-27, on the main session's summary "No badge step, no employee ID step, no name step. The old saved name results are left alone and no longer used for Irving.": "that is a bit too far - I suspect there are matches that can be made by name alone or some other unambigious value of another field - then cache that match and update the spreadsheet also".
- 2026-12-27, on an arrest that is linked to the wrong officer: "correcting matches retroactivley is out of scope for 2026".
- 2026-12-27, asked "43 records have one officer's name and another officer's badge (example: booking 2600762, WYRICK,DAMIEN with badge 1396, which is Nathan Boehringer's; Wyrick's own badge is 1398). The Irving request already asks which is correct on each one. Until Irving answers, what should the import do with these 43?": "Link to the named officer".
- Standing rules: an officer lookup always includes the agency; data changes only through the intake CLI; workspace state is never edited by hand; no database row ID in code or config; the site is a view of the database; an arrest finding is one annotation for each agency with a count; no backward compatibility.

What follows from the two answers of 2026-12-27 is the main session's reading, not an owner quote:

1. There are two separate things. The first is the badge number in the column `agency_personnel.badge_number`. The second is how `gov/irvingtx/arrests` links an arrest to an `agency_personnel` row. The first is never read for the second.
2. An arrest is linked to an officer by the TCOLE ID (`PUBLIC_GUID`) on the arrest record, and by nothing else. Each officer of a booking (arresting, assisting, transporting, booking) has its own optional TCOLE ID.
3. The TCOLE ID of an officer entry is filled by intake when the badge or the name of the entry names one officer of the agency. When the badge names one officer and the name another, the entry is the named officer's (owner, 2026-12-27: "Link to the named officer"). When the badge names an officer and the name is written and names nobody, the entry stays empty. A match is saved, so that it is made once and does not move, and it is written into the TCOLE ID file of the source ("the spreadsheet"). Irving's workbook is evidence and is not edited.
4. The order of 2026-12-26 (badge, TCOLE ID, employee ID, name) is no longer how an arrest is linked. The badge and the name are now two ways to fill a TCOLE ID.
5. Intake does not decide a case the file cannot settle. Every such case is a question for Irving PD and goes on a list (decision 8). Intake gives a letter at the start of a badge value (`C`, `R`, `M`, `X`) no meaning.

## Open questions

Open questions: none.

The last one, "Does a name match that an earlier run saved fill the TCOLE ID, when the name fits no officer letter for letter?", is settled under Answered at the end. The owner was not asked it. The main session applies the owner's standing rule of 2026-12-20 and 2026-12-24: "once matched, it should never move".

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

What exists today, read in the code on 2026-12-27:

- **The TCOLE ID.** In `gov/texas/tcole` the source name of a `Personnel` record is the officer's `PUBLIC_GUID`, and the source name of an `AgencyPersonnel` record is `PUBLIC_GUID|DEPARTMENT_NUMBER|APPOINTMENT|LICENSE|ST_DATE|END_DATE` (`sources/gov/texas/tcole/transform.ts`). No database column holds the `PUBLIC_GUID`. Intake's source-name mapping (ADR 0008), in the workspace under `state/intake/namespaces/gov/texas/tcole/Personnel/`, maps each `PUBLIC_GUID` to the person's record, and `data reset` keeps it.
- **Saved name matches.** The shared name matching saves each match it makes as a `CallResult` file under `state/intake/namespaces/gov/irvingtx/arrests/CallResult/` (`shared-officer-matching` decision 25). The key is the source, the agency and the name text; the value is the officer's `agency_personnel` row, by the source's own ID (ADR 0023). `data reset` keeps these files. Irving has 664 files for 332 name texts.
- **`cache set`.** `cache set <namespace> <kind> <source-id> <property> <value> --message "..."` saves a correction for one record of one source. `data generate` of that source applies it to that source's record. A correction saved for one source is never applied to a record of another source (`src/cli/import/artifacts/config.ts`, `data-context.ts`).
- **Two sources that write one column.** No rule says which source owns a column of a row. `data generate` of a source compares the row with that source's values and writes the difference; a field the source does not supply is left as it is (`src/cli/import/artifacts/facades/entity-facade.ts`). So when two sources supply different values for one field, each `data generate` writes its own value over the other's.
- **A partial update of a row another source made.** A record with `metadata.action: PATCH` names its row with a selector: equal column values, and the same on the linked agency and person (ADR 0034). A selector by names cannot tell the two Arturo Torres rows apart. Naming the row by the source's own ID of it is declared and not built: `resolver-kit.ts:facadeSelectorOrIdResolver` throws "not yet implemented".

`agency_personnel.badge_number` exists (`text null`) and is empty for Irving. The transform data context already reads Irving's `agency_personnel` rows from the database (`src/cli/transform/personnel-resolver.ts`).

The arrest tables are empty. The first import of the workbook has not run.

### Measured

Measured on 2026-12-26 on the acquired workbook, against the 496 people of the Irving PD TCOLE roster, with throwaway scripts. The roster is the one in the local database on that day: the `gov/texas/tcole` acquire of 2026-08-25 (workspace folder `command/2026-08-25T22-25-07-031Z-z8jcofzm0onuzg52b3dmsifz/gov/texas/tcole/output`), transformed on 2026-12-23. Task 7.2 repeats every count with intake's code before anything is imported, and compares them with "Expected numbers of the practice run" below.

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

The plain case of a badge (decision 1), measured two ways:

| Result                                                              | Columns D and E only | With N and O |
| ------------------------------------------------------------------- | -------------------- | ------------ |
| Pairs of a badge and a name, as the cells write them                | 682                  | 756          |
| Badges                                                              | 459                  | 490          |
| One holder, who is a roster officer                                 | 315                  | 331          |
| Of those: the plain case, **the badge is set**                      | 312                  | 323          |
| Of those: cells of an officer inside that officer's own other badge | 3                    | 4            |
| Of those: an officer seen with more than one badge                  | 0                    | 4            |
| One holder, who is no roster name                                   | 130                  | 145          |
| More than one holder                                                | 14                   | 14           |
| Officers who get a badge                                            | 312                  | 323          |

323 badges are the plain case (decision 1), one for each of 323 officers. The other 167 badges wait for Irving PD. This is a throwaway measurement; task 7.2 repeats it. Two earlier counts are replaced: 331, which counted every badge with one holder who is a roster officer, and 339, which also gave a badge with more than one holder to the roster officer named on it.

The 8 badges with one holder, who is a roster officer, that are not set:

- 4 are cells of an officer inside that officer's period on another badge. Dylan L Lecroy: badge 1209 in 798 cells from 2020-01-02 to 2026-04-28; C2321 in 1 cell on 2024-01-11; C2038 in 1 cell on 2024-03-12. Nicholas C Resor: 1273 in 264 cells; 542 in 1 cell on 2025-06-19. Collin N Seaton: 1229 in 297 cells; 1221 in 1 cell on 2022-04-29. Badges 1209, 1273 and 1229 are set. C2321, C2038, 542 and 1221 are not.
- 4 belong to 2 officers seen with more than one badge. Clay S Nash: 470 in 7 cells from 2020-07-26 to 2023-02-15, R470 in 6 cells from 2021-12-02 to 2025-08-01. Mark W Allen: 415 in 1 cell on 2020-09-27, R415 in 2 cells from 2021-01-17 to 2021-03-07. None of the four is set.

The 14 badges with more than one holder, with N and O. None is set:

- 5 have one roster officer among the holders. 1249: "HOPSON,SABINE", "BROWN,SABINE", then "FOUST,SABINE" (Sabine M Foust). 1134: "GREENE,MADDISON", then "STONE,MADDISON". 1274: "NISSEN,AMANDA", then "SEATON,AMANDA". 1063: "HALL,SAMUEL" in 1 cell, then "HALL,SAMUEL D". 1426: "CASTANEDA,CRYSTAL" from 2024-12-26 to 2026-02-27, then "RIVAS,CRYSTAL" from 2026-03-01, which is no roster name.
- 3 have two roster officers in turn. 1360: "GANNAM,ANDREW" in 1 cell on 2022-06-19, then "MITCHELL,JAYSON" in 479 cells from 2022-06-22. 1384: "VIDAURRI,BETHANY" in 1 cell on 2023-04-15, then "GRIEGO,STEVEN" in 219 cells from 2023-04-17. 1107: "FRULLA,JANAYA" in 11 cells from 2020-01-17 to 2025-02-13, then "DONAHUE,LANA" in 1 cell on 2025-02-14; Lana Donahue's other badge is 1351, in 187 cells.
- 6 have no roster name among the holders: `X`, `X8313` and `X27909`, and 798, 995 and 1012.

TCOLE has Sabine M Foust (`PUBLIC_GUID` 1606587) at Irving PD since 2019-04-04. The roster has no Sabine Hopson and no Sabine Brown.

Badge values that start with a letter: the four columns hold 583 distinct badge values, and 130 start with a letter. `C`: 101 values, 90 of them only in the `booking officer` column. `X`, `XX`, `XXX` and `XP`: 19. `M`: 7. `R`: 2. `F`: 1. 40 of them have a name beside them. None is the plain case.

No badge has two names with the same period.

The pair counts, settled on 2026-12-27 with a second throwaway script: the cells of D and E, N and O write 756 different pairs of a badge and a name on 490 badges. When two spellings that read as the same name are one name ("MALONE,KARLI" and "MALONE, KARLI"; "LOPEZ,ROBERTO JR." and "LOPEZ,ROBERTO JR"), there are 729 pairs on the same 490 badges. The second script gives the same 331, 323, 4, 4, 145 and 14 as the table. An earlier count of 757 pairs and 492 badges is not reproduced and is dropped.

The second script gave 730 for that number, and 730 was the expected number E3 until the practice run of 2026-12-27, which gives 729. The owner corrected E3 to 729 on 2026-12-27. The cause: the second script kept one space inside a name, so it counted badge X "S.COOPER" (transporting, 1 cell) and "S. COOPER" (arresting, 1 cell) as two names. By the rule of this design, spaces do not count, so they are one name. The three counts on the workbook are 756 pairs as the cells write them, 730 by the second script, and 729 by the rule and by the code. The difference changes no link.

How each officer entry gets a TCOLE ID (decision 3), measured on 2026-12-27 with a throwaway script on the acquired workbook, the 496 people of the roster and the 664 saved name match files. An officer entry is one officer in one role on one booking. Task 7.2 repeats every count with intake's code. The numbers are the ones of the practice run of 2026-12-27 made after the owner's answer "Link to the named officer"; before that answer the 60 entries whose badge is one officer's and whose name is another's were empty.

| Role         | Entries | By badge and name | By badge alone | By name alone | By a saved name match | Filled | Empty  |
| ------------ | ------- | ----------------- | -------------- | ------------- | --------------------- | ------ | ------ |
| Arresting    | 41,211  | 33,383            |                | 720           | 519                   | 34,622 | 6,589  |
| Assisting    | 10,427  | 8,964             |                | 126           | 151                   | 9,241  | 1,186  |
| Transporting | 23,143  | 19,572            |                | 141           | 337                   | 20,050 | 3,093  |
| Booking      | 41,211  |                   | 29,904         |               |                       | 29,904 | 11,307 |

- 344 officers get a TCOLE ID on at least one entry. 331 officers are an arresting officer.
- Filled with the named officer where the badge is another officer's plain-case badge: 43 arresting, 10 assisting and 7 transporting entries, on 56 pairs of a badge and a name. 58 are filled by the name alone. Example: badge 1198, the plain-case badge of one officer, with the name "KENNEMUR,JERROD" on 2 bookings, filled with Jerrod T Kennemur. 2 are filled by a saved name match, because the name fits no officer letter for letter: booking 2506865, arresting, badge 1262 with "GUTIERREZ,MONA", filled with Ramona Gutierrez; booking 2005393, assisting, badge 1259 with "WEINSCHREIDER,JOSH", filled with Joshua G Weinschreider.
- Empty because the badge is a plain-case badge and the name is no officer's name and has no saved name match: 19 arresting, 5 assisting and 7 transporting entries. Example: badge 1151 with the name "MEHDI".
- Filled by the name where the entry's badge is no plain-case badge and the officer's own plain-case badge is another badge: 10 arresting, 2 assisting and 3 transporting entries. Example: the 1 arrest with badge 1266 and the name "WAGNER,ANIBAL" is filled with Anibal J Wagner, whose badge is 1231.

Today's links against the links after this change, for the arresting officer. Today the name matcher links 34,622 of the 41,211 bookings to 330 officers.

| Of today's 34,622 linked arrests           | Arrests |
| ------------------------------------------ | ------- |
| Keep their officer                         | 34,495  |
| Lose their officer: the entry is empty     | 0       |
| Change their officer                       | 127     |
| Arrests with no officer today that get one | 0       |
| Linked arrests after the change            | 34,622  |

- The 127 that change are the arrests with badge 1257 and the name "TORRES,ARTURO". Today they are on Arturo L Torres; after the change they are on Arturo Torres. Arturo L Torres goes from 345 arrests to 218: 217 with badge 1268, and 1 with badge 1382, which is one of the 43 below.
- No arrest loses its officer. The 43 arresting entries whose badge is one officer's and whose name is another's keep the named officer, who has them today (owner, 2026-12-27: "Link to the named officer"). Before that answer they were empty and the 43 arrests lost their officer.
- After the change 331 officers have arrests: today's 330 and Arturo Torres. 329 officers have the same number today and after; the other 2 are Arturo L Torres and Arturo Torres.
- Without the saved name matches, which is not what this design does (Answered): 34,103 arresting entries are filled, 33,976 arrests keep their officer, 519 lose it, 127 change, and 321 officers have arrests. The 519 arrests that lose their officer are on 11 names that fit no officer letter for letter and were matched by the name matcher: "WEINSCHREIDER,JOSH" (234), "MARKOVIC,CHRIS" (78), "PATTERSON,ED" (60), "LAWLESS,TIM" (60), "GUTIERREZ,MONA" (32), "RIDER,CHRISTOPHER" (18), "SMITH,REGGIE" (16), "STANDLEE,JIM" (11), "JOHNSON,KEN" (4), "KIERNAT,BILL" (4), "HALL,SAMUEL" (2).

Other examples:

- Badge 1020 has only "STUMP,DAVID" (33 arresting rows). The roster has only Kenneth D Stump (`PUBLIC_GUID` 1342670).
- The roster has Matthew R DeRoncey and Anibal J Wagner. "DERONCEY,MATHEW" is no roster name letter for letter.

### Expected numbers of the practice run

Task 7.2 compares the practice run with this table, number by number. The numbers are the ones measured above, against the roster named above (496 people), with the saved name matches filling a TCOLE ID (Answered). A number of the run that is not equal to its expected number stops the work (task 7.2). E12, E13, E14, E16, E20, E21 and E22 were changed on 2026-12-27 after the owner's answer "Link to the named officer". Before it they were: E12 41,211; 33,383; 678; 518; 6,632. E13 10,427; 8,964; 117; 150; 1,196. E14 23,143; 19,572; 134; 337; 3,100. E16 the same 43; 10; 7, all empty. E20 34,452; 43; 127. E21 34,579; 331. E22 291. E17 is 344 before and after: every officer named on the 60 entries has a TCOLE ID on another entry.

| ID  | Number                                                                                                                                   | Expected                        |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| E1  | Bookings                                                                                                                                 | 41,211                          |
| E2  | Pairs of a badge and a name, as the cells write them                                                                                     | 756                             |
| E3  | Pairs of a badge and a name, two spellings of one name counted once                                                                      | 729                             |
| E4  | Badges with a name beside them                                                                                                           | 490                             |
| E5  | Badges with one holder, who is a roster officer                                                                                          | 331                             |
| E6  | Badges of the plain case                                                                                                                 | 323                             |
| E7  | Officers whose `badge_number` the run sets                                                                                               | 323                             |
| E8  | Badges not the plain case: cells of an officer inside that officer's own other badge                                                     | 4                               |
| E9  | Badges not the plain case: of an officer seen with more than one badge (Nash, Allen)                                                     | 4                               |
| E10 | Badges with one holder, who is no roster name                                                                                            | 145                             |
| E11 | Badges with more than one holder                                                                                                         | 14                              |
| E12 | Arresting entries: all; by badge and name; by name alone; by a saved name match; empty                                                   | 41,211; 33,383; 720; 519; 6,589 |
| E13 | Assisting entries: all; by badge and name; by name alone; by a saved name match; empty                                                   | 10,427; 8,964; 126; 151; 1,186  |
| E14 | Transporting entries: all; by badge and name; by name alone; by a saved name match; empty                                                | 23,143; 19,572; 141; 337; 3,093 |
| E15 | Booking entries: all; by badge alone; empty                                                                                              | 41,211; 29,904; 11,307          |
| E16 | Entries whose badge is one officer's and whose name is another's, each filled with the named officer: arresting; assisting; transporting | 43; 10; 7                       |
| E17 | Officers with a TCOLE ID on at least one entry                                                                                           | 344                             |
| E18 | People of the Irving PD roster the run compared against                                                                                  | 496                             |
| E19 | Today's links: officers; linked arrests                                                                                                  | 330; 34,622                     |
| E20 | Of today's linked arrests: keep; lose; change their officer                                                                              | 34,495; 0; 127                  |
| E21 | Linked arrests after; officers with arrests after                                                                                        | 34,622; 331                     |
| E22 | Officers with the same number of arrests today and after                                                                                 | 329                             |

E2 to E4 are settled (Measured): two throwaway scripts give 756 and 490, and E3 is 729, the count by the rule (the second script gave 730; see Measured). Task 7.2 still counts E2 a second time, with a script that uses none of intake's code, before the practice run.

## Goals / Non-Goals

**Goals:**

- Show the badge on the officer's `agency_personnel` row.
- Link each Irving arrest to its arresting, assisting, transporting and booking officers, by the TCOLE ID on the arrest record and by nothing else.
- Fill the TCOLE ID of an officer entry when the badge or the name of the entry names one officer of the agency. Save the match and write the TCOLE ID into the TCOLE ID file.
- Let the owner fill the TCOLE ID of an officer entry that has none, in the TCOLE ID file, and set or correct a badge number with `cache set`.
- List every case that waits for Irving PD.

**Non-Goals:**

- Other agencies' arrest files. Only `gov/irvingtx/arrests` changes.
- Badge history with dates (owner, 2026-11-22).
- A new cache command or a new option of a cache command.
- Any change to the rules of the shared name matching or to a saved name match.
- A link from a badge to an officer that is kept anywhere. No file, no cache entry and no column says "badge 1257 is Arturo Torres" for the purpose of linking.
- A change to Irving's workbook.
- Correcting a match that is already made and loaded. Owner, 2026-12-27: "correcting matches retroactivley is out of scope for 2026". What that means here:
  - This change fills a TCOLE ID for officer entries that have none. Once `data up` has loaded the link of a booking and role, this change has no way to move that link to another officer and no way to remove it.
  - Changing or emptying the TCOLE ID of an already-linked booking and role in the TCOLE ID file is not a supported correction. The link record is named by the booking, the officer and the role (decision 4), and intake never deletes a record. So a changed TCOLE ID adds a second link, to the second officer, and the earlier link stays: the arrest has two officers in that role. An emptied TCOLE ID that nothing fills again leaves the earlier link as it is.
  - The run does not stop and repairs nothing. The badge report lists every such booking and role with both officers (decision 8), so it is seen.
  - A wrong fill is put right before the first import: the owner reads the TCOLE ID file of the practice run (task 7.3) and places a copy with the right TCOLE ID before the real run.
- An arrest filled by the name alone whose badge the owner later sets, with `cache set`, on another officer. The badge number links nothing (decision 2), so the arrest keeps the officer of its name. Owner, 2026-12-26, on this case: "not worth thinking about this right now - unlikely to ever happen". This change has no rule and no code for it.

## Decisions

### 1. The plain case of a badge

Two things use this rule: the badge number on the officer's row (decision 2) and the filling of a TCOLE ID by a badge (decision 3). The transform gives the data context every officer entry of the file that has a badge and a name: the badge, the name and the `Arrest_Date`, from columns D and E, N and O. Column P has no name. The data context decides, for each badge, whether it is the plain case and whose it is:

1. **Read each name** as "LAST,FIRST MIDDLE", with a suffix as the shared name matching reads one. A suffix at the end of an officer's stored last name ("Smith Jr") is read out of it the same way, so the stored last name compared in step 2 is "Smith". When several officers have the first and last name, the suffix decides first: "SMITH,JOHN JR" is John Smith Jr and "SMITH,JOHN" is John Smith. When one officer has the first and last name, the suffix is not compared: "SMITH,JOHN" is John Smith Jr when he is the only John Smith. A V or an I at the end of a last name is read one way on both sides: "SMITH V,JOHN" is the officer whose stored last name is "Smith V". A name with no comma is no officer. Two spellings that read as the same name are one name on a badge: "MALONE,KARLI" and "MALONE, KARLI"; "LOPEZ,ROBERTO JR." and "LOPEZ,ROBERTO JR".
2. **Compare it with the agency's officers, and no other agency's.** The first name and the last name must be the same as the officer's stored names. Capitals, accents and punctuation do not count; spaces and hyphens in a last name do not count. No short name, no initial and no other variant fits: "MATHEW" is not Matthew, and "DAVID" is not Kenneth D. This is the exact-name rule.
3. **The middle initial decides** when several officers of the agency have that first and last name (owner: "middle initial decides"). A middle initial in the source name must fit the officer's middle name. A source name with no middle name is the officer with no middle name, when there is exactly one. "TORRES,ARTURO L" is Arturo L Torres; "TORRES,ARTURO" is Arturo Torres. The suffix and the middle initial narrow together: the suffix does not give a source name to an officer whose middle name the source name's middle initial does not fit. With John Smith and John B Smith Jr on the roster, "SMITH,JOHN B" is John B Smith Jr, and "SMITH,JOHN X" is no officer. When exactly one officer has that first and last name, a middle initial in the source name that conflicts with the officer's stored middle name fits nobody: with only Arturo L Torres on the roster, "TORRES,ARTURO X" is no officer, and the entry stays empty like any other entry with no officer. A source name with no middle initial is that one officer, and so is a source name with a middle initial when the officer has no middle name stored.
4. **One holder at a time** (owner: "Yes, that rule").
   - The period of a name on a badge is from the first to the last `Arrest_Date` of the cells with that badge and that name. Both dates are part of the period. Every row has an `Arrest_Date`.
   - A name whose cells all fall inside the period of another name on that badge is not a holder. Every other name on the badge is a holder. The number of cells does not decide.
   - Two names with the same period on a badge are each inside the other's period. Neither is a holder. No badge in the file is like this.
5. **The plain case** is all of:
   - The badge has exactly one holder.
   - The holder's name is the name of exactly one officer of the agency (steps 2 and 3).
   - That officer is the one holder of no other badge that counts. A second badge counts only when the officer is the one holder of it (step 4). A badge the officer holds with another holder does not count, and a badge on which the officer's cells all fall inside another name's period is a stray and counts for nothing. Jeremy Baltazar holds 1207 and has one transporting cell on 1469 on 2026-04-21, after his last cell on 1207; he is no holder of 1469, so 1207 is the plain case. Of the badges the officer is the one holder of, a badge whose cells are inside the officer's own period on another of them does not count as a second badge. Dylan L Lecroy is seen with badge 1209; his 1 cell with C2321 and his 1 cell with C2038 are inside his period on 1209. When more than one badge is left for an officer, none is the plain case: Clay S Nash, 470 and R470.

Every other badge is not the plain case and waits for Irving PD (decision 8): a badge with more than one holder, whatever the names are (1249, 1360); a badge whose holder is no roster name (1020, 1266); a badge with cells of an officer inside that officer's other badge (C2321); the badges of an officer seen with more than one (470, R470).

Intake gives a letter in a badge value no meaning. A badge is compared as the source wrote it, and `C2321`, `R470` and `X` are badge values like `1209`. This rule has no line for letters. In the file no value with a letter is the plain case (Measured).

| Badge | Names                                                              | Result                                           |
| ----- | ------------------------------------------------------------------ | ------------------------------------------------ |
| 1257  | "TORRES,ARTURO"                                                    | The plain case: Arturo Torres                    |
| 1268  | "TORRES,ARTURO L"                                                  | The plain case: Arturo L Torres                  |
| 1020  | "STUMP,DAVID"                                                      | No roster name. Not the plain case               |
| 1266  | "DERONCEY,MATHEW" 280 rows, "WAGNER,ANIBAL" 1 row inside           | The holder is no roster name. Not the plain case |
| 1249  | "HOPSON,SABINE", "BROWN,SABINE", "FOUST,SABINE", one after another | Three holders. Not the plain case                |
| 1209  | "LECROY,DYLAN"                                                     | The plain case: Dylan L Lecroy                   |
| C2321 | "LECROY,DYLAN" 1 cell, inside his period on badge 1209             | Not the plain case                               |
| 470   | "NASH,CLAY"; badge R470 has "NASH,CLAY" too, and the periods cross | 470 and R470 are not the plain case              |

The rule is worked out from the whole file and the roster on every run. Nothing saves "this badge is this officer's". What is saved is in decisions 2 and 3: the badge number on the officer's row, and the match of an officer entry.

### 2. Thing 1: the badge number on the `agency_personnel` record

`agency_personnel.badge_number` holds the officer's badge so that it is shown with the officer (owner: "show the badge on the officer in the database"). It is a column value and nothing more. Nothing reads it to link an arrest.

**Intake sets it for the plain case.** For each plain-case badge whose officer's row at the agency has an empty `badge_number`, the Irving transform emits one `AgencyPersonnel` record: a partial update (`metadata.action: PATCH`) of that row that sets `badge_number` to the badge and nothing else. `data generate gov/irvingtx/arrests` and `data up` write it. The recorded change sets `badge_number` and records its source under the `badge_number` key of the row's `data_source_values`, as the import records the source of every field's value: the value, and `source_namespace` `gov/irvingtx/arrests`. No other key of `data_source_values` changes. 323 rows are set in the first run (Measured).

**Intake never changes a badge number that is there.** The data context reads the row. When `badge_number` already has a value, the transform emits no update for that row, whether the value is the plain-case badge or another one. When it is another one, the badge report lists the officer with both values.

**The owner sets or corrects any other badge number with the existing command.** For "badge 1020 at Irving PD is Kenneth D Stump (TCOLE `PUBLIC_GUID` 1342670)":

```bash
npm run cli -- cache set gov/texas/tcole AgencyPersonnel \
  '1342670|<DEPARTMENT_NUMBER>|<APPOINTMENT>|<LICENSE>|<ST_DATE>|' \
  badge_number 1020 \
  --message "Irving PD's arrest file writes badge 1020 beside STUMP,DAVID; Irving PD confirmed that this is Kenneth D Stump."
npm run cli -- data generate gov/texas/tcole
npm run cli -- data up
```

The ID in quotes is the source ID of his Irving row in TCOLE's `Services` sheet: his `PUBLIC_GUID`, Irving PD's TCOLE department number, the appointment and the license as that row writes them, the row's start date (his Irving start is 2008-01-28), and an empty end date because the appointment is open. The message is published with the correction's annotation, as for every `cache set`. No command changes.

**How the two live together**, as the code does it today (Context):

- The owner's `cache set` is a correction of the TCOLE record. TCOLE's own record has no badge, so the correction fills it, and `data generate gov/texas/tcole` writes the owner's value to the row, also over a value that the Irving source wrote before.
- Without the rule "intake never changes a badge number that is there", the next `data generate gov/irvingtx/arrests` would write the plain-case badge back, and the two sources would write over each other on every run, because no rule says which source owns the column. With the rule, the Irving source sees a filled `badge_number` and emits nothing. The owner's value stays.
- After a `data reset`, TCOLE's records are loaded before Irving's arrests, with the owner's corrections. A corrected row has its value when the Irving transform runs, and is left alone. A row with no correction is empty and gets its plain-case badge again.
- To change a badge number that intake set, the owner runs the same `cache set` command. To change the owner's own earlier value, the owner adds `--force`, as for every correction.

**How the row is named.** The record names the row by the source's own ID of it, which the data context gives the source (ADR 0023). `PATCH` by that name is declared in the record metadata and is not built (Context). This change builds it: the name is looked up in the source-name mapping, an unmapped name fails, and no ID is made. A `PATCH` by a selector on names is not used, because it cannot tell the two Arturo Torres rows apart.

The badge on the row publishes no annotation of its own.

This replaces the text of `import-arrest-records` that says only a roster fills `badge_number` and "Intake SHALL NOT infer a number" (task 1.1).

### 3. Thing 2: an arrest is linked by the TCOLE ID on the arrest record

Each officer entry of a booking has an optional TCOLE ID: the `PUBLIC_GUID` of the officer. The roles and their columns are in decision 4.

**The link.** The transform links an officer entry when it has a TCOLE ID, and only then. The data context finds the person whose TCOLE roster `Personnel` record has that `PUBLIC_GUID`, through the source-name mapping of `gov/texas/tcole`, and takes the person's `agency_personnel` row at the arresting agency. When the person has several rows there, it is the row that started last (`shared-officer-matching` decision 16). The data context does this as root intake, which owns identity across sources (ADR 0015); the source reads no other namespace and gets the source's own ID of the row (ADR 0023). An entry with no TCOLE ID is not linked, and its booking is counted in the annotation of its role (decision 8).

`gov/irvingtx/arrests` no longer calls `resolvePersonnel`. No badge, no name and no employee number links an arrest.

**Where a TCOLE ID comes from.** In this order:

1. **The TCOLE ID file** (decision 5), when a person placed one and its row for the entry has a TCOLE ID.
2. **A saved match** of the entry's badge and name, from an earlier run (below).
3. **Filling**, by the data context, on every run, for every entry that still has no TCOLE ID: new bookings of a later export, and entries whose officer was added to the roster later.

When Irving's export has its own column with a TCOLE ID or another officer ID, the source reads that column, and the filling and the TCOLE ID file are no longer needed. That is the lasting path (owner: "there needs to a an id linking them together in the future").

**The filling rule.** Irving's file has two values that can name an officer: the badge and the name. No other field of the file names an officer. Always among the officers of the arresting agency:

- The badge names an officer when it is a plain-case badge (decision 1).
- The name names an officer when it is the name of exactly one officer by the exact-name rule, with the middle initial deciding (decision 1, steps 1 to 3). When it is not, and an earlier run saved a name match for that name text at the agency, the name names the officer of that saved match (Answered: the owner's standing rule "once matched, it should never move"). A saved name match is read only then: never for a name that is an officer's name by the exact-name rule.

| The badge names | The name names                   | The TCOLE ID is                                                                                         | Example                                                                                                                                 |
| --------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Officer A       | Officer A                        | Officer A's, "by badge and name"                                                                        | Badge 1257 with "TORRES,ARTURO": Arturo Torres                                                                                          |
| Officer A       | The entry has no name            | Officer A's, "by badge alone"                                                                           | Booking officer `1105`                                                                                                                  |
| Officer A       | Officer B                        | Officer B's, the named officer's, "by name alone" or "by a saved name match". On the list for Irving PD | Badge 1198 with "KENNEMUR,JERROD": Jerrod T Kennemur; badge 1262 with "GUTIERREZ,MONA": Ramona Gutierrez, from the saved name match     |
| Officer A       | Nobody                           | Empty. On the list for Irving PD                                                                        | Badge 1151 with "MEHDI"                                                                                                                 |
| Nobody          | Officer B                        | Officer B's, "by name alone" or "by a saved name match"                                                 | Badge 1249 with "FOUST,SABINE": Sabine M Foust; badge 1244 with "WEINSCHREIDER,JOSH": Joshua G Weinschreider, from the saved name match |
| Nobody          | Nobody, or the entry has no name | Empty                                                                                                   | Badge 1020 with "STUMP,DAVID"; booking officer `C1245`                                                                                  |

- A booking officer has a badge only. A plain-case badge alone fills it: the badge is a value that names one officer, and the entry has no other value that could name another (owner: "some other unambigious value of another field").
- An entry whose badge names one officer and whose name names another is the named officer's. Owner, 2026-12-27, asked "43 records have one officer's name and another officer's badge (example: booking 2600762, WYRICK,DAMIEN with badge 1396, which is Nathan Boehringer's; Wyrick's own badge is 1398). The Irving request already asks which is correct on each one. Until Irving answers, what should the import do with these 43?": "Link to the named officer". What the named officer is, for each way a name names an officer: a name that is an officer's name by the exact-name rule names that officer, and the entry is filled "by name alone"; a name that fits no officer by the exact-name rule and has a saved name match names the officer of the saved match, and the entry is filled "by a saved name match". This replaces the earlier rule of this design, "a saved match never fills an entry whose badge names another officer". The owner's card was about the 43 arresting entries. The main session applied the answer to the 10 assisting and 7 transporting entries of the same kind: it is the same situation in the same file. Every such entry stays on the list for Irving PD (decision 8). The entry does not change whose the badge is: one stray record does not make the named officer a holder of the badge (decision 1, step 4), so no `badge_number` is set from it.
- An entry whose badge is a plain-case badge and whose name is nobody's stays empty. The name could be an officer who is not on the roster, so the entry does not name one officer.
- An entry filled by the name alone has a badge that is not the named officer's plain-case badge: a badge that is no plain-case badge, or another officer's plain-case badge (above). Example of the first: badge 1266 with "WAGNER,ANIBAL" is filled with Anibal J Wagner. The 15 entries of the first kind where the officer's own plain-case badge is another badge, as Wagner's is 1231, are on the list for Irving PD (decision 8).
- The saved name match of "ARTURO TORRES" names Arturo L Torres. It is not read for badge 1257 with "TORRES,ARTURO": by the exact-name rule that name is Arturo Torres, and the badge says the same. The same holds when the badge is another officer's: a name that is an officer's name by the exact-name rule is that officer, and the saved name match of its text is not read. No saved name match is deleted or edited.

**The match is saved** (owner: "then cache that match"; "once matched, it should never move"; "only matches stay fixed"). When the filling gives an entry an officer, the data context saves the match as the shared name matching saves one (`shared-officer-matching` decision 25): a `CallResult` file under `state/intake/namespaces/gov/irvingtx/arrests/CallResult/`.

| Part  | Value                                                                                                                             | Example                                                    |
| ----- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Key   | The source, the arresting agency, the badge as the source wrote it, the name as the source wrote it (empty for a booking officer) | `gov/irvingtx/arrests`, Irving PD, `1257`, "TORRES,ARTURO" |
| Value | The officer's `agency_personnel` row, by the source's own ID of it (ADR 0023)                                                     | Arturo Torres's Irving row                                 |

- A later run that finds a saved match for an entry's badge and name uses it and works nothing out again, also when the roster or the file has changed. `data reset` keeps the files.
- An entry that gets no officer saves nothing and is tried again on every run.
- The existing saved name matches, whose key is the name text alone, are a different entry of the same folder. This change reads them and never writes, changes or deletes one.

**The TCOLE ID file and the saved matches are not two records of one fact.** The link reads one thing: the TCOLE ID on the arrest record. A saved match is read only to fill an entry that has no TCOLE ID from the file. So:

- An entry with a TCOLE ID in the placed file: the file's ID is on the record. No saved match is read for it.
- An entry with no TCOLE ID in the placed file: the saved match, or the filling, puts the ID on the record, and the transform writes it into the TCOLE ID file it writes (decision 5). That file always shows the ID each entry was linked with.
- The placed file has another TCOLE ID for an entry than the saved match of that entry's badge and name: the file's ID is on the record and links the arrest. The saved match is not changed and not deleted. The badge report lists the entry with both officers. The run does not stop, and `data acquire` keeps the file with the acquisition as its evidence. When the link of that booking and role is not loaded yet, the arrest gets one link in that role, to the file's officer. When it is loaded, the next paragraph holds.

**A link that is loaded does not move** (owner, 2026-12-27: "correcting matches retroactivley is out of scope for 2026"). The TCOLE ID file is for filling entries that have no TCOLE ID, such as Irving PD's answers. It is not a way to correct a link that `data up` has loaded:

- The data context reads the links that are loaded for the agency's arrests, as it reads the agency's `agency_personnel` rows, and gives the transform command, for each booking and role, the officer of the loaded link, by the source's own ID.
- A booking and role whose loaded link names another officer than the TCOLE ID of this run: the run emits the link record of this run's officer, which has another name than the loaded one (decision 4). After `data up` the arrest has both links in that role. Example: the `arresting` link of a booking with badge 1257 is loaded for Arturo Torres; a person changes the row to 1551153; the arrest then has an `arresting` link to Arturo Torres and one to Arturo L Torres.
- A booking and role that has a loaded link and no TCOLE ID in this run: the run emits no record for it, and the loaded link stays.
- The run does not stop, changes no loaded link and adds no rule for these rows. The badge report lists each one with the loaded officer and this run's officer (decision 8).
- A booking and role whose link is loaded on another `agency_personnel` row of the same person than the row that started last: the run's link record is the loaded row, with the same record name, so nothing is added and nothing moves. A later roster acquire can give a person a second row with a later start; 22 of the 496 Irving people have several rows. A booking and role with no loaded link for that person uses the row that started last. The arrest profile and the badge number stay on the row that started last. The badge report does not list this case: the loaded link is the run's link.
- With the first import nothing is loaded, so no booking and role is in this state.

**What the transform checks before it writes anything.** A TCOLE ID of the placed file that is not the `PUBLIC_GUID` of a person with an `agency_personnel` row at the arresting agency stops the transform, which names the booking, the role and the ID. Acquire cannot check this: it reads no roster. Acquire checks the file against the workbook (decision 5).

### 4. An arrest links any number of officers, each with a role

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
- A new forward migration changes the table. The table is empty. Nothing keeps the old shape. The shared local database gets the migration with `npx supabase migration up`, with no reset (task 2.3).
- The source text of all four columns stays on `arrest`, as today.
- The link record of an arrest is named by the booking, the officer and the role: `<Booking_No>|<agency_personnel ID>|<role>`. This is today's name with the role added.

### 5. The TCOLE ID file

The file is `arrest-officer-tcole-ids.csv`. It has one row for each officer entry: each role of each booking that has a value in the workbook. With today's workbook that is 115,992 rows.

| Column              | Holds                                                                               | Example          |
| ------------------- | ----------------------------------------------------------------------------------- | ---------------- |
| `booking_no`        | `Booking_No` of the workbook                                                        | `2000002`        |
| `role`              | `arresting`, `assisting`, `transporting` or `booking`                               | `arresting`      |
| `badge`             | The badge of the entry as the source wrote it                                       | `1105`           |
| `name`              | The name of the entry as the source wrote it; empty for a booking officer           | "JONES,MATTHEW"  |
| `tcole_public_guid` | The TCOLE `PUBLIC_GUID` of the officer, or empty                                    | `1609464`        |
| `filled_by`         | `file`, `badge and name`, `badge alone`, `name alone`, `saved name match`, or empty | `badge and name` |

`filled_by` says how the entry got its TCOLE ID in the run that wrote the file: `file` means the ID was in the placed file; empty means the entry has no TCOLE ID. `name alone` and `saved name match` include an entry whose badge is another officer's plain-case badge (decision 3): the value says what named the officer, and the badge did not.

Where the file is in the workflow:

1. **The first version** is made from the workbook and the roster by the source's own workflow (owner: "the first version can and should be derrived from the existing doc"): acquire, then the practice run of the transform (task 7.2), which writes the file. The owner reads it.
2. **Input, optional.** A person places a copy beside `arrests.xlsx`, in the folder acquire reads the workbook from: `<workspace>/gov/irvingtx/arrests/source/` today. When the workbook moves to `data acquire --from-local` (ADR 0045), the file moves with it. The person fills `tcole_public_guid` on rows that have none: Irving PD's answers, and officers the owner knows. Before the first import, the person can also change a TCOLE ID that the practice run filled. After the import, changing the TCOLE ID of a linked booking and role is not a supported correction (Non-Goals). A file that intake wrote is a valid input as it is.
3. **Acquire** (owner: "the file needs to be part of an acquire") reads the placed file with the workbook and puts each `tcole_public_guid` on the entry of that booking and role in the normalized booking. With no placed file, every entry has no TCOLE ID. Acquire reads no roster and matches nothing. It stops and names the row when a row has a booking and role that the workbook does not have, when two rows have the same booking and role, when the `badge` or the `name` of a row is not the workbook's, or when a `tcole_public_guid` is not a number.
4. **Transform** checks every TCOLE ID of the file (decision 3), fills the entries that have none (decision 3), links, and writes `<state>/arrest-officer-tcole-ids.csv`: every entry with the TCOLE ID it was linked with and how it was filled. The transform command writes this file and the badge report (decision 8) from what the data context returns. The source's own transform writes no file (ADR 0044 rule 5) and holds no TCOLE ID but the ones acquire read and the ones the data context gave it for its own entries. ADR 0044 records the two files (task 1.3).
5. **Additions.** The owner fills rows that have no TCOLE ID in a copy of the file, places it, and runs acquire, transform, generate and `data up` for `gov/irvingtx/arrests`.

The owner does not have to place the file. With no placed file every run fills the same entries from the saved matches, and the result is the same.

### 6. Acquire: the normalized booking

`data acquire gov/irvingtx/arrests` keeps, for each booking, the four officer entries: for the arresting, assisting and transporting officer the badge and the name; for the booking officer the badge; and for each the TCOLE ID of the placed file, when there is one. A cell of `assisting officers` or `transporting officers` with no `#` stops the acquire and names the row. An older normalized booking is rejected, so a new acquire is needed.

### 7. The site's arrest counts keep their meaning

An officer's arrest total and the arrest views (`site_arrest_coverage`, `site_arrest_breakdown`) count arrests where the officer is the arresting officer, as today. The migration changes the views to read `arrest_agency_personnel` rows with `role` `arresting` only. Links with the other roles are stored and not counted there. Showing them on the site is a later decision.

`agency_personnel.badge_number` is already in the site's views (`headline_badge_number`). Where the site shows it, it now shows Irving's badge numbers (decision 2). A cross-repo note goes to `policeconduct.org`.

#### Website follow-up (cross-repo note for `policeconduct.org`, not intake tasks)

- `agency_personnel.badge_number` is now filled for Irving PD officers: 323 rows after the first import. The site's views already carry it as `headline_badge_number`. Nothing links by it.
- `site_arrest_coverage` keeps its columns. An officer's row counts the arrests linked to the officer with the role `arresting`; `arrest_without_officer_count` counts the agency's arrests with no `arresting` link.
- `arrest_agency_personnel` has the new column `role`. Links with the roles `assisting`, `transporting` and `booking` are stored and not counted in any view. Showing them is a later decision; the site reads no `arrest_agency_personnel` field.
- The agency gets three new annotations, `arrest_assisting_officer_not_matched`, `arrest_transporting_officer_not_matched` and `arrest_booking_officer_not_matched`. The site shows a finding's stored message and reads no code.

### 8. Annotations, the report and the list for Irving PD

One annotation for each agency with a count, reported as the four arrest findings are (`import-arrest-records` D3).

| Code                                            | Counts                                                        | Message                                                                                                                                      |
| ----------------------------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `arrest_officer_not_matched` (existing)         | Bookings that give an arresting officer who has no TCOLE ID   | Unchanged: "The records for 12 of this agency's arrests name an arresting officer who is not matched to an officer on this agency's roster." |
| `arrest_officer_not_identified` (existing)      | Bookings with no arresting badge and no arresting name        | Unchanged                                                                                                                                    |
| `arrest_assisting_officer_not_matched` (new)    | Bookings that give an assisting officer who has no TCOLE ID   | "The records for 12 of this agency's arrests name an assisting officer who is not matched to an officer on this agency's roster."            |
| `arrest_transporting_officer_not_matched` (new) | Bookings that give a transporting officer who has no TCOLE ID | "The records for 12 of this agency's arrests name a transporting officer who is not matched to an officer on this agency's roster."          |
| `arrest_booking_officer_not_matched` (new)      | Bookings that give a booking officer who has no TCOLE ID      | "The records for 12 of this agency's arrests name a booking officer who is not matched to an officer on this agency's roster."               |

In each message the number is the count; 12 is an example. The texts of the last three are the text of `arrest_officer_not_matched` with the role's word in place of "an arresting". With today's file the counts are 6,589, 1,186, 3,093 and 11,307 (Measured).

The last three were not asked of the owner. The main session applies the owner's standing rule: an arrest finding is one annotation for each agency with a count. The owner gave that answer four times (`import-arrest-records` D3). An outside agent ("AGENT MILLER #X") and a badge no roster officer has (`C1245`) are counted there. No rule names outside agencies.

The annotation `arrest_badge_without_officer` of the earlier design is dropped: a badge is no longer linked to an officer.

The transform writes `<state>/arrest-badge-report.json` and logs its totals. The owner asked on 2026-12-24 for "some way to detect when this happens". The report has:

- every number E1 to E18 of "Expected numbers of the practice run";
- every badge, with its names, their cells and periods, which names are holders, whether it is the plain case, and whose;
- every officer whose `badge_number` the run sets, and every officer whose `badge_number` is another value than the officer's plain-case badge, with both values;
- for each role, the entries with no TCOLE ID, by badge and name, most frequent first, each with the reason of the table in decision 3;
- every entry whose TCOLE ID in the placed file is another officer's than the saved match of its badge and name, with both officers;
- every booking and role whose loaded link names another officer than the run gives the entry, or whose entry has no TCOLE ID in the run, with the loaded officer and the run's officer (decision 3, "A link that is loaded does not move");
- every saved name match of an earlier run whose officer is not the officer this run gives the entries with that name. With today's file that is one: "ARTURO TORRES", saved on Arturo L Torres, on the 127 arrests of badge 1257.

The report also holds the list for Irving PD: every case that the file cannot settle, each with its kind, its badge, its names, their cells and periods. The owner asked for "a data request to Irving PD asking about every single data error in the arrest or other data supplied by irving pd so these issues can be resolved by them". The kinds:

- a badge with more than one holder (1249, 1360);
- a badge whose holder is no roster name (1020 "STUMP,DAVID", 1266 "DERONCEY,MATHEW");
- an officer seen with more than one badge, also when one of them is the plain case (Lecroy: 1209, C2321, C2038; Nash: 470, R470);
- a name on a badge inside another name's period (badge 1266, "WAGNER,ANIBAL" on 1 row);
- a badge value that starts with a letter, with the columns it is in and its number of cells (`C1245`, `R470`, `X`);
- a badge value that is only in the `booking officer` column and whose entries have no TCOLE ID;
- an entry whose badge is one officer's and whose name is another's (badge 1198 with "KENNEMUR,JERROD"; 60 entries, each filled with the named officer and still listed, with the officer of the badge and the officer of the name);
- an entry whose badge is a plain-case badge and whose name is no officer's (badge 1151 with "MEHDI"; 31 entries);
- an entry filled by the name alone where the officer's own plain-case badge is another badge (15 entries).

The transform writes the list on every run, so it is made again after a new acquire or after the owner fills a TCOLE ID. An entry that has a TCOLE ID from the placed file is not on the list. The list is added to the owner's records request to Irving PD: `import-arrest-records` task 5.1, the request for the sworn roster with employee numbers and badge numbers. The request document is drafted outside this change.

The report names an officer by the source's own ID only (ADR 0023). It holds officer names from the workbook, which are public, and no arrestee data. The TCOLE ID of an officer is in `<state>/arrest-officer-tcole-ids.csv` (decision 5), not in the report.

### 9. What does not change, and what a run must not do

- The rules of the shared name matching (`resolvePersonnel`) and every saved name match.
- Every cache command. `cache set`, `cache unset`, `cache alias` and `cache canonical-id` do not change.
- `agency_personnel.employee_number` and the roster request to Irving.
- The source text on `arrest`.

What a run must not do, each with its check:

- **Change a saved name match.** Every `CallResult` file of `gov/irvingtx/arrests` that exists before a run exists after it with the same content. That covers the saved name matches of earlier runs and the saved matches of a badge and name. A run adds a file only for a badge and name that had no saved match. Checks: tasks 4.4 and 7.2.
- **Write to the real workspace in the practice run.** The practice run of task 7.2 writes to the throwaway copy only. Check: task 7.2 compares the real workspace's state for `gov/irvingtx/arrests` before and after.
- **Change another source's records.** Transform and generate of `gov/irvingtx/arrests` record changes to records of `gov/irvingtx/arrests` and to `badge_number` on `agency_personnel` rows of Irving PD whose `badge_number` was empty, and to nothing else: no other field of those rows but the `badge_number` key of `data_source_values`, which records the source of the value (decision 2), no row of another agency, no new `personnel` or `agency_personnel` row. Checks: tasks 5.2 and 8.1.
- **Change a number the site shows today.** After `data up` (task 8.4):
  - the number of `personnel` rows and of `agency_personnel` rows, in all and at Irving PD, is the same as before task 8.1;
  - every `personnel` row, and every `agency_personnel` row in every column but `badge_number` and the `badge_number` key of `data_source_values`, is the same as before task 8.1, slugs included; `badge_number` changes only on rows of Irving PD, and only from empty, and only those rows get the `badge_number` key of `data_source_values`;
  - Irving PD has 41,211 arrests, one for each booking;
  - each officer has in `site_arrest_coverage.arrest_count` the number of arrests that the list of task 7.3 gives the officer after the change, which the owner read. For 329 officers that is today's number (E22).

## Risks / Trade-offs

- [A TCOLE ID of the wrong officer on an arrest] → Task 7.2 runs the transform on a throwaway copy of the workspace, so the saved matches of that run are in the copy only, and the owner reads the TCOLE ID file, the report and the comparison with today's links before the real run. A wrong TCOLE ID is put right in a placed copy of the TCOLE ID file before the real run. After `data up`, this change does not move or remove the link (Non-Goals).
- [A saved match that is wrong] → It is read only for entries that have no TCOLE ID in the placed file. For an entry whose link is not loaded yet, the owner's row in the file takes its place, and the report lists the entry. For a loaded link there is no correction in this change (Non-Goals).
- [A name alone names the wrong officer] → The name fills an entry when it is the name of exactly one officer of the agency, also when the badge is another officer's plain-case badge (owner, 2026-12-27: "Link to the named officer"). An officer who left before the roster was made, with the same name as a present officer, would be read as the present officer. The entries filled by the name alone are marked `name alone` in the TCOLE ID file, 987 with today's file, so the owner can read them in the practice run's file before the import.
- [The badge is right and the name is wrong on an entry whose badge is one officer's and whose name is another's] → The 60 entries are linked to the named officer and are on the list for Irving PD, which asks which value is correct on each. After `data up`, this change does not move or remove the link (Non-Goals).
- [A badge reused by a second officer] → A badge with more than one holder is never the plain case. Its entries are filled by the name alone, or stay empty.
- [The roster changes between the measurement and the run] → The plain case and the name rule compare names with the roster that is in the database on the day of the run. The numbers under Measured were taken against the `gov/texas/tcole` acquire of 2026-08-25, with 496 people at Irving PD. A later TCOLE acquire can add or remove an officer, and then other entries are filled. Task 7.2 records the roster's acquire folder, its date and the number of Irving PD people the run compared against, next to the run's numbers. When that roster is not the one named here, the expected numbers do not hold: the work stops and the owner gets the two rosters' dates and row counts.
- [The practice run writes to the real workspace] → Task 7.2 checks before the run that `INTAKE_WORKSPACE` is the throwaway copy and not the real workspace, and after the run that the real workspace's state for `gov/irvingtx/arrests` is unchanged.
- [Two writers of `badge_number`] → The Irving source fills only an empty `badge_number`, and the owner's `cache set` on the TCOLE record writes over any value (decision 2). The owner's value stays.
- [An empty workspace] → `data reset` keeps the saved matches. A workspace with none fills every entry again, against the roster of that day.
- [127 arrests move] → They are listed for the owner in task 7.3 before any import. No arrest loses its officer.
- [The exact-name rule is a second name rule beside `resolvePersonnel`] → It is in shared code and is the rule of the owner's card: "the name on that badge matches exactly one Irving officer".

## Migration Plan

1. Build the change, with the migration for `arrest_agency_personnel.role` and the views. The shared local database gets the migration with `npx supabase migration up`, after the check that no other session is using the database (task 2.3). No reset is run: the arrest tables are empty, and a reset would empty every table that every other worktree uses.
2. Owner: `data acquire gov/irvingtx/arrests` (task 7.1).
3. `data transform gov/irvingtx/arrests` on a throwaway copy of the workspace (task 7.2). Every number of the run is equal to its expected number, or the work stops. The owner reads the TCOLE ID file, the report and the comparison with today's links (task 7.3).
4. Owner: transform, generate and `data up` for `gov/irvingtx/arrests`. This saves the matches in the workspace, and writes the badge numbers and the arrest links to the database.
5. Owner: add the report's list for Irving PD to the records request (`import-arrest-records` task 5.1).
6. Owner: for each answer of Irving PD about an entry that has no TCOLE ID, the TCOLE ID on the rows of a placed copy of the TCOLE ID file, then acquire, transform, generate and `data up` for `gov/irvingtx/arrests` again; and for a badge number, the `cache set` command of decision 2, then `data generate gov/texas/tcole` and `data up`.

Rollback: revert the change and its migration before the first import. The tables are empty. Saved matches that a run wrote stay in the workspace; nothing reads them after the revert.

## Open Questions

### For the owner

None.

### Answered

- **How is an arrest linked to an officer?** Owner, 2026-12-27: "match by TCOLE ID only - so the arrest data needs a new optional column to contain TCOLE ID - you fill in the correct TCOLE ID for eash record with a definitive match between the arrest and the officer". Decision 3.
- **Is a TCOLE ID filled by a badge or a name?** Owner, 2026-12-27: "I suspect there are matches that can be made by name alone or some other unambigious value of another field - then cache that match and update the spreadsheet also". Decision 3: the badge, the name, or both, when they do not name two officers. The match is saved and written into the TCOLE ID file.
- **Is the badge stored on the officer?** Owner, 2026-12-26: "show the badge on the officer in the database"; 2026-12-27: "two things - the badge number on the agency_personnel record - and the way the Irving PD source links an arrest record". Decision 2. The column links nothing.
- **How does the owner add a badge number?** Owner, 2026-12-26: "there is already a way to cache a property for a record". The existing `cache set` on the TCOLE record. Decision 2. The earlier proposal of a new option of `cache alias` is dropped.
- **What becomes of today's saved name matches for Irving?** They stay as they are. One fills a TCOLE ID only when the name fits no officer letter for letter (the next answer). The saved match of "ARTURO TORRES" is not used for badge 1257.
- **Does a name match that an earlier run saved fill the TCOLE ID, when the name fits no officer letter for letter?** Yes. Not asked of the owner. The main session applies the owner's standing rule of 2026-12-20 and 2026-12-24: "once matched, it should never move". Example: the arrest file writes "WEINSCHREIDER,JOSH" with badge 1244 on 234 arrests. The roster has Joshua G Weinschreider and no Josh Weinschreider, so the exact-name rule finds nobody, and badge 1244 is not a plain-case badge. An earlier run of the name matcher saved a match of "JOSH WEINSCHREIDER" to Joshua G Weinschreider, and those 234 arrests are linked to him today. The saved match fills the TCOLE ID, and the 234 arrests keep their officer. In all, 519 arrests on 11 names keep their officer, and so do 151 assisting and 337 transporting entries. A saved name match is never read for a name that is an officer's name by the exact-name rule. With today's file that is the 127 arrests of badge 1257: the saved match of "ARTURO TORRES" names Arturo L Torres, and the badge and the name both name Arturo Torres (owner, 2026-12-24, on that merged profile: "this is bad and needs a manual fix"). The earlier sentence here, "a saved match never fills an entry whose badge names another officer", is replaced by the owner's answer of 2026-12-27 (the answer after next): 2 entries are filled by a saved name match though the badge is another officer's. Decision 3. The numbers without the saved name matches are under Measured.
- **Several officers have the first and last name on a badge. Which one is it?** Owner, 2026-12-26: "middle initial decides, but also are you 100% sure that they are two different people? they sound like the same person and the records use middle initial inconsistently". They are two people (Measured). Decision 1, step 3.
- **A badge has several names. Which names decide whose it is?** Owner, 2026-12-26: "Yes, that rule" (the full quotes are at the top). Decision 1, step 4.
- **A badge has more than one holder. Whose is it?** Owner, 2026-12-26, on badge 1249: "Sabine may have started after the data from TCOLE was sent, I suspect that is the issue and will continue to happen. Since there is no name to match it to, what do you think you should do?" Then, the same day: "I will have to send that to Irving - same for sabine". Nobody's, from the file. The badge is on the list for Irving PD. Its entries are filled by the name alone: the arrests that write "FOUST,SABINE" get Sabine M Foust's TCOLE ID, and the ones that write "HOPSON,SABINE" or "BROWN,SABINE" stay empty.
- **One officer is seen with more than one badge. Which badge goes on the record?** Owner, 2026-12-26: "how the fuck would I know which one is correct? 1289 matches the badge number pattern - I have no idea about C or R prefixes I will have to send that to Irving". Intake does not decide it. Decision 1, step 5: Lecroy gets 1209; Nash gets none. "1289" in the answer is not a badge of the examples; the example's badge with no letter is 1209.
- **What do the letters in a badge value mean?** Not known. Owner, 2026-12-26: "I have no idea about C or R prefixes I will have to send that to Irving". Intake gives them no meaning, and the values are on the list for Irving PD.
- **A row has the badge of one officer and the name of another. Who is linked?** The named officer. Owner, 2026-12-27, asked "43 records have one officer's name and another officer's badge (example: booking 2600762, WYRICK,DAMIEN with badge 1396, which is Nathan Boehringer's; Wyrick's own badge is 1398). The Irving request already asks which is correct on each one. Until Irving answers, what should the import do with these 43?": "Link to the named officer". The named officer is the officer of the exact name, or, when the name fits no officer by the exact-name rule, the officer of the saved name match. The owner's card was about the 43 arresting entries; the main session applied it to the 10 assisting and 7 transporting entries of the same kind. All 60 stay on the list for Irving PD. The earlier answers, "the officer with the badge" and then "nobody", are dropped. Decision 3.
- **Assisting, transporting and booking officers with no TCOLE ID: a count on the agency for each role?** Not asked of the owner. The main session applies the owner's standing rule, "an arrest finding is one annotation for each agency with a count". Decision 8.
- **Are assisting, transporting and booking officers linked?** Owner, 2026-12-26: "it should include linking N officers with various roles like arresting, assisting, et al". Decision 4.

### For the main session, not the owner

Internal mechanics, each settled in a decision, the spec and the tasks:

- **How the badge number gets on the row.** A `PATCH` record named by the source's own ID of the row, which needs the unbuilt `PATCH` by name. A `PATCH` by a selector on names cannot tell the two Arturo Torres rows apart. Decision 2; task 4.6.
- **How the data context finds an officer by TCOLE ID.** Through the source-name mapping of the TCOLE roster's `Personnel` records, then the person's rows at the arresting agency. Decision 3; task 4.5.
- **How the run sees a loaded link.** The data context reads the agency's loaded `arrest_agency_personnel` rows from the database and returns the officer of each booking and role by the source's own ID; the transform command writes them into the report. Decision 3; tasks 4.5 and 5.5.
- **How the data context writes a TCOLE ID for a filled entry.** The person of the row, then the `PUBLIC_GUID` that is the source name of the person's `Personnel` record in `gov/texas/tcole`: the TCOLE source record ID in the person's `data_source_values` that the same mapping maps to that person. The mapping is not read from the person to the source name, because the workspace holds that record for almost no TCOLE person (found while building, 2026-12-27: 5 of 129,973). A person with no such record cannot be filled and is listed in the report. Decision 3; task 4.5.
- **Who writes `<state>/arrest-officer-tcole-ids.csv` and the report.** The transform command, from what the data context returns; the source's transform writes no file. Decision 5; tasks 1.3, 5.5 and 5.7.
- **The hand-placed input folder.** The TCOLE ID file is read where `arrests.xlsx` is read, and moves with it. Decision 5; task 3.3.
- **`role` as text with a check, or as an enum.** Text with a check constraint. Decision 4; task 2.1.
- **How the migration reaches the shared local database.** `npx supabase migration up`, with no reset. Decision 4; task 2.3.
