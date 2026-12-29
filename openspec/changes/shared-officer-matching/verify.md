# Verification

## 1.3 The matcher on the saved party lines (2026-12-20)

The parties in the newest CourtListener acquisition, all cases, with a name reader that only counts. The counts are not comparable with those in the design, which counts only cases in which one party has the whole searched name.

| Result                                                       | Party lines |
| ------------------------------------------------------------ | ----------- |
| No candidate (`no-officer`)                                  | 4,423,344   |
| `not-a-person`                                               | 14,777      |
| Matched without AI                                           | 6,303       |
| Goes to AI                                                   | 3,726       |
| Fit two or more officers without AI (old `several-officers`) | 219         |
| All                                                          | 4,448,369   |

The `several-officers` result no longer exists: decision 23 links the first officer in its order instead.

- 2,095 different texts go to AI, which is 42 calls.
- 125 different texts fit two or more officers without AI.
- The run took 57 seconds, so officers are not looked up by a word of their last name first.

## 1.4 One batch with the real Claude client (2026-12-20)

50 of the texts that go to AI, taken at even steps through the list, with a temporary folder as the cache.

- Claude accepted the schema. One call took 10 seconds.
- 50 of 50 answers had type `name`: 45 texts with one name and 5 with several. None had a word that is not in the text.

## 2.1 Officer links compared with production (2026-12-24)

The owner's decision of 2026-12-24: "you can compare to prod". The task as written could not run, because the workspace copies with the links of the old matcher no longer exist.

### Method

- Production side: the pages of the production release `e79d54c461cc61701faab2b34849487767d7ff51` (policeconduct.org commit `e79d54c4`, `release.json` written 2026-12-19 UTC with data version `000021`), the release CloudFront serves as `current`. Its links were made by the old matcher. Production has no database: the site is static pages built from the local database of that day. The pages were read from the production site bucket with `ListObjectsV2` and `GetObject` only: all 817 civil case pages, all 162,250 officer pages and the 3 report pages. Nothing was written to AWS.
- Local side: the shared local database, read with `SELECT` in read-only transactions. It was rebuilt by the reset of 2026-12-23, with the new matcher, and its data version is `000019`.
- A link is compared by what the site publishes, not by a database ID: the record (case slug, article URL, report path, or the months of an arrest profile), the officer's page slug, and the agency. On a production case page the agency of an officer is the agency of the case page that the officer's own page also lists. No officer is looked up by name alone.
- All 792 cases that both sides have carry the same slug, court and cause number on both sides.
- The two sides differ in more than the matcher: they were loaded on different days from the acquisitions then in the workspace. A difference in one case can come from either. Both sides come from the old search (corrected 2026-12-24; this line first said that local was made with the new search): the files of the latest CourtListener acquisition local loaded, that of 2026-12-19, have no list of the agency's names and no complaint for a case, which the acquire of `courtlistener-agency-search` writes, and that change's tasks 2.1 and 2.2 are open.
- The database holds no reason for a link. For a link only in production, the cause below is worked out from the local rows, the party texts of the loaded acquisition, and the log of the CourtListener transform of the reset.
- The script, the list of all differences and a sample of 25 links only in production and 25 only in local are kept outside the repository.

### Counts

| Source                          | Link                          | Production | Local | In both | Only in production | Only in local |
| ------------------------------- | ----------------------------- | ---------- | ----- | ------- | ------------------ | ------------- |
| `com/courtlistener/www/api`     | `CivilCasePersonnel`          | 1,890      | 6,598 | 1,729   | 161                | 4,869         |
| `org/psvproject/arrest-tracker` | `CoverageLinkAgencyPersonnel` | 29         | 43    | 28      | 1                  | 15            |
| `gov/irvingtx/arrests`          | `ArrestProfile`               | 322        | 330   | 319     | 3                  | 11            |
| `org/policeconduct/manual`      | `ReviewPersonnel`             | 5          | 5     | 5       | 0                  | 0             |
| `org/policeconduct/manual`      | `CoverageLinkAgencyPersonnel` | 1          | 1     | 1       | 0                  | 0             |
| `net/clearinghouse/api`         | `CivilCasePersonnel`          | 0          | 0     | 0       | 0                  | 0             |
| `com/youtube/policeactivity`    | `CoverageLinkAgencyPersonnel` | 0          | 0     | 0       | 0                  | 0             |
| `org/policeconduct/submissions` | `ReviewPersonnel`             | 0          | 0     | 0       | 0                  | 0             |

The links of `org/policeconduct/manual` are not made by the matcher. Every production case page has a CourtListener docket link, so its links are counted under CourtListener.

Cases: 817 in production, 2,707 in local, 792 in both, 25 only in production, 1,915 only in local.

### CourtListener links

- In both, 1,729: 1,682 at the same agency, 36 where production lists the officer at several agencies of the case and local has one of them, and 11 at another agency in local than in production.
- Only in local, 4,869: 4,162 are in the 1,915 cases production does not have. 707 are in cases both have. Of the 707, a party text of the case has the officer's first and last name as stored for 470, the last name with another first name of the same initial ("Josh" for Joshua, "R." for Raul) for 223, and the last name with a first name of another initial ("Bill" for William, "Bob" for Robert) for 14. 93 of the 707 are at an agency the production case page does not list.
- Only in production, 161:
  - 28 are in the 25 cases only production has. The local transform left each of these cases out with "no officer linked" in its log.
  - 133 are in cases both have:
    - 30: production linked several officers with one last name, and local keeps another of them. Example: for the party text "Officer M A. Reyes" in Adimora-Nweke v. Harris County, production linked Mario A Reyes III, Mercedes A Reyes and Miguel Reyes, at three agencies, and local keeps Miguel Reyes of the Houston Police Department.
    - 19: local links another officer with that last name, whom production did not link. Example: for the party text "C. Johnson" in Brack v. City of College Station, production linked three officers named Johnson at three agencies, and local links a fourth, Cedric D Johnson of the Harris County Sheriff's Office.
    - 16: every `agency_personnel` row of the officer at the production agency started after the case was filed (decision 2).
    - 17: every such row ended longer before the filing date than the filing period of the state (decision 2).
    - 51: no cause found in the data. For 31 of these the nearest party text differs from the stored name by one or two letters, in the last name for 18 ("Christopher Cooke" for Christopher Cook) and in the first name for 13 ("Phillip Rolan" for Philip Rolan). For 7 a party text has the stored first and last name as whole words. For 5 it has the last name and the first initial ("Z J Weigle" for Zachary Weigle). For 3 no party text is close. For the other 5 the row ended before the filing date, but within the filing period.

### Findings for the owner

No matcher code was changed. These are the links that look wrong or that were lost, for the owner to decide on.

1. **A first initial links one officer.** 625 of the 6,598 local case links come from a party text that gives the first name only as an initial. For 117 of them the linked agency has two or more people with that last name and initial, so decision 23 chose one. Example: the party text "N. Johnson" in Nghiem v. Johnson links Naronta Johnson of the Harris County Sheriff's Office in local; production linked Nicholas Johnson of the Johnson County Sheriff's Office.
2. **The largest agency wins a case found in several agencies' files** (decision 24). 576 of the 625 links from an initial are in cases that several agency files of the acquisition hold. Example: the party text "L. Smith" in Anderson v. L. Smith links Larry B Smith of the Harris County Sheriff's Office in local; production linked Larry R Smith of the Smith County Sheriff's Office.
3. **A name spelled differently in the source is no longer linked.** In the Irving arrest records, "MATHEW DERONCEY" (271 arrests) and "DARYL MOORE" (46 arrests) linked Matthew DeRoncey and Darryl Moore in production and link nobody in local, so both officers lost their arrest profile. The same holds for the 31 lost case links above whose party text differs from the stored name by one or two letters.
4. **Two officers with one name at one agency.** The Irving Police Department has Arturo L Torres and Arturo Torres. The source has "ARTURO L TORRES" (218 arrests) and "ARTURO TORRES" (127 arrests). Production gave the officer with no middle name a profile of 218 arrests and the other none. Local gives Arturo L Torres one profile of 345 arrests and the officer with no middle name none.
5. **11 links moved to another agency** for the same officer and case. Example: Garrett Hardin in Brooks v. Harris County Sheriffs Office, from Harris County Constable Precinct 4 to the Harris County Sheriff's Office.
6. **Short names now link**, as the change intends: the 11 new Irving arrest profiles include officers the source names "JOSH", "CHRIS", "ED", "MONA", "JIM" and "BILL", and "Bob Fletcher" links Robert Butler Fletcher of the Ramsey County Sheriff's Office in four cases.
7. **PSV.** The one link only in production is a second agency for an officer and article that local links at one agency. The 15 links only in local are articles production does not link to that officer; all have the confidence `named-in-article`.

Every local case link is in range by decision 2: none has an `agency_personnel` row that started after the filing date or that ended longer before it than the filing period.

### Owner's answers (2026-12-24)

| Finding                                                             | Owner's answer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | State                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. A first initial links one officer                                | "Keep picking one"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Decision 23 stands. Nothing to build.                                                                                                                                                                                                                               |
| 2. The largest agency wins a case found in several agencies' files  | "Only an agency named in the case": link an officer only at an agency that the case itself names as a party; if none is named or none fits, make no link and record a data annotation; then "Department name only": only a party that is the department's own name counts; then, shown about 24,400 new warnings, "no, that is not the right approach - once resolved it should not try to match again" and the choice "Only matches stay fixed": "Keep today's behavior: successful matches never move, unmatched names are tried again each run. Add no warnings for unmatched cases." | Built (design decision 24, task 1.12), with no data annotation: a case with no officer linked is left out and counted under `no officer linked`, and its names are tried again on each run. Saved matches are not touched, so the links of the local database stay. |
| 3. A name spelled differently in the source is no longer linked     | "Fix by manual correction": the matcher stays exact, and the two Irving names are corrected with `cache set`                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Not done. `cache set` corrects a property of a record at `data generate`; the transform, which matches names, reads no correction, and a name that links nobody is in no record. The 31 case links wait for the owner.                                              |
| 4. Two officers with one name at one agency (Irving, Arturo Torres) | "this is bad and needs a manual fix - it also needs some way to detect when this happens"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Not done, for the reason of finding 3: the match of "ARTURO TORRES" is a saved match, which no command changes. The detection needs a design.                                                                                                                       |
| 5. 11 links moved to another agency                                 | "once matched, it should never move - so from now on this needs to stay this way"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Built already (decision 25); tests added for the agencies in another order and for another agency of the record. The 11 moved between production, which had no saved matches, and local.                                                                            |

Asked on 2026-12-24 how a manual correction should tell the matcher which officer a source name belongs to (findings 3 and 4), the owner answered: "right now, its not. I will do this in the future if I have a concrete example". No correction command is built, and the three Irving names ("MATHEW DERONCEY", "DARYL MOORE", "ARTURO TORRES") stay as they are.

Measured on 2026-12-24, read only, in the workspace and the shared local database:

- CourtListener has 13,305 saved matches with 13,308 links. 1,086 links are in cases that one agency file of the latest acquisition holds, and 12,222 in cases that several hold. Of the 12,222, 7,911 are at the agency of the case with the most `agency_personnel` rows, and 4,311 at a smaller one, because no officer fitted at a larger one.
- Of the 37,647 cases of that acquisition, 26,852 are in several agency files. A party text has the stored name of one of the case's agencies, or a short form of it, as whole words in 2,936 of them (two or more agencies in 268), and is exactly that name in 1,874 (two or more in 141). The files do not hold alternate names.
- The rule of design decision 24 (task 1.12), counted on 2026-12-24 with the built comparison and the same acquisition, whose files hold only the stored name: of the 26,852 cases in several agency files, 1,299 name one of their agencies as a party (two or more in 120) and 25,553 name none. 2,426 have a saved link (12,222 links) and keep it. The other 24,426 have no saved link: 20,274 in Texas, 2,977 Oregon, 1,116 Minnesota, 59 District of Columbia, 1 Washington (one case is in two states). 889 of them name a department. As first built, each of the 24,426 got the finding `docket-no-officer-linked` when the transform ran again. Shown that count on 2026-12-24, the owner answered "no, that is not the right approach - once resolved it should not try to match again", and then confirmed the choice "Only matches stay fixed": "Keep today's behavior: successful matches never move, unmatched names are tried again each run. Add no warnings for unmatched cases." The finding is removed: these cases are left out and counted under `no officer linked`, as before, their names are tried again on each run, and no result of "no officer" is saved. No link in the database moves or is removed.
- Irving has 330 arrest profiles with 34,622 arrests. Arturo L Torres has one of 345 arrests; Arturo Torres, Matthew R DeRoncey and Darryl D Moore have none.
