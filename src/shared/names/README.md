# Names

## Overview

Finds the officer a text names, among officers of one agency. The rule is in
ADR 0041. `src/cli/transform/personnel-resolver.ts` uses it for every source
that gives an officer's name as text.

## Interface

- `officer-match.ts:createOfficerMatcher(shortNames)` returns `readText(text,
officers)`, which gives a result or the candidates to ask AI about, and
  `matchName(name, candidates)` for a name AI returned.
- `officer-match.ts:hasWords(words, run)` tells whether `run` is in `words`, in
  order.
- `name-variants.ts:nameVariants(name, shortNames)` returns the forms of a
  name's first, middle and last part. It matches nothing.
- `short-names.ts` reads `short-names.yaml`, the list of short forms of first
  names. Its license is in `short-names.LICENSE`.
- `job-on-date.ts:readRecordDate(value)` reads a date, a year and month, or a
  year, the last two as their last day. `startedBy` and `jobOnDate` pick the jobs
  that had started by then and the one to link.
- `person-name-reader.ts:createPersonNameReader(deps)` returns a function that
  asks AI who each text names.

## Invariants

- `officer-match.ts` links nobody when two officers fit one name.
- `person-name-reader.ts` saves only the answers `name` and `not-name`. A text
  whose answer is `unknown`, or that AI was not reached for, is asked again in
  the next run. A name that has a word the text does not have is `unknown`.

## Side Effects

- `person-name-reader.ts` calls the inference client it is given, and reads and
  writes the cache of call results it is given. `short-names.ts` reads
  `short-names.yaml`. The other files have none.

## Verification

- Run: `npx vitest run test/shared/names`
