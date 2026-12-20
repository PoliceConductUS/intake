## Context

An acquisition is one saved download of a source. A normal transform reads only the latest one and writes the source's records (Artifacts) to the workspace, the folder outside the repository where intake keeps its downloads and results (ADR 0045). `data generate` works out the database changes from them, `data up` applies those, and `data update` does all three. `data reset` empties the database and loads every completed acquisition in the workspace's `command/` (`src/cli/data/README.md`).

Measured on 2026-12-19 on the saved CourtListener cases in which one party has the whole searched name (the agency's, its city's or its county's). The present matcher makes 4,227 links in them. (ADR 0047 has 4,470, because it also counts 243 links in cases where no one party has the whole name.) Looking for name variants in the party text makes 6,691, of which 3,902 are the same. The words beside the match were:

| Beside the match                                      | Links |
| ----------------------------------------------------- | ----- |
| Nothing                                               | 4,484 |
| A rank, suffix, number or standard wording            | 1,404 |
| A word that can be a name ("Jesus" in Jesus A. Perez) | 654   |
| Another word ("Regional Director")                    | 149   |

The last two rows hold right and wrong matches. They are 803 links and about 600 different party lines (a party line is the text of one party in a saved case). These numbers count a name found anywhere in the party's text; the rules below compare every part of the name. A test of the name comparison, without AI, made 5,956 links (decision 6 under Measured); task 2.1 shows the final number.

## Decisions

The owner set decisions 2 to 12 and 14 to 16 on 2026-12-19 and 2026-12-20. The owner also ruled that Irving passes `null` (decision 19) and that unwanted links go in `excluded.yaml` (decision 21). Decisions 1, 13, 17, 18, 20, 22 and the rest of 19 and 21 are proposed here.

1. **Input and result.**
   - `resolvePersonnel` takes a list of `{ agencyId, text, recordDate }` and returns a list for each, in the same order, with one result for each person the text names.
   - A result is `{ agencyPersonnelId }`, the officer's job, or `{ reason, name }`, no match. `name` is there when AI read a name or the text is a plain name (decision 4). It is absent when there is no candidate (decision 3) and when the reason is `not-a-person` (decision 18), even if AI returned the name John Doe. It is written first name first, as spelled in the text, with the suffix and without the words left out. The reasons are `no-officer`, `several-officers`, `not-a-person`, `name-unknown` (AI is not sure, or its answer was not valid) or `ai-not-reached`. A text that names nobody, or has no candidate, gives one result. Decision 20 has what the sources do with them.
   - `recordDate` is the record's date as the source has it, or `null`. It cannot be left out. Decision 19 has how the matcher reads it and what each source passes.
   - A source gives all its texts in one call, so that AI can be asked about 50 at a time.
   - Officers are only looked up within one agency. `agencyId` and `agencyPersonnelId` are the source's own IDs, as today (ADR 0023).
2. **Who can match.** Officers of the agency whose job started on or before `recordDate`. A job with no start date can match.
3. **Candidates.** Only officers who can match by date (decision 2) are looked at, as today. One of them is a candidate when the text has their last name (compared as in decision 5, without spaces) and a form of their first name (any variant in decision 5), as whole words. For an officer whose stored first name is one letter (40 of 163,464), any word that starts with it is a form. An officer with no stored last name (5) is never a candidate. Capitals, accents, punctuation and repeated spaces are ignored.
4. **The person's name.** In this order:
   - A text for a person with no name (decision 18) is `not-a-person`.
   - With no candidate, the result is `no-officer` and AI is not asked.
   - A text with "and", "&", "/", ";" or a word in quotation marks or brackets goes to AI. So does a text with a comma, except in three places: after a last name that comes first ("Smith, John", "Smith Jr., John"), before a suffix ("John Smith, Jr."), and where one side of it has only ranks, standard wording and words with a digit ("John Smith, Sergeant"). This is checked before punctuation is removed.
   - Ranks, standard wording and words with a digit are left out before and after the name. When one stands between two words of the name, the text goes to AI: "Robert Jones, Sgt. Smith" and "Robert Jones Sgt. Smith" name two people. The exception is after the comma of a last name that comes first ("Smith, Sgt. John", "Smith, Defendant John").
   - The words left out are this list in `officer-match.ts`: officer, officers, ofc, ofcr, off, sgt, sergeant, lt, lieutenant, capt, captain, cpt, chief, deputy, deputies, dep, det, detective, cpl, corporal, sheriff, constable, trooper, agent, special, investigator, inspector, commander, patrol, police, reserve, senior, assistant, asst, dr, mr, mrs, ms, jailer, the, individual, individually, badge, fnu, official, capacity, honorable, judge, defendant, interim, former, warden. "Major", "marshal", "ranger", "an", "in" and "hon" are not on it, so "John Smith, in his official capacity" goes to AI.
   - When a listed word is in the candidate's own first or last name, the text is not a plain name for that candidate, because the word can be a title, and it goes to AI unless it is a plain name that matches another candidate: "Judge Robert Smith" is not Judge Smith, and "John Smith, Constable" is not John Constable. About 25 officers have such a name. "Senior" and a word such as "3rd" are not left out directly after a name: they are the suffix (decision 14). No word is left out of a name that AI returns.
   - What remains is a plain name when it is a form of the candidate's first name, at most one middle word or exactly the candidate's stored middle name, the last name, and perhaps a suffix. For a candidate whose stored first name is one letter, the first name in the text must be that letter, because "Director Joe Longway" is not D Longway and "Major Smith" is not M Smith.
   - When a plain name matches a candidate (decision 6), AI is not asked. All candidates are then compared with that name, also those for whom the text is not plain, so that a second one who fits is found (decision 11). Any other text goes to AI, and the candidates are compared with each name it returns. The limit on middle words is not for those names. "Robert Jones as next friend of Mary Smith" goes to AI, which returns Robert Jones and Mary Smith. "Robert Thomas Smith" goes to AI too when the agency has only Robert James Smith, and does not match.
5. **Variants, on both sides.** The same function makes the variants of the officer's name and of the person's name:
   - First name: as written, its initial, its short names, and the names it is short for (Robert and Bob, both ways). Only a pair in the list counts, with no second step: two short names of one full name fit each other only when the list has that pair, such as Bob and Bobby.
   - Middle name: as written, its initial, or left out. With several words it is compared word by word from the left, and later words can be missing: "L" and "L A" both fit Lee Ann.
   - Last name: as written, but spaces and hyphens do not count (owner, 2026-12-20): "McCann" fits a stored "Mc Cann", and "Garcia-Lopez" fits "Garcia Lopez". A letter alone in the text is not joined to the word after it, because it is a middle initial: "John P Rice" does not fit John Price. O is the exception: "Tim O Rourke" fits "O'Rourke". A letter that stands alone in the stored last name too is compared as it is. Last name first, only with a comma after it; this is read before punctuation is removed. A suffix stored in the last name ("Smith Jr") is read as the suffix. So is Jr, Sr, II, III or IV just before the last name, once a last name that came first has been moved and when a first name is left before it: "Smith, John, Jr.", "Smith Jr., John" and "ROBERTO JR. LOPEZ", as 411 of 41,756 Irving rows have it. I and V after the last name are a suffix, as in "John Smith V" and "Smith V, John", and so they are after a comma of their own ("Smith, John, V"). Between the first and the last name with no such comma they are a middle initial ("JOHN V SMITH", and "Smith, John V" once the last name has been moved).
6. **Part by part.** The text is split with the officer's stored name: the stored last name is taken off the end, the longest form of the stored first name that fits off the front (two words for "Mary Ann", and "K. C." for Kasey, not "K."), and what is left is the middle name. Two names match when every part fits. A part fits when either side, as written, is among the variants of the other. When only one of the names has a middle name, the first name of the one without must be the same as, or a variant of, the first name of the one with it: M Cantu fits Melissa Patricia Cantu, and Melissa Cantu does not fit M. Patricia Cantu.

   | Text                   | Officer            | Match | Why                                                      |
   | ---------------------- | ------------------ | ----- | -------------------------------------------------------- |
   | Emanuel Preston Gibson | Emanuel Gibson     | Yes   | The officer has no middle name                           |
   | Bob J Smith            | Robert James Smith | Yes   | Bob is short for Robert, J is for James                  |
   | J. Noe Diaz            | Jose N Diaz        | Yes   | J is for Jose, N is for Noe                              |
   | Robert Thomas Smith    | Robert James Smith | No    | Thomas and James do not fit                              |
   | M. Patricia Cantu      | Melissa Cantu      | No    | Only an initial fits, and the officer has no middle name |
   | Jade Phuong Tran       | Phuong Tran        | No    | The first name is never left out                         |

   AI returns full names and not parts: most texts never go to AI, and only the officer's stored name shows where a part starts. "Juan Garcia Lopez" matches Juan Lopez, with Garcia as the middle name; that is an accepted risk.

7. **The AI question is about the text only.** It is not told which officer is a candidate, so one answer serves every officer, case and agency of a source. In short (the full prompt is in `person-name-reader.ts`):

   > This is text from a court case, a report or an article. If it names one or more persons, answer with type `name` and the full name of each, first name first, in the words of the text, without titles, ranks, jobs, agencies or legal wording, but with a suffix such as Jr. Leave out a nickname in quotation marks or brackets. Give persons who share a last name the last name each. If it names none, answer with type `not-name`. If you are not sure, answer with type `unknown` and the reason in one short sentence.

   The model is `claude-opus-5-5` at low effort. Up to 50 texts go in one call. The answer is JSON checked against a schema, which `claude-code-client.ts` already does:

   ```json
   {
     "answers": [
       { "line": 1, "type": "name", "names": ["Joe Longway"] },
       { "line": 2, "type": "name", "names": ["Robert Smith", "Mary Smith"] },
       { "line": 3, "type": "not-name" },
       {
         "line": 4,
         "type": "unknown",
         "reason": "Could be a person or a company."
       }
     ]
   }
   ```

   JSON and not YAML: in YAML an unquoted surname Null, or a name with a colon, is read as something else.

8. **Checking the answer.**
   - Every word of each name must be in the text, in any order. If one is not, the answer for that text counts as `unknown`, and so does a missing answer, or more than one for the same text.
   - The schema requires `names`, with at least one, for type `name` and `reason` for type `unknown`, and allows neither for another type. `not-name` gives `not-a-person`, and `unknown` gives `name-unknown`.
   - When the client gives a batch the result `failed`, for example because Claude rejects the request with status 400 or gives no answer that fits the schema, the texts are asked again in two halves, down to one text, so that one bad text does not lose the others. A single text that still fails counts as `unknown`, with the client's message in the log.
   - A failure that the client takes for an outage, such as a timeout, is tried again as `claude-code-client.ts` does today, and then counts as AI not available (decision 10). The client does not change.

9. **Only `name` and `not-name` are saved as the answer for a text.** `unknown` is not, so the next run asks again. The record of each call (ADR 0039) holds the whole answer, and no later run uses it, because the request has the ID of the command (`runId`). Each saved answer is a `CallResult` of its own, in the cache intake has today. `cache-call-results-and-files` plans to replace that cache; it comes later and carries these answers over with the others already there. An answer is saved under the text, with capitals, accents, repeated spaces and punctuation ignored, except commas, "&", "/", ";", quotation marks and brackets, which decision 4 reads, and with the prompt and the effort. An apostrophe in a word is not a quotation mark. The same text is asked again only when the prompt or the effort changes; a change of model uses the saved answers (ADR 0039, section 1). Answers are kept for each source (ADR 0039, section 4a).
10. **AI not available.** The result is `ai-not-reached`: no match in this run, and the next run asks again. The run goes on with the saved answers, and asks nothing more. Decision 20 has what is logged. The log can name the officer for `org/policeconduct/submissions` too, because the name in a report is public (owner, 2026-12-20).
11. **Two officers fit one person.** Neither is linked to that person. Both can still match other texts. This holds also when one of them has the name exactly as written.
12. **Variants are made once for each name in a run** and kept in memory. They are not saved to disk: saved ones would be out of date when the short names or rules change.
13. **One module in intake makes the variants.** `src/shared/names/name-variants.ts` takes the name in parts, `{ first, middle, last, suffix }`, and returns the variants of each part. Only `first` and `last` are required. It does not compare names or mark any variant: the caller decides what is a match. The officer's parts come from `personnel`. The matcher splits the person's name from the text into parts (rank and suffix from fixed lists, the rest as in decision 6), asks for the variants of both names, and applies decisions 6, 11 and 14.
14. **Suffix.** Two names that both have a suffix must have the same one: Jr does not match Sr. When only one has a suffix, it is ignored. Only Jr, Sr and I to V count: 11,103 officers have a stored suffix, and a few are stray letters such as F, R and M. Directly after a name, "Senior" is read as Sr, "Junior" as Jr, and "2nd", "3rd", "4th" and "5th" as II, III, IV and V, unless that word is the candidate's own last name. The same holds when the last name comes first, after the first name or directly after the last name: "Smith, John Senior" and "Smith Senior, John" are John Smith Sr. When another word that is left out follows with no comma between, the text goes to AI, because the two can be a rank: "John Smith, Senior Corporal", "John Smith, 2nd Lieutenant". In "John Smith Senior, Sergeant" it is the suffix. The officer's stored prefix is never compared.
15. **Short names** are in `src/shared/names/short-names.yaml`, grouped by name and looked up in both directions, with both names of a pair compared without punctuation. "K.C." in the list stands for "K.C.", "K. C." and "KC", so each of them fits Kasey. The list also has pairs of two short names, such as Bob and Bobby, and they stay. The list comes from `names.csv` in `NickCrews/nicknames` (Apache License 2.0) and is edited here: pairs that are two different names, such as Robert and Billy, are removed, and missing short names are added. The variants module is given the list; nothing else reads it.

16. **Several jobs at one agency.** A person with more than one job there is one person, not two. The link goes to the job that started most recently on or before `recordDate`. In the whole-name test of 2026-12-19 (Measured), 1,148 of 5,946 links were to such a person. When `recordDate` is `null`, it is the job that started last. A job with a start date comes before one without. When several of those jobs started on the same day (48 of 5,946 links), it is the Peace Officer job, by `agency_personnel.title`; if there is none, a job that is not Jailer or Telecommunications Operator; if there is none of those either, or several are left, such as two Peace Officer jobs, the one whose `agency_personnel` ID in the database is first in order. The same order is used when none of the jobs left has a start date.

17. **AI in the transform.**
    - The command gives the name reader (`person-name-reader.ts`, which asks the question of decision 7), with the Claude client (`claudeCode`) and the saved answers, to the data context; sources never see it.
    - This is new. ADRs 0032 and 0036 call the transform deterministic, ADR 0030 does so for submissions, ADRs 0023 and 0037 each have a sentence that says so, and ADR 0044 gives it no service clients. The accepted spec `config-driven-source-import` says the same input gives the same manifest (the Artifacts a source's `run` returns) without the network. This decision is an exception to all of these; task 2.3 records it in the ADRs, and this change's spec for `config-driven-source-import` has it. The `service-clients` spec of `cache-call-results-and-files` records it already, and so does "Run is deterministic" in the spec of `add-youtube-policeactivity-source`; task 1.7 corrects that spec's sentence about network access.
    - Exceptions to ADR 0039: a failed service check does not stop the command, and an earlier finding (a note about a problem with a record, shown with that record or, when the record is left out, on the state's licensing authority) is marked resolved when AI was not reached (section 5; decision 20 has the rule); AI is asked in the transform and not only in `data generate` (section 7), because the answer decides which records the transform writes; and the name reader uses the saved answers directly (section 6), because one call gives up to 50 answers that are saved one by one.
    - The same input with new saved answers is imported again. ADR 0002 says that a second import of the same Artifacts is refused. This change removes that rule. The check for it in `existing-import.ts` is deleted: it looks in folders where nothing is written and so refuses nothing today, and a reset already imports the same input again.

18. **People with no name.** John or Jane Doe or Roe, also with a number ("John Doe 1", "Jane Roe 2"), and Doe, Does, Roe or Roes with a number, with or without John or Jane ("Does 1-10", "John Does 1-10"), have the result `not-a-person`, also with a rank before or after them or the last name first ("Doe, John"), and before candidates are looked for. Each name AI returns is checked the same way. No other text is treated this way: not a sentence with the word "does", and not an officer named Robert Roe.
19. **Dates.** An officer is left out only when the job certainly started after the record. The matcher reads `recordDate` the same way for every source: a full date, also with a time after it (`2023-12-04T08:00:00Z` is its date as written), a year and month, or a year. A year or a month counts as its last day. Any other value, such as `2023-13` or `2023-02-30`, counts as `null` and is logged; a blank one counts as `null`. PSV (the Police Sexual Violence Project, `org/psvproject/arrest-tracker`) logs a `conductDate` it skips. Each source passes the following, and `null` when the record has none. A source does not pass a blank text. The date in the source's own record stays as it is: `filed_date` from Clearinghouse, and a submission's `incident_date`, which must still be blank or a full date and time for the report to be published.

    | Source                          | Text                                | `recordDate`                                                                                                                                              |
    | ------------------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
    | `com/courtlistener/www/api`     | Each party                          | Filing date                                                                                                                                               |
    | `net/clearinghouse/api`         | Each defendant                      | Filing date when the matcher can read it, else the filing year itself, not its 1 January                                                                  |
    | `org/policeconduct/submissions` | The officer's name in the report    | Incident date                                                                                                                                             |
    | `org/psvproject/arrest-tracker` | The officer's name from the article | Latest `conductDate` of the person's accusations that the matcher can read, by its last day (2021 is later than 2021-05), else `publishedOn`, else `null` |
    | `com/youtube/policeactivity`    | Each name its pattern finds         | Date of the video                                                                                                                                         |
    | `gov/irvingtx/arrests`          | Each officer's name                 | `null`                                                                                                                                                    |

    Irving passes `null` because each officer has one arrest profile there, on the job that started last, not one for each arrest date. An arrest before that job started is counted there too.

    Irving's acquire turns "LAST,FIRST" into "FIRST LAST". That stays: it reads a column and matches nothing.

    A source can find the text that names a person, as YouTube's pattern does. Only the matcher decides who it is.

20. **What sources do with the results.**

    - Every match is linked, also when another person in the same text is not matched.
    - CourtListener, Clearinghouse, PSV and YouTube count a record with no link under one reason, "no officer linked", in place of "no matching officer" and "names no officer the database knows". PSV's count stays in spreadsheet rows, several of which can cite one article. Irving keeps its own totals and logs no line for each arrest: a name is unresolved when none of its results is a link, and each linked officer gets the arrest.
    - A record that a source leaves out for a reason of its own, before it looks for names in it, keeps its present count and its present log, and is not part of "no officer linked". These are, for PSV, an article that could not be retrieved, was not read or supports no officer identity, and a total or heading line of the spreadsheet; for Clearinghouse, a case where no defendant names the agency and an agency name with no distinctive word; for submissions, a report that is not approved.
    - This change does not alter what submissions does with an approved report that has no linked officer. Today it is held, which means not published. The owner ruled on 2026-11-19 that it stops the transform instead; a task of `report-every-left-out-source-record` builds that. The reasons of the matcher are in the log in both cases.
    - Log, by the matcher, for every source, Irving too:
      - one line for each text that is `name-unknown` or `ai-not-reached`, with AI's reason or intake's own;
      - one line for each text that AI answered with `name` or `not-name`, now or in an earlier run, and that linked nobody in this run, with the text and the answer. Only here are a text and its saved answer together: the saved answer holds only a hash of the text;
      - when its texts are done, the number that are `ai-not-reached`.
    - Log, by each source but Irving: one line for each record in which it looked for names and that has no link. A record is a case in the file of one agency, an article, a video or an approved report. The line has:
      - the count of each reason, and the names that several officers fit;
      - for a name that did not go to the matcher, why: "agency not found" or "state unknown" for PSV, "agency not found" or "name or agency blank" for a submission;
      - "no name found" when the record has no name at all or, for a source other than submissions, only blank ones.
    - A CourtListener or Clearinghouse case that fits an officer but has no title or filing date makes no link, only the finding it makes today. It gets a line with the `agencyPersonnelId` of each officer it fits, which is the source's own ID (decision 1). So does an approved report that fits an officer and is held because its location cannot be placed.
    - `mapping-report.json`, the file in PSV's state folder that says what became of each article and officer: a PSV record is an article, and gets one entry for each result. One that is not a match keeps the status `officer-unresolved` and also has the `reason`. The entry's `name` stays the one from the article.
    - A published submission gets one finding for each officer entry (one officer field of the report, which can name two people) and reason. An entry with two people not matched for the same reason has one finding, because a finding is stored by code and field. An earlier finding on an entry that is now `ai-not-reached` is marked resolved, and comes back when AI answers; this is an exception to ADR 0039, section 5.

    Each message follows "An officer entry in this report is not linked to an officer, because" when nobody in the entry is linked, and "An officer entry in this report is only partly linked, because" when somebody is. This replaces "An officer named in this report is not linked to it, because", which is not true when the entry names nobody. The second is for "Robert and Mary Smith" when only Robert Smith is linked. Each message is true for an entry with one name and for one with several. The findings for a blank name or agency (`officer-name-or-agency-blank`) and for an agency not found (`officer-agency-not-found`) keep their codes and get the first opening. Their reasons become "the entry gives no name or no agency" and "the agency the entry gives is not one this site lists", because "that officer" in the present ones would have nothing to refer to.

    | Reason                           | Code                           | Message                                                                                                       |
    | -------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------- |
    | `no-officer`, report with a date | `officer-not-on-agency-roster` | for a name in the entry, no officer was found who had started at the agency given by the date of the incident |
    | `no-officer`, no date            | `officer-not-on-agency-roster` | for a name in the entry, no officer was found on the roster of the agency given                               |
    | `several-officers`               | `several-officers-fit-name`    | a name in the entry fits more than one officer on the roster                                                  |
    | `not-a-person`                   | `officer-name-not-a-person`    | the entry, or a part of it, does not name a particular person                                                 |
    | `name-unknown`                   | `officer-name-unclear`         | an officer's name could not be read from the entry                                                            |
    | `ai-not-reached`                 | None (ADR 0039, section 5)     | The log only; the next run asks again                                                                         |

21. **Links the owner does not want** go in the source's `excluded.yaml`, by record kind and key, with `data exclude` (owner, 2026-12-20). A link is a `CivilCasePersonnel`, `CoverageLinkAgencyPersonnel` (article or video), `ReviewPersonnel` (submitted report) or `ArrestProfile` (Irving).
    - A licensing authority is the state body that licenses officers. Intake records an exclusion on the authority whose `source_namespaces` has the source, or whose `source_exclusions` already has the record, so that a reader of its page sees what was left out. When there is none, `attachExclusionEvidence` in `exclusion-annotations.ts` stops the transform. None of these six sources has one, so today every exclusion stops them. CourtListener, Clearinghouse and PSV do write authority records, but only to carry findings, with neither of the two fields.
    - When no authority in the output names the source in either field, that is no longer an error. The existing code in `src/cli/transform/index.ts` then removes and logs the record as it does now. The rule is the same for every source and kind of record, because `AGENTS.md` allows no special case for either. When an authority does name the source, what is recorded on it and today's errors stay as they are.
    - For every source, when an exclusion's record is not in the output, one line in the log says that it matched no record, so that a wrong key is seen. This includes an exclusion with conditions (`when`), which is active only when its record is there and has those values. With no such authority, that is all it does. A reset loads several acquisitions, and the record is not in each one.
    - When the owner wants none of a record's officer links, the record is excluded instead (`CivilCase`, `CoverageLink` for an article or video, or `Review` for a submitted report), and its links go with it. Otherwise a record with no officer would be loaded, against ADR 0041. What counts is every acquisition a reset loads, taken together, after the owner has answered: one acquisition can have only the unwanted link of a case, and a later one also a link the owner wants. An excluded record stays out until the exclusion is removed, also when a later run finds another officer. An Irving arrest profile is itself the link; the agency's totals there are counted before exclusions.
    - CourtListener and Clearinghouse can both make the same link. It is then excluded in both, whichever list the owner refused it in.

22. **Transform of an older acquisition.** `data transform <source> --acquisition <folder>` reads the completed acquisition it names, which can be an older one, so that the links of every acquisition a reset loads can be compared before it. The state file that names the latest (`acquire.yaml` in the source's state folder) is not changed, because only the normal commands may change it, and a script that did so could leave it on an old one. `data generate` refuses the result unless that acquisition is the latest, as it does today.

## Later

- News search (`com/serpapi/landing-page-search`): use the shared matcher. It keeps its own matcher for now. It runs without the database, on officers read from the site's pages, which have each job's title and start date.
- Irving: arrest records that identify the officer, so that no name is looked up.
- A command that lets a person review a match and change it. Intake keeps the choice (owner, 2026-12-20).

## Alternatives

- Keep the similarity score and add ranks and short names to it: a score accepts different names that are spelled alike. Today Eric Jones and Erica Jones score 0.857, over the limit of 0.85, and Bob Smith and Robert Smith 0.286.
- Ask AI about every text: most need no question, and the rule gives the same answer each time.

## Measured

On 2026-12-19 decisions 3 to 5 and 11 were run on the same saved cases, comparing the whole name and not its parts, with a short list of short names made for the test and without AI: 5,946 links, including 4,051 of the 4,227 made today. The 176 links made today that this test does not make were not looked at one by one; task 2.1 shows them. 115 party lines fit two or more officers. 1,157 different lines would go to AI, about 24 calls; 137 of them are plain names that match nobody. Decision 4 has since been made stricter, so more will; task 1.3 counts them.

On 2026-12-20 the same cases were run three ways, also without AI:

| Comparison                                      | Links | Added to whole names    | Missing from whole names |
| ----------------------------------------------- | ----- | ----------------------- | ------------------------ |
| Whole names                                     | 5,946 |                         |                          |
| Part by part, a missing middle name always fits | 5,962 | 23                      | 7                        |
| Decision 6                                      | 5,956 | 10, such as J. Noe Diaz | 0                        |

The other sources were not measured.

With the published list of short names before any edit, 220 party lines fit two or more officers. Of 73 looked at, 64 could be either person ("Ed Gonzalez" for Eduardo or Edward Gonzalez) and 9 came from pairs to be removed (Salvador and Sally).

## Risks / Trade-offs

- With `courtlistener-agency-search`, a case is found when any of its documents names the agency, so a party of any kind with an officer's name is linked to that officer.
- Two people with the same full name cannot be told apart. _Walker v. FBI_ stays linked to an FBI officer of that name.
- Short names add matches and also ties: "Bob Smith" fits both Robert Smith and Bobby Smith.
- Spelling differences that match today, such as "Rusell Garza" for Russell Garza, no longer match. A last name first with no comma, such as "Nix Steven" for Steven Nix, goes to AI and matches only when AI puts the first name first.
- The transform now calls AI. A first run asks over a thousand texts for CourtListener alone, on the Claude subscription; later runs ask only about new texts and those with no saved answer.
- If Claude times out on a text every time, or refuses it in a way the client does not know, the other texts of its batch and those after it get no answer in any run. The log shows it as `ai-not-reached`.
- A fault that fails every AI call without being an outage, such as a changed answer of the `claude` program, is taken for many bad texts: every batch is split down to single texts, at least 2,290 calls in place of 24 for CourtListener, by the count under Measured, and every text is `name-unknown` until the next run.
- A case that fits an officer but has no title or filing date makes a finding that says it names an officer of the agency, as today. When the match is wrong, so is the finding, and no exclusion can leave it out. Tasks 2.1 here and 2.2 of `courtlistener-agency-search` show the owner these cases.
- Some records stop a source's whole transform, but only once they have a linked officer: a CourtListener case with no court or docket number or with a termination date that is not a date, a Clearinghouse case or a YouTube video that differs between two agency files, and a PSV article with no title. A new link can reach such a record, and an exclusion cannot help, because it is applied after the source's transform. These stops stay. On 2026-12-20 no saved record would cause one: no CourtListener or Clearinghouse case and no YouTube video has the fault, and no PSV article that could be retrieved has no title and names a person. When one occurs in task 2.1 here or 2.2 of `courtlistener-agency-search`, the work stops and the owner sees the record.
- A wrong AI answer that is saved stays until the prompt or the effort changes. A wrong link from it can be excluded; a missing one cannot be added. Tasks 2.1 here and 2.2 of `courtlistener-agency-search` show the owner the answers that gave no link, from the matcher's log (decision 20).
- A last name with a hyphen can match an officer who has only its second part: "Mary Smith-Jones" fits Mary Jones. In the saved CourtListener cases on 2026-12-20 this concerned two party lines: "SGT T-Teague", rightly linked to Thomas J. Teague, and one that fits two officers and is not linked. No rule is added for it.
- An exclusion of a link names the officer's job. When a later run links another job of the same person, the link comes back and needs a new exclusion.
- While AI is not available, some links are missing until a later run, and those from an older acquisition until another reset.
