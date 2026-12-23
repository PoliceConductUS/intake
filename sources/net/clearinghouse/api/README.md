# net/clearinghouse/api

## Overview

Intake source for the Civil Rights Litigation Clearinghouse (source namespace
`net/clearinghouse/api`). The acquire phase searches the Clearinghouse API for
policing civil cases for every agency in `public.selected_agency` for the run
date and writes one `<agency ID>.cases.json` file per searched agency. The
transform phase reads those files and returns `CivilCases`, `CivilCasePersonnel` and
`CivilCaseLinks` artifacts for cases whose defendants name the agency and
include at least one officer that resolves to an `agency_personnel` record. It
also returns a `LicensingAuthorities` artifact that carries a finding for each
such case it could not build, on the licensing authority of the agency's
state. Every case read ends as emitted, reported or counted under a reason.

## Interface

- `intake.source.ts:source` - the `IntakeSource` declaration: `description`,
  `produces: ["CivilCases", "CivilCasePersonnel", "CivilCaseLinks", "LicensingAuthorities"]`,
  `acquire` and `transform`. It declares no `request`.
- `acquire.ts:acquire` - `SourceAcquire`,
  `({ sourceDir, env, data, logger }) => Promise<void>`. Searches the
  Clearinghouse per agency name and state, attaches each case's dockets, and
  writes the per-agency `.cases.json` files.
- `acquire.ts:isNoResults` - `(status, body) => boolean`. True only for a 400
  response whose body is an array whose first entry starts with `No results`.
- `transform.ts:transform` - `SourceTransform`,
  `({ paths, data, logger }) => Promise<{ artifacts, accounting }>`. Returns four
  artifacts: `CivilCases`, `CivilCasePersonnel` and `CivilCaseLinks`, each a
  map of record key to `{ spec }`, and `LicensingAuthorities`, built by
  `stateAuthorityRecords`. `accounting` has one entry, for the input `cases`.
- `state-ids.ts:CLEARINGHOUSE_STATE_ID` - `Record<string, number>` from an
  upper-case two-letter code (50 states, DC, GU, MP, PR, VI) to the
  Clearinghouse `state` query-parameter id.

Shared code used: `slugify` from
[`../../../lib/civil-defendants.ts`](../../../lib/README.md), the helpers of
[`../../../lib/officer-results.ts`](../../../lib/README.md),
`civilCaseNaturalId`, `courtTokenFromName` and `normalizeDocketNumber` from
[`../../../lib/civil-case-id.ts`](../../../lib/README.md), and
`stateAuthorityRecords` from
[`../../../lib/state-authority-findings.ts`](../../../lib/README.md).

## Invariants

- `acquire.ts:acquire` - throws
  `net/clearinghouse/api: CLEARING_HOUSE_API_TOKEN is required to search the Clearinghouse.`
  when the token is missing or blank, before any disk or network activity.
- `acquire.ts:acquire` (inner `fetchJson`) - throws
  `Refusing an authenticated request outside the API origin.` when a URL is
  not on the origin of `https://clearinghouse.net/api/v2p1`. A search `next`
  link that leaves that origin or repeats a page already read fails that
  agency's search before it is asked for,
  `clearinghouse: <url> gives an unusable next page: <next>`, and the acquire
  fails at its end (the design's reading of rulings G and K).
- `acquire.ts:acquire` (inner `fetchJson`) - only a 429 or a status of 500 or
  more is retried, up to `MAX_RETRIES` (5) times, waiting the `retry-after`
  seconds or an exponential backoff capped at `MAX_BACKOFF_MS` (60,000 ms). Any
  other non-2xx response that is not `isNoResults` throws.
- `acquire.ts:acquire` (inner `casesForAgency`) - every search sends
  `case_type=5039` (`POLICING_CASE_TYPE`) and follows `next` until it is empty.
- `acquire.ts:acquire` (inner `docketsForCase`) - the dockets are asked for
  by the case ID with its spaces trimmed. Every `next` page of the dockets
  list is read, as for the search (owner, 2026-12-22); a next link that
  repeats a page or leaves the API fails that agency's search with
  `clearinghouse: <url> gives an unusable next page: <next>`. `docket_entries` is removed
  from every docket row before it is written. The dockets are cached by case
  ID for the run, so a case found under several agencies is fetched once.
- `acquire.ts:acquire` - agencies come from
  `data.agencies({ selectedOn, cursor, limit: 50 })`, where `selectedOn` is
  today's date as `YYYY-MM-DD`, worked out once for the acquire. The data
  context reads `public.selected_agency` once for each date, and again after a
  failed read; a row it cannot read throws `Cannot read <what>: <problems>`,
  where `<what>` is `agency <ID>`, `agency <ID> in <state>` or
  `a selected agency on <date>`. An agency with an empty name throws
  `net/clearinghouse/api: agency <agency ID> has a blank name.`, and an agency
  whose state has no entry in `CLEARINGHOUSE_STATE_ID` throws
  `net/clearinghouse/api: agency <agency ID> has a state the Clearinghouse has no ID for: "<state>".`
  Agencies are searched in order, so no request is made for an agency after
  the one that throws.
- `acquire.ts:acquire` - every answer is checked with zod against
  `case-shape.ts`: a search page is an object with a list of `results` and a
  `next` that is text, null or missing; each case's `id` is text, a number, null or
  missing, and each field the transform reads (`name`, `court`,
  `filing_date`, `filing_year`, `terminating_date`, `summary`,
  `summary_short`, `prevailing_party`, `clearinghouse_link`, and
  `case_defendants` with each defendant's `name`, `institution`,
  `institution_city` and `institution_county`) is of its type, null or
  missing. A dockets answer is a list, or an object with a list of
  `results` and an optional `next` link, of dockets whose `court`, `is_main_docket`,
  `docket_number_manual` and `recap_docket_number` are of their type, null or
  missing. An answer that does not fit, including one that is not an object,
  fails that agency's search with
  `clearinghouse: the search answer for <url> does not have the expected shape (<problems>).`
  or
  `clearinghouse: the dockets answer for <url> does not have the expected shape (<problems>).`
  (owner, 2026-12-22: response shapes are validated with zod; a changed shape
  never fails silently).
- `acquire.ts:acquire` - only a failed call (`ClearinghouseCallError`) is
  caught: an answer that does not fit its shape, a search page with a case
  that has no ID (ruling G, owner, 2026-12-22), a next link that repeats or
  leaves the API (the design's reading of rulings G and K), no answer or a body that could not be received,
  `clearinghouse: no answer for <url>: <error>`, or an error status after the
  retries a 429 or 5xx gets, `clearinghouse: <status> for <url>: <body excerpt>`
  (`sources/lib/body-excerpt.ts:bodyExcerpt`). A 400 that means no results is
  an empty page. Any other error stops the acquire at once:
  `Refusing an authenticated request outside the API origin.` or a failed
  write of the call log.
- `acquire.ts:acquire` - a search page with a case that has no ID fails that
  agency's search like a failed call:
  `clearinghouse: <url> has a case with no ID: <case as JSON>.` (owner,
  2026-12-22).
- `acquire.ts:acquire` - a search with a failed call is logged as
  `clearinghouse: <name> (<agency ID>) — search failed (<error>).`, counted as
  failed, and writes no file for that agency; the loop continues. After the
  last agency, when any search failed, `acquire` throws
  `net/clearinghouse/api: <n> agency search(es) failed, so those agencies have no cases file. Running the acquire again searches every agency:`
  followed by one `<name> (<agency ID>): <error>` line for each.
- `acquire.ts:acquire` - the file name is
  `encodeURIComponent(agencyId)` followed by `.cases.json`, where `agencyId`
  is the agency's source ID. The agency's name and state are not part of the
  name, so two agencies with one name each have their own file.
- `transform.ts:transform` - throws
  `net/clearinghouse/api: transform requires a data context (DATABASE_URL) to resolve officers.`
  when `data` is undefined.
- `transform.ts:transform` - a case is kept whatever year it was filed; there
  is no minimum filing year.
- `transform.ts:transform` - a `.cases.json` file with an empty `agency.id`,
  `agency.name` or `agency.state` throws
  `net/clearinghouse/api: <file> has no agency ID, name or state.`; a file
  whose `cases` is not a list throws
  `net/clearinghouse/api: <file> has no list of cases.`; a case with no `id`
  throws `net/clearinghouse/api: <file> case <position> has no ID.` Each case
  is read through `case-shape.ts`, the shape the acquire checks, so a case
  that does not fit it, written out or not, throws
  `net/clearinghouse/api: <file> case <position>, ID <id as JSON>, does not have the expected shape (<problems>), with <field> <value as JSON>, … (invariant broken).`
  It names the case ID and each wrong value, as drift 10 (2026-12-21) asks
  for a filing date of the wrong kind. Every case read is checked, written
  out or not, for every field but `filing_date` and `filing_year`: for a
  field of the wrong type, the 2026-12-22 zod rule (owner) replaces drift
  11's saved-only scope. `filing_date` and `filing_year` are checked only for a case that is saved, one written into the transform output as a civil case (ruling E; owner, 2026-12-22); the error is the same. A wrong-type filing date or year is never read as no filing date: a case with a title and a linked officer reaches the check and throws. On a case that is not saved, a `filing_date` of the wrong type gives officer matching the filing year when it is a number, or no date; a `filing_year` of the wrong type is dropped, and a valid `filing_date` is still used. Each is logged (see Side effects).
  A case it writes whose `terminating_date` is text that is not blank and not
  a real day throws
  `net/clearinghouse/api: <file> case <ID> has a termination date that is not a real day: <value as JSON>.`
  (owner's ruling, 2026-12-20); a real day is saved as its first 10
  characters.
- `transform.ts:transform` - the filed date is the first 10 characters of
  `filing_date` when it starts with `YYYY-MM-DD` and is a real calendar day.
  A missing filing date, a year alone, or a date that is not a real calendar
  day gives the case no filed date; no date is made from `filing_year`
  (owner's ruling, 2026-12-20, `shared-officer-matching` decision 26: a
  year alone leaves the case out). Such a case that names an officer is left out at step 3 and logged,
  with one of six reasons: `no filing date`, `only a filing year (<year>)`
  (blank date, a year given), `a filing date that is not a real day ("<raw>")`
  (a `YYYY-MM-DD` start that is not a real day),
  `a filing date that is not a date ("<raw>")`,
  `a filing date that is a year alone ("<raw>")`, or
  `a filing date with no day ("<raw>")`. The filed day, the reason and the
  matcher's date all come from one reading of `filing_date`
  (`transform.ts:filingDate`, not exported).
- `transform.ts:transform` - every case of every file is counted as read and
  ends in one outcome. The tests are made in this order, and the first that
  applies decides:
  1. No defendant names the agency (`namesAgency`, not exported): counted
     under `no defendant names the agency`.
  2. No defendant is linked to an officer: counted under `no officer linked`.
     The log names the case, its `clearinghouse_link` when it has one, and how
     many defendants have each reason.
  3. The title is empty or the case has no filed date: no case is emitted,
     the case is counted as reported, and one finding with the code
     `civil-case-not-buildable` goes on the licensing authority of the
     agency's state. Its `source_record_id` is the Clearinghouse case ID, its
     `value` holds the case's `name`, `filing_date` and `filing_year`, and its
     `evidence` is the case's `clearinghouse_link`, or the file name and case
     ID when the case has no link. Its message ends
     `the case is not listed because the Clearinghouse gives it <what>.`, where
     `<what>` is `no title`, one of the filing-date reasons above, or both
     joined by `and`. The log line is
     `net/clearinghouse/api: case <ID> (<clearinghouse_link>) left out: names an officer (<agencyPersonnelId>, ...) but has <what>; reported on the licensing authority of <STATE>.` A case left out of several
     files of one state has one finding; it throws
     `net/clearinghouse/api: case <case ID> in <file> differs from the same case in another file of the same state.`
     when the `value` differs.
  4. Otherwise the case is emitted and counted as emitted.
- `transform.ts:transform` - throws
  `net/clearinghouse/api: agency <name> (<agency ID>) has no distinctive word in its name, so no case can be matched to it.`
  for a file whose agency name has no distinctive token, whether or not the
  file has cases (owner, 2026-11-19).
- `transform.ts:transform` - the `LicensingAuthorities` artifact holds one
  record for the state of every file read, on every run, with an empty
  `defects` list when no case of that state was reported.
- `transform.ts:transform` - `accounting` is
  `{ input: "cases", read, emitted, reported, notSelected }`, where
  `notSelected` holds the two reasons above. A case found in two agencies'
  files is read, and counted, twice.
- `transform.ts:namesAgency` (not exported) - true when any distinctive token
  of the agency name is a substring of the normalized institution and name of
  a defendant. A distinctive token is a token of the normalized agency name
  with 3 or more characters that is not in `AGENCY_STOPWORDS`. A dotted
  acronym is normalized to one token, in the agency name and in a defendant:
  `L.C.R.A.` is `lcra`.
- `transform.ts:transform` - every defendant with a name goes to
  `data.resolvePersonnel` with the case's `filing_date`, or its `filing_year`
  when that date is absent or cannot be read, as a `filed` date, so an officer
  whose agency_personnel row ended more than the state's filing period before it is not linked.
  The filing period is the number of years in the `state_filing_period` row
  for the agency's state. The transform throws, naming the agency, for a case
  that has a filing date or year and no saved match when any officer of the agency has an agency_personnel
  row with a known end, whatever its start, and the agency's state has no such
  row.
- `transform.ts:caseIdentity` (not exported) - the case `id` is
  `civilCaseNaturalId(courtToken, docketNumber)` when the docket number is not
  empty, otherwise `<courtToken>:<slugify(title)>`:
  - The docket used is the first with `is_main_docket`, else the first with a
    `docket_number_manual`, else the first docket.
  - The docket number is that docket's `docket_number_manual`, else its
    `recap_docket_number`, passed through `normalizeDocketNumber`.
  - The court token is `courtTokenFromName` of that docket's `court`, else of
    the case's `court`.
- `transform.ts:transform` - record keys are the case ID for `CivilCases`,
  `<caseId>|clearinghouse` for `CivilCaseLinks` and
  `<caseId>|<agencyPersonnelId>` for `CivilCasePersonnel`. A case ID seen again
  in another agency's file with a different `CivilCases` spec throws
  `net/clearinghouse/api: case <caseId> in <file> differs from the same case in <earlier file>.`
- `transform.ts:transform` - a `CivilCaseLinks` record is written only when
  the case's `clearinghouse_link` is not empty.

## Side Effects

- `acquire.ts:acquire` - network: HTTP GET with the header
  `Authorization: Token <CLEARING_HOUSE_API_TOKEN>` to
  `https://clearinghouse.net/api/v2p1/cases/` (search and its `next` pages) and
  `https://clearinghouse.net/api/v2p1/cases/<id>/dockets/`. The token is read
  from the `env` passed in, not from `process.env`.
- `acquire.ts:acquire` - disk: creates `sourceDir`, appends one JSON line per
  response (a request with no answer writes none) to `<sourceDir>/.api-calls.jsonl` (time, URL, status, and the
  body of a non-2xx response; never the token), and writes or overwrites
  `<sourceDir>/<encoded agency ID>.cases.json` for every agency whose search
  succeeded, including one with zero cases.
- `acquire.ts:acquire` - database, through the data context:
  `data.agencies(...)`, paged until there is no `nextCursor`; `selected_agency`
  is read once for the date.
- `acquire.ts:acquire` - waits with `setTimeout` before each retry, reads the
  clock for each `.api-calls.jsonl` line, and logs progress through
  `logger.info`.
- `transform.ts:transform` - disk reads only; it writes no file. It reads each
  entry of `paths` that ends with `.cases.json`. Only when no entry ends with
  `.cases.json` does it call `readdir` on each input path
  (`collectEnvelopePaths`, not exported) and read the `.cases.json` files
  found; an input path that cannot be listed fails the transform with the
  `readdir` error.
- `transform.ts:transform` - database, through the data context:
  one call of `data.resolvePersonnel(...)` with the defendants of every case
  that passes the `namesAgency` test.
- `transform.ts:transform` - logs through `logger.info` one summary line, one for each case
  left out at step 2 or 3, and one for each case whose filing date cannot be
  read:
  `the filing date "<value>" of case <ID> is not a date, so its filing year <year> is used for officer matching only.`,
  or, when the case has no filing year,
  `the filing date "<value>" of case <ID> is not a date, and the case has no filing year, so officer matching uses no date.`
  It also logs one line for each `filing_date` or `filing_year` of the wrong type on a case that reaches officer matching:
  `net/clearinghouse/api: case <ID> has a <field> of the wrong type (<value as JSON>), so officer matching does not use it.`
- `intake.source.ts`, `state-ids.ts` and `acquire.ts:isNoResults` have no side
  effects.

## Verification

- Run:
  `npx vitest run test/sources/net/clearinghouse/api test/sources/api-pagination.test.ts`
