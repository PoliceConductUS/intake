# org/psvproject/arrest-tracker

US officer sex-crime reporting spreadsheet.

The [Police Sexual Violence Project arrest
tracker](https://www.psvproject.org/2026-arrest-tracker) publishes a separate
Google Sheet for each year. Acquisition saves both workbooks and their row
references by year in each year's `spreadsheet.json`. A shared article URL is
fetched once; its record in `articles.json` keeps no workbook references, and
each coverage link's notes name the rows that cite it.

- [Police Sexual Violence (2025)](https://docs.google.com/spreadsheets/d/1tX4F7XP5_5jZEebNQ8ibHR476CsrpLifCWc9nee8uIU/edit?gid=0#gid=0)
- [Police Sexual Violence (2026)](https://docs.google.com/spreadsheets/d/1Z8LXhEe-_DDeOW_qC8cqnmOicFBzDxx8NzsOdUVfQOU/edit?gid=0#gid=0)

`2026-10-15.xlsx` is the unmodified XLSX export retrieved on 2026-10-15 from:
https://docs.google.com/spreadsheets/d/1Z8LXhEe-_DDeOW_qC8cqnmOicFBzDxx8NzsOdUVfQOU/export?format=xlsx

SHA-256: `ff41883bf63770fb10142ca7a66dde25bfaf12084050fe2df8d50e380e06aa04`

In that 2026 snapshot, the `GENERAL` worksheet has headers in row 3, 345 named
entries, and nine additional links under “Investigation Without Outcome.”
Preserve the original cell values and embedded hyperlink targets. The sheet
identifies names, titles, states, attributed categories, arrest/sentence labels,
and article links; it does not contain an agency column. Its labels are source
assertions.

## Acquisition and mapping

Run the source with Intake’s CLI in the configured workspace.

```bash
npm run cli -- data acquire org/psvproject/arrest-tracker
npm run cli -- data transform org/psvproject/arrest-tracker
npm run cli -- data generate org/psvproject/arrest-tracker
npm run cli -- data up
```

Acquisition preserves the workbook, parsed row references, response bodies,
response statuses, retrieval times, and SHA-256 digests under its command
output. The October 15 snapshot of the 2026 workbook contains 354 linked rows
and 350 distinct URLs.

Acquisition then reads each article once with Claude, through the `claude`
program and the Claude subscription it is logged in to (`claude auth login`),
and writes `article-facts.json` in the download. It records everything the
article says about law-enforcement people and agencies, whether or not the
database knows them: when it was published; each person with rank, age, other
names, employers and their dates, and accusations with their latest step,
charges and outcome; each agency and its part in the story; and the exact
passages that say so. Victims, complainants, witnesses and relatives are not
recorded.

A later `data transform` matches the same facts against the agencies and
officers the database has by then. It does not read the articles again; the
shared officer matcher can still ask AI for the names in an officer's text. A later acquisition
keeps the facts of an article while the page still holds every passage quoted
from it, so a changed advertisement or headline does not cause another read.
Changing the instructions or the shape of the record does. The original
spreadsheet is not corrected.

Transformation uses the shared agency and personnel resolvers and asks only for
an agency in the recorded state. It emits CoverageLinks and
CoverageLinkAgencyPersonnel only for resolved existing records. It does not
create officers. Each article and officer is written to the source's
`mapping-report.json` under the intake workspace's source state directory with
its status: `article-unavailable`, `article-not-read`,
`no-supported-officer-identity`, `name-blank`, `agency-state-unknown`,
`agency-unresolved`, `officer-unresolved` or `mapped`. An officer whose name is
only spaces is `name-blank` and is not sent to the matcher (owner,
2026-12-22). An unsupported passage of an accused officer
is not reported there; it stops the transformation with an error. A workbook row
with an empty link cell is reported as a finding on the licensing authority of
the row's state; a total row or a heading row is counted as not selected
instead, and so is a row that holds only a link; and a row with an empty link cell that is neither and
names no state stops the transformation. Every workbook row is
counted as emitted, reported or not selected under a reason.

## Interface

- `intake.source.ts:source` - the `IntakeSource` object:
  `{ description, produces: ["CoverageLinks", "CoverageLinkAgencyPersonnel", "LicensingAuthorities"], acquire, transform }`.
- `acquire.ts:acquire` - `SourceAcquire`, `async ({ sourceDir, previousSourceDirs, clients, logger })`.
  Downloads each workbook in `spreadsheet.ts:spreadsheets`, fetches the linked
  articles, and writes `read-articles.ts:readArticles` of them to
  `acquire.ts:FACTS_FILE` (`article-facts.json`) in `sourceDir`, with the facts
  in `previousSourceDirs` as the earlier ones.
- `acquire.ts:acquireArticles` -
  `async (urls, dir, request?, log?) => Promise<Article[]>`. Fetches the URLs
  six at a time and returns one `Article` per URL in input order.
- `acquire.ts:articleText` -
  `(body: Buffer) => { title: string | null; text: string }`. The page title and
  the page text with `script`, `style`, `noscript`, `nav`, `footer`, and
  `header` removed and whitespace collapsed.
- `acquire.ts:digest` - `(value: string | Buffer) => string`, the SHA-256 hex
  digest.
- `acquire.ts:Article` - type
  `{ url, retrievedAt, status, finalUrl, bodyFile, sha256, textFile, title, error }`,
  one acquired article result.
- `spreadsheet.ts:spreadsheets` - the 2025 and 2026 workbooks as
  `{ year, url, exportUrl }`.
- `spreadsheet.ts:readSpreadsheet` -
  `async (bytes: ArrayBuffer) => Promise<SourceRow[]>`. Reads columns 1 to 6
  of the `GENERAL` worksheet from row 4 on.
- `spreadsheet.ts:SourceRow` - type
  `{ row, name, title, state, category, outcome, linkText, url }`. `url` is
  `null` for a row whose link cell is empty.
- `transform.ts:transform` - `SourceTransform`,
  `async ({ paths, state, data, logger })`. Returns
  `{ artifacts: [{ kind: "CoverageLinks", records }, { kind: "CoverageLinkAgencyPersonnel", records }, { kind: "LicensingAuthorities", records }], accounting }`
  and writes `mapping-report.json` to `state`. The `LicensingAuthorities`
  records are built by `stateAuthorityRecords` from
  [`../../../lib/state-authority-findings.ts`](../../../lib/README.md).
- `read-articles.ts:readArticles` -
  `async (articles, rows, dir, claude, previous?, log?) => Promise<ArticleFacts[]>`.
  Asks `claude`, an `InferenceClient`, about each article that has text and was
  not read before, with the URL, the title, and the names, titles and states of
  the workbook rows that cite it.
- `read-articles.ts:ArticleFacts` - the Zod object, and its type, of one
  `article-facts.json` entry:
  `{ url, sha256, reader, publishedOn, people, agencies }`. `reader` is the
  SHA-256 of the instructions and the answer's schema.
- `read-articles.ts:accusedOfficers` - `(facts) => AccusedOfficer[]`, the
  `{ name, agency, state, passages, conductDate, recordDate, skippedDates }` that
  `transform.ts:transform` matches: each person whose `involvement` is
  `accused`, at each agency where `duringConduct` is `yes` or, when there is
  none, at the most recent one where it is `unknown`. `recordDate` is the latest
  `conductDate` that can be read, comparing a year or month by its last day,
  else `publishedOn`; `conductDate` is that conduct date, or null when none can
  be read; `skippedDates` are those that cannot.
- `transform.ts:transform` - logs
  `org/psvproject/arrest-tracker: <url> gives a publication date that is not a date: <publishedOn as JSON>.`
  for an article whose `publishedOn` is given but cannot be read. For each
  officer name of an article that has no readable conduct date and a
  publication date, it logs once, after the officer's passages are found in
  the text and the officer's agency resolves,
  `org/psvproject/arrest-tracker: <url> gives no date of the conduct by <name> that can be read, so the article's publication date <date> is used for officer matching.`
- `2026-10-15.xlsx` - not read by the code in this folder.

## Invariants

- `spreadsheet.ts:readSpreadsheet` throws `Missing GENERAL worksheet` when the
  worksheet is absent, `Unexpected spreadsheet header in column <n>` when row 3
  is not `Name:`, `Title:`, `State:`, `Form of Violence:`, `Arrest or Sentence`,
  `Link:`, and `Invalid article URL at row <row>: <url>` when a link is not an
  `http` or `https` URL.
- `spreadsheet.ts:readSpreadsheet` passes over a row whose columns 1 to 6 are
  all empty; such a row is not a workbook row. Every other row is returned. A
  row whose link cell is empty is returned with `url: null`. In the
  2026-10-15 workbook those are row 351 (`Year to Date: 345`) and row 353
  (`Investigation Without Outcome:`), and neither names a state.
- `acquire.ts:acquire` throws `Spreadsheet download: <year>: HTTP <status>` when
  a workbook download is not ok, and reads the workbook with
  `spreadsheet.ts:readSpreadsheet` before it writes `source.xlsx` or
  `spreadsheet.json`.
- `acquire.ts:acquire` de-duplicates article URLs across both workbooks before
  `acquire.ts:acquireArticles`, and requests no article for a row whose `url`
  is `null`.
- `acquire.ts:acquireArticles` does not throw on a failed request or a non-ok
  response; it records the failure in the `error` field of the `Article`. It
  writes each batch's files before it starts the next batch.
- `acquire.ts:acquireArticles` names article files by `acquire.ts:digest` of the
  URL; `Article.sha256` is the digest of the response body.
- `transform.ts:transform` throws
  `Article mapping requires agency and personnel resolvers` without
  `data.resolveAgency`, `Missing acquired spreadsheet.json` and
  `Missing acquired articles.json` when `paths` lacks those files, and
  `Missing spreadsheet URL` when a `spreadsheet.json` has no `url`.
- `transform.ts:transform` checks `articles.json` and each `spreadsheet.json`
  with zod against the types the acquire writes. A missing field, or one of
  another type, throws
  `org/psvproject/arrest-tracker: <file> does not have the expected shape (<problems>).`
  (owner, 2026-12-22: a changed shape never fails silently).
- `read-articles.ts:ArticleFacts` rejects unknown keys, a state that is not a
  two-letter upper-case code or `null` (a federal agency), and an entry with no
  passage.
- `read-articles.ts:readArticles` throws
  `org/psvproject/arrest-tracker: article <url> has a text file but no SHA-256 (invariant broken).`
  before it reads the text file of an article with no `sha256`.
- `read-articles.ts:readArticles` drops a passage that is not in the article,
  an entry with no passage left, and a person whose own passages do not hold
  their last name, and logs each dropped entry.
- `read-articles.ts:readArticles` keeps the earlier facts of an article whose
  `reader` is the same and whose page still holds every passage, with the new
  `sha256`. Facts that quote nothing are kept only for the same page. It keeps
  the earlier facts of an article that can no longer be downloaded.
- `read-articles.ts:readArticles` gives no entry to an article that was never
  read: one with no text, or one Claude gave no usable answer for. It logs
  `Not read: <url> (<error or outage>)` for an article Claude gave no usable
  answer for. An answer of a changed shape (error kind `shape`) is not logged
  as "Not read": `readArticles` throws
  `Claude's answer for <url> has a changed shape: <problems>` (the owner's zod
  rule, 2026-12-22). An article with no text is skipped without a log line. The
  transform counts an article with no text as `article could not be
retrieved`, and one Claude gave no usable answer for as `article not read`;
  the next acquisition asks again after an outage.
- `transform.ts:transform` throws
  `org/psvproject/arrest-tracker: article-facts.json repeats an article URL` when
  two entries share a URL.
- `transform.ts:transform` throws `Article digest changed: <url>` unless the
  digest of the saved body, `article.sha256`, and `facts.sha256` are equal, and
  `Unsupported article passage: <url>` unless every passage of each accused
  officer (`read-articles.ts:accusedOfficers`: the person's own passages and
  that job's) is found in `acquire.ts:articleText` of the body.
- `transform.ts:transform` emits a record for an officer only when the agency
  resolves in the recorded state and the officer
  resolves at that agency. Every other case emits nothing.
  A federal agency has no state in `article-facts.json`, so its officers are
  reported as `agency-state-unknown`.
- `transform.ts:transform` writes one `mapping-report.json` entry, without
  `recordDate`, `skippedDates` or `conductDate`, for each
  article that emits nothing as a whole (status `article-unavailable`,
  `article-not-read` or `no-supported-officer-identity`) and one for each
  officer to match: status `mapped` with the officer's `agencyPersonnelId`, or
  `name-blank`, `agency-unresolved`, `agency-state-unknown` or
  `officer-unresolved` with `agencyPersonnelId: null`. `officer-unresolved` also
  has the `reason` from `data.resolvePersonnel`. A name that holds several
  people has one entry for each. For a person with several agencies, a
  `mapped` entry names the linked agency_personnel row's own agency
  (`agency`, `state`), found with `data.agencyOfPersonnel` (ruling P, owner,
  2026-12-22); any other entry lists all the person's agencies (`agencies`)
  (the design's choice).
- `transform.ts:transform` throws
  `org/psvproject/arrest-tracker: article-facts.json entry is not in articles.json: <url>`
  for a `article-facts.json` entry whose URL is not in `articles.json`,
  `org/psvproject/arrest-tracker: articles.json repeats an article URL` when
  two articles share a URL,
  `org/psvproject/arrest-tracker: no workbook row cites the article <url>` for
  an article that no row of the workbooks read cites, and
  `org/psvproject/arrest-tracker: <spreadsheet file> GENERAL row <row> cites an article that is not in articles.json: <url>`
  for a row whose article was not acquired.
- `transform.ts:transform` gives every workbook row one outcome and returns
  the counts as `accounting`, one entry with the input `GENERAL rows`:
  - A row whose `url` is `null` and whose state is not empty: counted as
    reported, with one finding on the licensing authority of the row's state.
    The finding has the code `tracker-entry-without-link`, the row's cells as
    its `value`, the workbook URL, sheet and row number as its `evidence`, and
    `<spreadsheet file>#<row>` as its `source_record_id`, where the file is
    the path of `spreadsheet.json` below the folder of `articles.json`.
  - A row with text only in its first column that ends in a colon and a
    number (`Year End: 388`): counted as not selected, `total row`; one that
    ends in a colon with no number (`Investigation Without Outcome:`): counted
    as not selected, `heading row` (owner, 2026-12-21).
  - Any other row whose `url` is `null` and whose state is empty: throws
    `org/psvproject/arrest-tracker: <spreadsheet file> GENERAL row <row> has an empty link cell and names no state: <name>`.
  - A row that holds a link and nothing else (name, title, state, category
    and outcome all empty; the rows under `Investigation Without Outcome:`):
    counted as not selected, `row with only a link`. It builds no record: an
    article that only such rows cite is not read, and such a row is not
    listed in the `notes` of an article that another row cites (owner,
    2026-11-19).
  - A row whose article emitted a `CoverageLinks` record: counted as emitted.
  - Any other row: counted as not selected under the reason of its article:
    `article could not be retrieved`, `article not read` (no
    `article-facts.json` entry), `article supports no officer identity` (no
    accused person with a job held, or possibly held, at the time of the
    conduct) or `no officer linked`. The log
    names each article with no officer linked and the reasons.
- `transform.ts:transform` returns one `LicensingAuthorities` record for each
  state named by a workbook row, on every run, with an empty `defects` list
  when the state has no finding. A state cell that is not a two-letter code
  throws in `stateAuthorityRecords`.
- `transform.ts:transform` fills the records as follows:
  - A record's key comes from the article URL, never from the workbook row
    number: `CoverageLinks` is keyed by the SHA-256 of the URL, and
    `CoverageLinkAgencyPersonnel` by that key and the agency_personnel ID, so
    a row added above changes no key (owner, 2026-11-19). The finding
    `tracker-entry-without-link` is for a row with no link, so its
    `source_record_id` is the file and row number.
  - `CoverageLinks`: `url`; `normalized_url`, computed locally (trim, strip
    trailing `/`, lower-case); `title`; `source_name`, the URL host name; and
    `notes`, which hold each workbook URL with its `GENERAL` row numbers and
    the article SHA-256.
  - `CoverageLinkAgencyPersonnel`: `coverage_link_id`, `agency_personnel_id`,
    `confidence: "named-in-article"`, and `notes`, which hold the
    passages followed by the same workbook and digest text.
- `transform.ts:transform` throws `Article title unavailable: <url>` when a
  mapped article has no title.
- `transform.ts:transform` keys `CoverageLinks` records by `acquire.ts:digest`
  of the article URL and `CoverageLinkAgencyPersonnel` records by
  `<that digest>|<agencyPersonnelId>`.

## Side Effects

- `acquire.ts:acquire` - network: `fetch` of each `exportUrl` in
  `spreadsheet.ts:spreadsheets`, each with a 30,000 ms timeout.
- `acquire.ts:acquireArticles` - network: one request per article URL, six at a
  time, each with a 20 second timeout.
- `acquire.ts:acquire` - files: creates `sourceDir` and `<sourceDir>/<year>`;
  writes `<sourceDir>/<year>/source.xlsx`,
  `<sourceDir>/<year>/spreadsheet.json`, `<sourceDir>/articles.json`,
  and `<sourceDir>/article-facts.json`; runs the `claude` program through
  `clients.claudeCode`.
- `acquire.ts:acquireArticles` - files: creates `<dir>/articles` and writes
  `<dir>/articles/<digest of URL>.json` for each article. It writes the `.html`
  body only when a response arrived, and the `.txt` text only when that
  response was ok: a failed request leaves only `.json`, and a non-ok response
  leaves `.json` and `.html`.
- `transform.ts:transform` - files: reads the acquired `spreadsheet.json`,
  `articles.json`, `article-facts.json`, and article bodies; creates `state` and
  writes `<state>/mapping-report.json`.
- `transform.ts:transform` - calls `data.resolveAgency` for each officer with a
  state and
  `data.resolvePersonnel` once for all of them, with the latest date of the
  conduct, or the article's date when no conduct date can be read, as an
  `event` date. The log names
  each conduct date that is not a date. `data.resolvePersonnel` writes the
  source's call cache: each AI answer about a name and each saved officer
  match (`shared-officer-matching` decisions 9 and 25).
- `acquire.ts:acquireArticles`, `transform.ts:transform` - logging through the
  supplied logger.

## Verification

- Run: `npx vitest run test/sources/org/psvproject/arrest-tracker`
