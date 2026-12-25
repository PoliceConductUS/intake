# api

## Overview

The intake source for namespace `com/courtlistener/www/api`: civil cases from
CourtListener that name an officer of a known agency.

- `acquire` pages agencies from the data context, searches the text of complaint
  documents in the CourtListener REST v4 RECAP search for each agency's names
  through the shared CourtListener client, asks for each case's docket entries,
  parties and docket, and writes one `<agency source ID>.dockets.json` for each
  agency with the cases whose latest complaint with text names the agency. It
  downloads no document and makes no model call.
- `transform` reads those files, resolves person-named parties to agency
  personnel through the data context, and emits `CivilCases`,
  `CivilCasePersonnel`, `CivilCaseLinks` and `LicensingAuthorities` artifacts.
  It supplies no complaint summary.
- A case's complaint summary is worked out in `data generate` by the civil case
  resolvers in
  `src/cli/import/artifacts/facades/complaint-summary-resolvers.ts`, from the
  docket address the case carries as `primary_source_url`.

Every docket row the transform reads ends in one of these outcomes:

| The docket                                                                                                                                           | Outcome                                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Names an officer and has a title and a filing date                                                                                                   | A case is emitted.                                                                                                                                                             |
| Is in one agency's file and names no officer of the agency                                                                                           | Left out, logged, and counted as not selected under `no officer linked`.                                                                                                       |
| Is in several agencies' files and has no officer linked                                                                                              | Left out and logged; a `docket-no-officer-linked` warning on the licensing authority of the state of its agencies.                                                             |
| Names an officer but has no title or no valid filing date                                                                                            | No case; a `docket-not-buildable` warning on the licensing authority of the agency's state.                                                                                    |
| Has no ID, no address, or names an officer, has a title and filing date, and has no court, no docket number or a termination date that is not a date | The transform throws, naming the file and the docket. The acquire leaves out a case with no address, court or docket number, so only an older acquisition's file can hold one. |
| Has a field of the wrong type, or parties that are not a list of names                                                                               | The transform throws, naming the file and the docket.                                                                                                                          |
| Is in several agency files with copies that differ apart from parties, or links an officer and is in files of agencies in different states           | The transform throws, naming both files, or the docket and the states.                                                                                                         |

## Interface

- `intake.source.ts:source` - the `IntakeSource`: `description`, `produces`
  (`CivilCases`, `CivilCasePersonnel`, `CivilCaseLinks`,
  `LicensingAuthorities`), `acquire`, `transform`.
- `acquire.ts:acquire` - `SourceAcquire`;
  `({ sourceDir, data, logger, clients }) => Promise<void>`.
- `acquire.ts:STATE_COURTS` - state or territory code to the CourtListener court
  ids searched for it.
- `acquire.ts:Docket` (not exported) - type; one docket as `acquire` writes it:
  `id`, `case_name`, `docket_number`, `court` (the docket's `court_id`),
  `date_filed`, `date_terminated`, `cause`, `absolute_url`, `parties` (the names
  of every party of the docket, plaintiffs and defendants, not only those in the
  caption; a blank party name is left out and logged as
  `com/courtlistener/www/api: docket <ID>: party <n> has a blank name and is left out.`,
  where `<n>` counts from 1 (owner, 2026-12-21); a party with a missing or
  null name is a blank one, and the case stays (owner, 2026-12-22)), and `complaint` (`document_number` and `absolute_url` of the
  complaint that kept the case).
- `acquire.ts:shortForms` - the short forms of a stored agency name: `X Police`
  and `X PD` for `X Police Department`; `X Sheriff` and `X Sheriff's Department`
  for `X Sheriff's Office` (also written `Sheriffs` or with a curly apostrophe);
  `X Precinct N Constable` for `X Constable Precinct N`; none for any other
  name.
- `acquire.ts:findCase` - the docket entries, parties and docket of one case,
  and the complaint that decides it.
- `transform.ts:transform` - `SourceTransform`;
  `({ paths, data, logger }) => Promise<{ artifacts, accounting }>`. Reads the
  `*.dockets.json` files named in `paths`, or found in the directories in
  `paths`.

## Invariants

- `acquire.ts:acquire` - searches each agency back to `earliestStart`, the
  earliest start of any of its officers, current or former
  (`filed_after=<date>`). An agency whose officers have no start date is
  searched back to 2022-01-01 (`acquire.ts:FILED_AFTER_WITHOUT_START`, not
  exported). `filed_after` limits documents only, so the search can return a
  case filed earlier through a later amended complaint. The acquire then leaves
  that case out of the agency's file, because its `date_filed` is before the
  agency's date.
- `acquire.ts:acquire` - throws
  `com/courtlistener/www/api: agency <agency ID> has no name.` for an agency
  with a blank name, and
  `com/courtlistener/www/api: agency <agency ID> is in state "<state>", which has no court list.`
  for a state with no `STATE_COURTS` entry. Nothing is searched.
- `acquire.ts:acquire` - an agency's names are its stored name, its alternate
  names and the short forms of its stored name (`acquire.ts:shortForms`).
  `courtlistener-client.ts:complaintSearchPhrases` sends each as an exact
  phrase, in three spellings when it has a word with an apostrophe or the word
  "Sheriffs" ("Sheriff's", "Sheriff’s", "Sheriffs"), with `/`, `\` and `"` as
  spaces, sorted and each once, joined by `OR` in one search of `plain_text`,
  limited to documents whose `description` or `short_description` has
  "complaint".
- `acquire.ts:acquire` - only the district courts of the agency's state are
  searched: the `STATE_COURTS` entries that are not circuit courts
  (`^ca(\d+|dc|fc)$`). California's `cacd`, `caed`, `cand` and `casd` are
  district courts.
- `acquire.ts:acquire` - agencies with the same phrases and courts share one
  search, from the earliest of their dates. Each agency's file holds only the
  cases whose date is on or after its own date. Two agencies with one name in
  different states each have their own search.
- `acquire.ts:acquire` - each case returned is asked for once, whatever agencies
  found it: first its `docket-entries`, then, only when its complaint qualifies
  (`acquire.ts:findCase`), its `parties` and `dockets/<id>/`. Every request is
  made with `refreshAfterMs` of 120 days
  (`courtlistener-client.ts:REFRESH_ENTRIES_MS`).
- `acquire.ts:findCase` - when the `docket-entries` answer failed or cannot be
  read, or a document the search returned is missing from it or has blank text,
  it asks once more with `force: true`, which skips the saved answer. A forced
  request that fails is a failed lookup with the reason
  `its docket entries could not be had (<error>)` and a time to try again. A
  forced answer that is not JSON or not a page of results (a 2xx body) is a
  failed lookup with the reason `its docket entries could not be read
(CourtListener's answer for <url> does not have the expected shape.)` and no
  time to try again (ruling A, 2026-12-20). A forced answer whose entries have the wrong
  shape is a failed lookup too, with the reason
  `its docket entries could not be read (<problems>)` and no time to try again
  (owner's ruling, 2026-12-20).
- `src/shared/services/courtlistener-client.ts` - a saved search,
  `docket-entries` or `parties` answer that does not fit (`results` must be a
  list of objects) is a failed call with the error
  `CourtListener's answer for <url> does not have the expected shape (<problems>).`
  A saved search, `docket-entries`, `parties` or docket answer whose file is
  not JSON is a failed call with the error
  `CourtListener's answer for <url> is not JSON (<SyntaxError message>).`
  Either fires the one forced request: for a search or `parties` answer
  (ruling d), a `docket-entries` answer (ADR 0039, 3a) or a docket answer
  (owner, 2026-12-22); the case
  fails with no time to try again only when the fresh answer cannot be read
  either.
- `acquire.ts:findCase` - a saved `parties` answer from an earlier acquire
  that cannot be read (a 2xx body that is not JSON or not a page, one that
  does not fit, or a party name that is not text) gets one forced request; a fresh answer that can be read is used. A
  fresh answer that cannot be read gets none: the lookup fails with the reason
  `its parties could not be read (<problem>)` and no time to try again
  (owner, 2026-12-21).
- `acquire.ts:findCase` - the complaint is the one
  `src/shared/courtlistener-complaint.ts:latestComplaint` picks, the latest
  complaint with text. A case whose complaints all have no text, or whose latest
  complaint with text is not among the documents the search returned, is left
  out. A failed parties or docket call is a failed lookup, with the reason
  `its parties could not be had (<error>)` or
  `its docket could not be had (<error>)` and a time to try again (owner's
  ruling, 2026-12-20). A 2xx docket answer that is not a JSON object is
  `its docket could not be read (CourtListener's answer for <url> does not have the expected shape.)`,
  with no time to try again (ruling A, 2026-12-20); a saved one first gets one forced
  request (owner, 2026-12-22); a 2xx parties answer that is not JSON or not a page is `its parties could not be
read (<that error>)`, with no time to try again (owner, 2026-12-21). A party
  whose name is not text is a failed lookup with the reason
  `its parties could not be read (party <n> has a name that is not text: <name as JSON>)`,
  and a docket answer that does not fit the docket schema is one with the
  reason
  `its docket could not be read (CourtListener's answer for <url> does not have the expected shape (<problems>).)`;
  neither has a time to try again, and a saved docket first gets one forced
  request. The client checks the docket schema
  (`src/shared/services/courtlistener-client.ts`, not exported): `absolute_url`,
  `court_id`, `docket_number`, `case_name`, `cause` and `date_filed` may be text,
  null or missing; `date_terminated` may be null, missing, blank or a real day (else
  `is not a real day`). A field of another type fails the lookup. A blank or
  missing `absolute_url`, `court_id` or `docket_number` leaves the case out
  with the reason `its docket has no address`, `its docket has no court` or
  `its docket has no docket number` (owner's ruling, 2026-12-20). A party with a missing, null or blank name is only skipped and logged; the
  case stays (owner, 2026-12-21 and 2026-12-22). Only a readable answer
  that lacks data leaves a case out: no complaint with
  text, a complaint that does not name the agency, a docket with no address,
  court or docket number, or no date.
- `acquire.ts:acquire` - each failed lookup is logged as
  `com/courtlistener/www/api: docket <ID>: <reason>; try again after <time>.`,
  or `com/courtlistener/www/api: docket <ID>: <reason>.` when it has no time to
  try again. The agencies whose search returned that case get no file, and the
  acquire fails at its end naming the case
  (`docket <ID> (<agency name> (<agency ID>), ...): <reason>`, with
  `; try again after <time>` when there is one) (owner's ruling, 2026-12-20).
- `acquire.ts:findCase` - the case's date, saved as `date_filed`, is the
  docket's `date_filed` when it is a calendar date in `YYYY-MM-DD` form, else
  the earliest such `date_filed` among its docket entries. When the docket's
  `date_filed` is given but is not such a date and an entry gives the date, it
  logs
  `com/courtlistener/www/api: docket <ID>: its filing date "<date_filed>" is not a real day, so the earliest dated docket entry gives the date.`
  A case with no date either way is left out with the reason `no-date`, or,
  when the docket's `date_filed` is given but is not a real day,
  `no-date (its filing date "<date_filed>" is not a real day, and no docket entry has a date)`.
  The saved `absolute_url`, `court` and `docket_number` are trimmed.
- `acquire.ts:acquire` - a case is kept for an agency only when its latest
  complaint with text was returned by that agency's search. When a phrase of the
  agency is part of a longer name of another agency in the same state
  (`data.agencyNamesInState`, with their short forms), the case is kept only
  when one of the agency's phrases is in the complaint's `plain_text` outside
  every such longer name. In that check, a case whose complaint text has none of
  the phrases is left out too.
- `acquire.ts:acquire` - every case left out is logged as
  `com/courtlistener/www/api: docket <ID> left out: <reason>.`, or
  `... left out of <agency name> (<agency ID>): <reason>.` when it is left out
  for one agency only. A case left out of an agency's file because its
  `date_filed` is before that agency's date is not logged.
- `acquire.ts:acquire` - a search that fails (`failed`), or that is `skipped`
  because CourtListener went down during the run, writes no file for any agency
  that shares it. Every other search is made. A per-case request skipped in an
  outage writes no file for any agency whose search returned the case. When a
  search gave no answer or a case lookup failed, the acquire throws
  `com/courtlistener/www/api: <parts>. Running the acquire again, after any time given below, makes only these:`,
  or `... makes these and the skipped calls:` when calls were skipped. `<parts>`
  joins `<n> search(es) gave no answer`, `<n> search(es) could not be read`,
  `<m> case lookup(s) failed` and, when calls were skipped, `calls were
skipped`, each only when it has any, with commas and a last `and`. The lines
  that follow are, in order: each search that gave no answer
  (`<agency name> (<agency ID>), ...: failed (<error>); try again after <time>`
  or `...: skipped, because CourtListener is down; try again after <time>`),
  each search that could not be read, with no time
  (`<agency name> (<agency ID>), ...: <error>` or
  `<agency name> (<agency ID>), ...: search result {"docket_id":…,"id":…} has <fault>`),
  each failed lookup
  (`docket <ID> (<agency name> (<agency ID>), ...): <reason>; try again after <time>`,
  or with no time for an answer that cannot be read),
  each skipped case
  (`docket <ID> (<agency name> (<agency ID>), ...): skipped, because CourtListener is down`),
  and the `formatServiceSkips` line of each skipped service. Otherwise, when
  calls were only skipped, it throws
  `com/courtlistener/www/api: the acquire is not complete. Run it again to make the skipped calls.`
  followed by the skipped-case lines and the `formatServiceSkips` lines. Either way the acquire is not recorded as completed. Files
  already written stay. The CourtListener client throws
  `ServiceUnavailableError` when the service is down, or
  `COURTLISTENER_API_TOKEN` is not set, before the first search.
- `acquire.ts:acquire` - a saved search answer, from an earlier acquire, that
  cannot be read (a 2xx body that is not JSON or not a page, or one that does
  not fit), or one with a result that has no docket or document ID, gets
  one forced request; a fresh answer gets none. When the fresh answer cannot be
  used, that search fails: its
  agencies get no file, the other searches still run, and the acquire throws
  at its end with `<n> search(es) could not be read` and the line
  `<name> (<agency ID>), ...: search result {"docket_id":...,"id":...} has no docket ID`
  (or `... has no document ID`, `... has a docket ID that is not a whole
number`, `... has a document ID that is not a whole number`), or
  `<name> (<agency ID>), ...: <the client's error>` for a body that cannot be
  read (owner, 2026-12-21).
- `acquire.ts:acquire` - throws
  `... (invariant broken).` when its own bookkeeping fails:
  `docket <ID>: a succeeded docket-entries answer was not read`,
  `docket <ID>: a failed lookup has no time to try again`,
  `an entry's recap_documents is not a list after latestComplaint read it`,
  `docket <ID> was not asked for`,
  `docket <ID>: the complaint's text was not kept for <agency name> (<agency ID>), whose search needs the name check`,
  and `a search that succeeded was not read`.
- `transform.ts:transform` - checks each saved docket's fields with zod (`id`
  text or a number; `case_name`, `docket_number`, `court`, `date_filed`,
  `date_terminated`, `cause` and `absolute_url` text or null) and throws
  `com/courtlistener/www/api: <file> docket <position> does not have the expected shape (<problems>) (invariant broken).`
  for any other type (owner, 2026-12-22).
- `transform.ts:transform` - throws
  `com/courtlistener/www/api: transform requires a data context (DATABASE_URL) to resolve officers (ADR 0023).`
  when `data` is undefined.
- `transform.ts:transform` - throws
  `com/courtlistener/www/api: cannot read input path <path>: <problem>` for a
  path that cannot be read as a directory, and
  `com/courtlistener/www/api: cannot read <file>: <problem>` for a file that
  cannot be read or is not JSON. The directories in `paths` are scanned
  (`transform.ts:collectEnvelopePaths`, not exported) only when no path in
  `paths` ends with `.dockets.json`.
- `transform.ts:transform` - every throw below starts with
  `com/courtlistener/www/api: `. It throws
  `<file> has no agency ID, name or state.` and
  `<file> has no list of dockets.` A file whose `agency` or `dockets` is of
  another type throws
  `<file> does not have the expected shape (<problems>).`
- `transform.ts:transform` - throws `<file> docket <position> has no ID.`
  (`<position>` counts from 1) and `<file> docket <ID> has no address.` for
  any docket, and
  `<file> docket <ID> names an officer but has no court or no docket number.`
  (the acquire now leaves such a case out, so only an older acquisition's file
  can hold one)
  and `<file> docket <ID> has a termination date that is not a date: <value>.`
  (the value as JSON, so text is in double quotes; a `YYYY-MM-DD` value that
  is not a real day, such as `2023-02-30`, throws too) for a docket that would
  build a case. It throws
  `<file> docket <ID> has parties that are not a list of names: <value as JSON>.`
  for any docket whose `parties` is present and not a list of strings.
- `transform.ts:transform` - reads the files in the order of their names sorted.
  A docket in several agencies' files is one record: its parties are matched
  once, with the docket ID as `record`, and the docket's `date_filed` as a
  `filed` date, or no date when `date_filed` is blank. A docket in one
  agency's file is matched at that agency. A docket in several agencies' files
  is matched only at the agencies it names as a party (owner, 2026-12-24): those
  with a name that one of the docket's party texts is, compared as
  `resolveAgency` compares an agency name (`agencyNameSpellings` in
  `src/cli/import/artifacts/case-normalization.ts`). An agency's names are
  `agency.name` of its file and, when the file has it, `agency.names`. A city
  or county is not its department. When the docket names none of its agencies,
  each party text is still given to the matcher, with no agency, so that a
  saved match is returned. An officer is linked only when officers fit at one of
  the agencies given and no other. A docket whose records differ between files, apart
  from its parties, stops the transform. Parties are not compared: the case has
  every distinct name of every copy, the first file's names in their order, then
  each new name of a later file in file order (owner, 2026-12-22). A personnel
  record is linked to a case once, for the first of these names that matches
  it; a later name matching the same record goes unmatched (owner, 2026-12-22).
  The stop is
  `docket <ID> in <file> is different from the same docket in <file>.`, and a
  docket with a party linked to agency personnel whose agencies are in
  different states stops it with
  `docket <ID> is in the files of agencies in different states: <states>.`
  The check runs after matching; a docket in agencies of different states with
  no party linked is left out as any docket in several agencies' files with no
  officer linked (owner, 2026-12-22).
- `transform.ts:transform` - a docket with no party linked to agency personnel
  is left out; the log line is
  `com/courtlistener/www/api: docket <ID> (<URL>) left out: no officer linked: <how many parties have each reason>.`
- `transform.ts:transform` - a docket in several agencies' files with no party
  linked also adds one `docket-no-officer-linked` warning, with the docket ID
  as its source record ID, to the findings of each state of its agencies
  (owner, 2026-12-24). The message is
  `A court record found in searches for <n> agencies is left out of this site because no officer is linked to it. An officer is linked to such a record only at a department that the record names as a party. You can see the record here: <docket URL>`,
  and its log line ends
  `; found for <n> agencies, so reported on the licensing authority of <states>.`
  in place of the full stop.
- `transform.ts:transform` - officer matching runs before the title and date
  check. A docket that names an officer but has no `case_name`, or no
  `date_filed` that is a real `YYYY-MM-DD` day, writes no case and adds one
  `docket-not-buildable` warning, with the docket ID as its source record ID, to
  the findings of the one state of the docket's agencies (a docket with an
  officer linked in agencies of different states stops the transform). The message is
  `A court record naming <who> is left out of this site because CourtListener, a free website of court records, lists it without <what>. You can see the record here: <docket URL>`
  (it names the docket, which is left out even when another docket of the same case is kept),
  where `<who>` is `an officer of <agency name>` for the agency of the linked
  officers' agency_personnel rows (`agencyOfPersonnel`), or
  `officers of <agency name>, <agency name> and <agency name>` when they are at
  more than one of the docket's agencies, in the order the docket's agencies
  were read, each agency named once. The agency IDs compare as the source's own
  IDs: the acquire writes each agency's ID with `ledger.sourceIdFor`, and
  `agencyOfPersonnel` returns the same reverse-recorded name, so an alias ID
  never reaches a dockets file. A linked row at an agency that is not one of
  the docket's stops the transform with
  `docket <ID>: agency_personnel row <ID> is at agency <ID>, which is not one of the docket's agencies (invariant broken).`,
  and a data context with no `agencyOfPersonnel` stops it with
  `the transform data context has no agencyOfPersonnel.` (owner, 2026-12-22).
  `<what>` is `a title`, `a filing date` (blank `date_filed`),
  `a filing date that is a real day (it gives "<date_filed>")`, or the title
  and one of those joined by `and`. The log line is
  `com/courtlistener/www/api: docket <ID> (<URL>) left out: names an officer (<agencyPersonnelId>, ...) but has no <title | filing date | filing date that is a real day (it gives "<date_filed>") | both joined by and>; reported on the licensing authority of <STATE>.`
  The same docket found for two agencies of one state is reported once.
- `transform.ts:transform` - emits one `LicensingAuthorities` record for each
  state it read a file for, through
  `sources/lib/state-authority-findings.ts:stateAuthorityRecords`: a partial
  update selected by the state's location path, with `metadata.defects` holding
  that state's findings, and an empty list when there are none. `data generate`
  fails for a state that has no licensing authority.
- `transform.ts:transform` - the case id is
  `civilCaseNaturalId(court, docketNumber)`. `claims_summary` is the docket's
  `cause`, else the case name. `location_path_id` is the lower-cased state that
  all of the docket's agencies are in. `primary_source_url` and the
  `CivilCaseLinks` record carry the docket's `absolute_url`, with
  `https://www.courtlistener.com` added in front when it does not start with
  `http`.
- `transform.ts:transform` - CourtListener dockets with one court and docket
  number give one case, written once after every docket is read. The rules
  below choose among kept dockets only: a docket left out for no officer
  linked, no title or a filed date that is not a real day does not count
  (owner, 2026-12-22). The case has the first kept docket's page
  (`primary_source_url`) and `CivilCaseLinks` link; each docket's own page is
  left out of the compare, and the officers of every kept docket are linked.
  Every kept docket must match on all fields but end date
  (`date_terminated`), cause and title. The kept dockets with the latest end
  date (a blank end date counts as still open, so it is latest) supply all
  three, and the `claims_summary` and `slug` made from them; the other
  dockets' end date, cause and title are not compared (owner, 2026-12-22).
  Those latest dockets must have the same title and the same filled-in cause;
  a blank cause (the docket's own `cause` is blank) gives way to a filled-in
  one (owner, 2026-12-22). The end date, cause and title, and whether the
  transform stops, do not depend on file or docket order; the page and link
  come from the first kept docket. Any other difference stops the transform with
  `case <case ID> from docket <ID> in <file> is different from the same case from docket <ID> in <file>.`,
  naming the two dockets that differ (owner, 2026-12-22).
- `transform.ts:transform` - `accounting` has one entry, `dockets`: every
  docket, counted once however many files have it, is emitted, reported (a
  `docket-not-buildable` or `docket-no-officer-linked` warning), or not
  selected under `no officer linked`. The last log line of the transform counts
  the cases, case-personnel links and source links written and the dockets left
  out by reason.

## Side Effects

- `acquire.ts:acquire` - reads no setting. `COURTLISTENER_API_TOKEN` is read by
  the CourtListener client.
- `acquire.ts:acquire` - pages agencies with
  `data.agencies({ selectedOn, cursor, limit: 50 })`, with no list of states,
  so an agency in a state with no `STATE_COURTS` entry is read and stops the
  acquire (`selectedOn` is today's date as `YYYY-MM-DD`, worked out once for the
  acquire). The data context reads `public.selected_agency` once for each date,
  and again after a failed read; a row it cannot read throws
  `Cannot read <what>: <problems>`, where `<what>` is `agency <ID>`,
  `agency <ID> in <state>` or `a selected agency on <date>`.
- `acquire.ts:acquire` - reads the other agencies of each agency's state with
  `data.agencyNamesInState(state, agencyId)`.
- `acquire.ts:acquire` - calls `clients.courtListener.searchComplaints`,
  `docketEntries`, `docketParties` and `docket`, which read and write the cache
  of call results; writes
  `<sourceDir>/<encodeURIComponent(agency ID)>.dockets.json` and no other file.
  Each file has `agency` (`id`, `name`, `state` and `names`, the phrases
  searched) and `dockets`. It logs each case left out, one line for each agency
  and the counts.
- `transform.ts:transform` - reads the `*.dockets.json` files; calls
  `data.resolvePersonnel` once with the parties of every docket; logs each
  docket left out and the counts. No writes.

## Verification

- Run:
  `npx vitest run test/sources/com/courtlistener/www/api test/import/artifacts/complaint-summary-resolvers.test.ts test/import/complaint-summary.integration.test.ts`
