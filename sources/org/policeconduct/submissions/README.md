# org/policeconduct/submissions

Intake source for user submissions captured by the website's `/report/new` (and
sibling) forms. Design: [ADR 0030](../../../../docs/adr/0030-user-submissions-as-an-intake-source.md),
report model: [ADR 0029](../../../../docs/adr/0029-align-the-public-report-model-to-the-report-new-form.md).

**Bucket** (synced to the local folder named by `SUBMISSIONS_BUCKET_DIR`; there
is no default, and both phases fail when it is not set):

- `submissions/<date>/<formName>/<id>.json` — one submission.
- `submissions/verify/<verificationId>.json` — email verification;
  **verified = `verifiedAt` set**.
- `submissions/status/<id>.json` — human review workflow.

**acquire** syncs the bucket folder with S3: it uploads the local folder, then
downloads the bucket. It runs no AI analysis.

**transform** reads `<SUBMISSIONS_BUCKET_DIR>/submissions`: every `reportNew`
submission, every `verify` record and every `status` record. The verdict it
applies is the `status` recorded in `submissions/status/`. It emits a `Review`
only for a verified, approved submission with at least one officer that
resolves and a usable location. A person who does not resolve is left off
and reported as a finding on the `Review`, except where officer matching
meets ambiguous data: then the transform stops for a person to resolve it
(owner, 2026-12-22). The stops are listed below, in the order they are
checked. A submission that is verified and
not emitted is written to `review-report.json` in state with a reason code,
unless it is rejected. Every submission, verify record and status record is
counted in the row accounting. Submitter PII never persists, and no finding,
error message or reason code holds submitter text, with three exceptions: the
errors for an incident date that is not a real day (owner, 2026-12-21) or that
has a time but no time zone (owner, 2026-12-22) keep the date as typed, and
the error for a department that is not found keeps the department as typed
(owner, 2026-12-22). The log can hold an
officer's name from a report, which is public.

## Overview

The source is active: `intake.source.ts:source` declares
`produces: ["Reviews", "ReviewPersonnel"]` and `standalone: true`, and both
phases are implemented.

## Interface

- `intake.source.ts:source` - the `IntakeSource` object:
  `{ produces: ["Reviews", "ReviewPersonnel"], standalone: true, acquire, transform }`.
- `acquire.ts:acquire` - `SourceAcquire`,
  `async ({ env, logger }) => Promise<void>`. Runs `aws s3 sync` from the local
  bucket folder to the S3 bucket, then from the S3 bucket to the local folder.
- `transform.ts:transform` - `SourceTransform`,
  `async ({ env, state, data, logger }) => Promise<SourceManifest>`. Returns
  `{ artifacts: [{ kind: "Reviews", records }, { kind: "ReviewPersonnel", records }], accounting }`
  and writes `review-report.json` to `state`. Each `Reviews` record is
  `{ metadata: { defects }, spec }`; `defects` is always present and is empty
  when the source has nothing to report on the record. The `Reviews` spec
  holds:
  - `id`, the `submissionId`.
  - `slug`, from the local `slugify` (not exported) of `<title>-<submissionId>`.
  - `title` and `description`, copied unchanged.
  - `incident_date`, `desired_outcome`, `charges` and `submitter_relationship`,
    each null when the submission field is blank; `incident_date` is stored
    trimmed, and a date with no time gets midnight, `YYYY-MM-DDT00:00:00Z`
    (owner, 2026-12-21).
  - `address`, `city`, `state` and `zip_code`, from the location that was
    used.
- `submissions.ts:readSubmissions` -
  `async (submissionsDir: string) => Promise<Submissions>`. Reads every
  `<submissionsDir>/<date>/reportNew/*.json`, `verify/*.json` and
  `status/*.json`, and lists the file names of the other form folders.
- `submissions.ts:Submissions` - type
  `{ reports, verifyRecords, statusRecords, otherFormSubmissionIds }`.
  `reports` holds every `reportNew` submission sorted by `receivedAt`,
  verified or not. `otherFormSubmissionIds` holds the file name, without
  `.json`, of every file in a form folder other than `reportNew`.
- `submissions.ts:ReportSubmission` - type
  `{ file, submissionId, receivedAt, title, description, location, officers, outcome, charges, incidentDate, relationship }`.
  `file` is the path relative to the submissions folder. It has no field for
  the reporter's name, email, phone, IP address, or user agent.
- `submissions.ts:OfficerRef` - type
  `{ name: string; badge: string; department: string }`, one officer named in a
  report.
- `submissions.ts:VerifyRecord` - type
  `{ file, verificationId, submissionId, formName, verified }`. `verified` is
  true when the file's `verifiedAt` is not null.
- `submissions.ts:StatusRecord` - type `{ file, status }` with either
  `submissionId` or `verificationId`.
- `submissions.ts:REPORT_FORM` - the string `reportNew`.

The other symbols named below (`s3Sync`, `readJson`, `parse`, `jsonFileNames`,
`EnvelopeSchema`, `ReportDataSchema`, `VerifySchema`, `StatusSchema`,
`deflattenOfficers`, `readReportSubmission`, `matchRecords`, `notSelected`,
`resolveOfficers`, `finding`, `locationHints`, `isGeocodable`,
`writeReviewReport`, `APPROVED` and `REJECTED`) are not exported.

## Invariants

- `acquire.ts:acquire` throws when `env.SUBMISSIONS_BUCKET_DIR` or
  `env.SUBMISSIONS_S3_BUCKET` is undefined or blank.
- `acquire.ts:acquire` pushes local changes to S3 before it pulls. A failed push
  is logged as `WARNING — write-back skipped` and does not throw; a failed pull
  rejects.
- `acquire.ts:s3Sync` never passes `--delete`; it adds `--profile` only when
  `env.AWS_PROFILE` is non-blank.
- `submissions.ts:readJson` lets a read error propagate and throws
  `org/policeconduct/submissions: <filePath> is not valid JSON.` for a file
  that does not parse. The message leaves out the parser's own text, which
  quotes the file content.
- `submissions.ts:parse` throws
  `org/policeconduct/submissions: <filePath> is not a valid <reportNew submission | verify record | status record>: <field>: <problem>; <field>: <problem>; ...`
  for a file that does not fit its schema, one `<field>: <problem>` for each
  problem, or just `<problem>` when the problem is not tied to one field.
- `submissions.ts:jsonFileNames` reads a missing `verify` or `status` folder as
  no records. Every other error from listing a folder propagates, and so does
  a missing folder anywhere else. A bucket with no `verify` folder is
  legitimate: the bucket holds `reportNew` submissions that have no verify
  record, and each is counted as `not verified`.
- `submissions.ts:EnvelopeSchema` requires each submission file to have a string
  `submissionId`, a string `receivedAt`, and a `payload` with a string
  `formName`. `submissions.ts:readSubmissions` parses every `reportNew` file,
  verified or not, so a malformed unverified file also throws.
- `submissions.ts:readReportSubmission` throws
  `org/policeconduct/submissions: <filePath> is in a reportNew folder but its payload.formName is not reportNew.`
  when `payload.formName` is not the folder name.
- `submissions.ts:readSubmissions` throws
  `org/policeconduct/submissions: <file> and <file> hold one submissionId.` when two `reportNew` files have
  the same `submissionId`.
- `submissions.ts:readSubmissions` takes only files whose name ends in `.json`
  and, under the submissions folder, only directories. A date folder with no
  `reportNew` folder gives no reports.
- `submissions.ts:deflattenOfficers` rebuilds the `officers` array from flat
  `officers[N][field]` keys, ordered by `N`, when `payload.data` has no
  `officers` array. A submission with both an `officers` field, of any type, and
  `officers[N]` keys throws
  `org/policeconduct/submissions: submission <ID> has both an officers list and officers[N] keys, so its officers cannot be read.` A submission whose `officers[N]` indexes have a gap (or do not start at 0) throws `org/policeconduct/submissions: submission <ID> has officers[N] keys with a gap: officers[<N>] is missing.`; indexes are never renumbered. A key that starts with `officers[` but is not `officers[N][field]`, with `N` a number with no leading zero and `field` one of `name`, `badge` and `department` (the fields the officer schema reads), such as `officers[0][first_name]` or `officers[0]`, throws `org/policeconduct/submissions: submission <ID> has an officers[<N>] key that is not officers[N][name], officers[N][badge] or officers[N][department], so its officers cannot be read.`; when the index cannot be read, such as `officers[a][name]` or `officers[00][name]`, it says `an officers key`. Flat `officers[N][traits]` keys, in any shape, are accepted and ignored (ADR 0030 decision 5). The key itself is never in the message (owner, 2026-12-22: stop on invalid input; only the incident-date error holds submitter text).
- `submissions.ts:ReportDataSchema` requires `payload.data` to be an object,
  defaults each absent field to `""` (`officers` to `[]`), and throws on a
  field value of the wrong type.
- `submissions.ts:VerifySchema` is strict. It requires `verificationId`,
  `submissionId` and `formName` as non-empty strings and `verifiedAt` as a
  non-empty string or null. It allows `usedAt`, `createdAt`, `expiresAt`,
  `sentAt`, `email`, `secretHash`, `providerMessageId` and `resendCount`, and
  rejects any other key. `submissions.ts:readSubmissions` carries none of the
  allowed-only fields into `submissions.ts:VerifyRecord`.
- `submissions.ts:StatusSchema` is strict. It requires a non-empty `status`
  and exactly one of `submissionId` and `verificationId`. It allows
  `statusChangedAt` and `decision` (`{ at, by, reason }`), and rejects any
  other key.
- `transform.ts:matchRecords` gives each `reportNew` submission its verify
  record and its status record. A status record is matched by its
  `submissionId`, or by its `verificationId` through the verify records. It
  throws, naming the files, when:
  - two verify records hold one `verificationId`, or are for one submission;
  - a verify record for a submission in a `reportNew` folder has another
    `formName`;
  - a verify record with `formName` `reportNew` is for a submission that is in
    no `reportNew` folder;
  - a status record names a verification that has no verify record;
  - two status records are for one submission;
  - a status record matches no `reportNew` submission and no file name in
    another form folder (`status record <file> matches no submission.`).
- `transform.ts:matchRecords` counts a verify record whose `formName` is not
  `reportNew`, and a status record whose submission is in another form folder,
  as not selected under `other form`.
- `submissions.ts:readReportSubmission` copies only the fields of
  `submissions.ts:ReportSubmission`; other keys in the file are not carried into
  the record.
- `transform.ts:transform` throws when `env.SUBMISSIONS_BUCKET_DIR` is undefined
  or blank, and when `data`, `data.resolveAgency` or `data.textKey` is
  undefined.
- `transform.ts:transform` gives each `reportNew` submission one outcome. It
  works in two phases. First, for every submission, it checks the verdict
  and, for an approved one, the incident date and each officer entry's
  department and text, before any officer is matched. Then all approved
  submissions' entries are matched in one call, and each submission's
  results are checked. In this order:
  - no verify record, or one that is not verified: not selected, `not verified`;
  - a status in `transform.ts:REJECTED` (`rejected`): not selected, `rejected`;
  - no status record: held, `no verdict`;
  - a status not in `transform.ts:APPROVED` (`approved` or `published`): held,
    with the status string as the reason;
  - an approved submission whose incident date is given but is not a real day
    (`src/shared/names/agency-personnel-on-date.ts:isRealDay`; owner's ruling (c), 2026-12-21):
    the transform throws
    `org/policeconduct/submissions: submission <ID> has an incident date that is not a real day: <incidentDate as JSON>.`;
  - an approved submission whose incident date has a time but no time zone
    (owner, 2026-12-22; a time zone is `Z` or an offset of hours and minutes,
    `src/shared/names/agency-personnel-on-date.ts:TIME_ZONE`, so a short
    offset such as `+05` is not a real day): the transform throws
    `org/policeconduct/submissions: submission <ID> has an incident date with a time but no time zone: <incidentDate as JSON>.`;
  - an approved submission with an officer entry whose department is not
    found (owner, 2026-12-22): the transform throws
    `org/policeconduct/submissions: submission <ID> gives a department that is not found: <department as JSON>.`;
  - two officer entries of one approved submission at one agency whose
    names the matcher reads as one text (the same `textKey`, from
    `data.textKey`): officer matching on a submission always stops on
    ambiguous data for a person to resolve (owner, 2026-12-22). This
    `textKey` compare replaced the exact-text compare of ruling 53 (owner,
    2026-12-22). The transform
    throws
    `org/policeconduct/submissions: submission <ID> lists the same officer twice at agency <agency ID>: officers[<first>] and officers[<second>].`
    The message never holds the name;
  - then, after the one matching call, for each approved submission: an
    officer entry AI is unsure of (`name-unknown`), or AI not reached: the
    transform throws, naming the submission and the entry's position, as
    `transform.ts:resolveOfficers` below says (owner, 2026-12-22). A person
    clears `name-unknown` by editing the entry so its text is a name AI can
    read, and `ai-not-reached` by running the transform again once AI can be
    reached; either is also cleared by rejecting the submission, which is
    left out before its officers are matched;
  - two officer entries that link one agency_personnel row, or one entry
    whose names link it twice (owner, 2026-12-22): the transform throws, as
    `transform.ts:resolveOfficers` below says;
  - after all of a submission's entries are checked, two entries that link
    two rows of one person (owner, 2026-12-22): the transform throws;
  - no officer resolves: held, `approved but no officer resolved`;
  - no usable location: held, `approved but location not geocodable`;
  - otherwise the `Review` and its `ReviewPersonnel` records are emitted.
- A held submission is written to `review-report.json` with its reason and is
  counted as not selected under `held: <reason>`. A rejected or unverified
  submission is not in that file.
- `transform.ts:transform` states row accounting for three inputs:
  `reportNew submissions`, `verify records` and `status records`. The verify
  record and the status record of a `reportNew` submission are counted with
  the outcome of that submission, so `emitted` for those two inputs is the
  number of records whose submission was emitted. `reported` is always 0: the
  source leaves no row out with a finding.
- `transform.ts:resolveOfficers` links each person an officer entry names and
  gives one `warning` finding for each entry and reason why a person in it is
  not linked: `officer-name-or-agency-blank`,
  `officer-not-on-agency-roster` or `officer-name-not-a-person`. The message
  says whether the entry is not linked or only partly linked. An entry AI is
  unsure of throws
  `org/policeconduct/submissions: submission <ID> officers[<index>]: AI could not tell who the entry names, so a person must resolve it.`,
  and AI not reached throws
  `org/policeconduct/submissions: submission <ID> officers[<index>]: AI was not reached for the entry, so it cannot be matched in this run.`
  Two entries that link one agency_personnel row throw
  `org/policeconduct/submissions: submission <ID> links one officer from two entries: officers[<first>] and officers[<second>]. A person must resolve it.`,
  and one entry whose names link one agency_personnel row twice throws
  `org/policeconduct/submissions: submission <ID> officers[<index>] links one officer from two names. A person must resolve it.`
  Two entries that link two agency_personnel rows of one person (the same
  person, told by the opaque value of `data.personOfPersonnel`), at one department or
  two, throw
  `org/policeconduct/submissions: submission <ID> links one person from two entries: officers[<first>] and officers[<second>]. A person must resolve it.`
  None of these messages holds the text (the design's choice; the owner ruled that matching stops, 2026-12-22, and gave the position rule only for the repeated-`textKey` and AI-unknown stops). Two officers that fit
  one name keep the matcher's order, and a person with several
  agency_personnel rows keeps the latest row (owner, 2026-12-22). The findings go on the emitted `Review`, with the
  field `officers[<index>]` (counted from 0), the value null, and evidence
  `{ file, officer }`: `file` is `submissions/<file>`, and `officer` is the
  officer's position counted from 1. A
  finding does not hold the name or agency the submitter typed; the log can hold
  the name.
- The log names each approved submission held because no officer is linked, with
  the reasons, and each held for its location, with the `agencyPersonnelId` of
  each officer it names.
- `transform.ts:transform` uses `transform.ts:locationHints` when
  `transform.ts:isGeocodable` accepts them (city, state, and zip code all
  present), otherwise the location of the first resolved officer whose agency
  has a `location`, with the `warning` finding
  `location-replaced-by-agency-address` on the field `address`. With neither,
  the submission is held. The reason and the finding do not hold the
  submitter's location text.
- `transform.ts:transform` uses the `submissionId` as the `Reviews` record key
  and `spec.id`, and keys each `ReviewPersonnel` record
  `<submissionId>|<agencyPersonnelId>`.
- `transform.ts:writeReviewReport` writes a temporary file with mode `0o600` and
  renames it to `review-report.json`; on failure it removes the temporary file
  and rethrows.

## Side Effects

- `acquire.ts:acquire` - reads `env.SUBMISSIONS_BUCKET_DIR`,
  `env.SUBMISSIONS_S3_BUCKET`, and `env.AWS_PROFILE` from the `env` it is given.
- `acquire.ts:s3Sync` - runs the external `aws` command through `execFile`:
  `aws s3 sync <from> <to> --exclude *.DS_Store`. Called twice by
  `acquire.ts:acquire`: an upload to the S3 bucket, then a download into the
  local bucket folder.
- `acquire.ts:acquire` - syncs the root of the bucket folder, which holds the
  `submissions` folder.
- `transform.ts:transform` - reads `env.SUBMISSIONS_BUCKET_DIR` from the `env`
  it is given and reads only from `<SUBMISSIONS_BUCKET_DIR>/submissions`.
- `submissions.ts:readSubmissions` - files: reads the `reportNew`, `verify`
  and `status` JSON files under the submissions folder, and lists the other
  form folders without opening their files.
- `transform.ts:transform` - calls `data.resolveAgency` for each officer entry
  of the approved submissions that gives both a name and an agency, and
  `data.resolvePersonnel` once for all of them, with the incident date as an
  `event` date, or none when the incident date is blank. `data.resolvePersonnel`
  writes the source's call cache: each AI answer about a name and each saved
  officer match (`shared-officer-matching` decisions 9 and 25).
- `transform.ts:writeReviewReport` - files: writes `<state>/review-report.json`.
  Its one top-level key is `heldOrRejected`, a list of entries that hold
  `submissionId`, `title`, and `reason`. Only held submissions are in the
  list; a rejected submission is never in it. `title` is the submitter's own
  title; `reason` is a reason code or the status string.
- `acquire.ts:acquire`, `transform.ts:transform` - logging through
  `logger?.info`. `transform.ts:transform` logs the number published and the
  number held.

## Verification

- Run: `npx vitest run test/sources/org/policeconduct/submissions`
