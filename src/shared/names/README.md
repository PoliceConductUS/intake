# Names

## Overview

Reads the persons a text names and finds the officers of one agency each name
fits. The rule is in ADR 0041. `src/cli/transform/personnel-resolver.ts` uses
it for every source that gives an officer's name as text: it looks up a saved
match for each name before it ranks officers, and saves the match it makes
(design decision 25 of `shared-officer-matching`).

## Interface

- `officer-match.ts:createOfficerMatcher(shortNames)` returns
  `readText(text, officers)`, which gives a reason (`not-a-person` or
  `no-officer`), or the candidates with the plain name the text is, or the
  candidates alone when AI must read the names; `readName(name)` for a name AI
  returned; and `fitting(name, candidates)`, the candidates the name fits with
  how closely (`Fit`), the closest first. Reading and ranking are two calls,
  so that the caller looks up saved matches between them.
- `officer-match.ts:compareFit(left, right)` orders two fits: the first name as
  written, then as a short name, then as an initial; then the middle name as
  written, as an initial, then none on one side; then the same suffix, none on
  either side, then a suffix on one side only.
- `officer-match.ts:hasWords(words, run)` tells whether `run` is in `words`, in
  order.
- `name-variants.ts:nameVariants(name, shortNames)` returns the forms of a
  name's first, middle and last part. It matches nothing.
- `short-names.ts` reads `short-names.yaml`, the list of short forms of first
  names. Its license is in `short-names.LICENSE`.
- `job-on-date.ts:readRecordDate(value)` reads a date, a year and month, or a
  year: `date` is its last day, compared with a start, and `first` its first
  day, compared with an end.
- `job-on-date.ts:inRange(job, on, filingYears)` tells whether a job is in range
  on a `RecordDay`: started by its last day and, for a `filed` date, ended no
  longer before its first day than the filing period.
- `job-on-date.ts:jobOnDate(jobs, on, filingYears)` picks the job to link among
  those in range, and
  `serviceStart(jobs, on)` the earliest start among the jobs started by then.
- `person-name-reader.ts:createPersonNameReader(deps)` returns a function that
  asks AI who each text names.

## Invariants

- `officer-match.ts` gives every officer a name fits, closest first; officers
  who fit equally keep their order. It links nobody itself.
- `job-on-date.ts:inRange` asks `filingYears` only for a `filed` date and a job
  with an end; the resolver's `filingYears` throws, naming the agency and its
  location path, when the agency's state has no filing period.
- `person-name-reader.ts` saves only the answers `name` and `not-name`. A text
  whose answer is `unknown`, or that AI was not reached for, is asked again in
  the next run. A name that has a word the text does not have is `unknown`.

## Side Effects

- `person-name-reader.ts` calls the inference client it is given, and reads and
  writes the cache of call results it is given. `short-names.ts` reads
  `short-names.yaml`. The other files have none.

## Verification

- Run: `npx vitest run test/shared/names`
