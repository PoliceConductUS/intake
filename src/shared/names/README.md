# names

## Overview

Reads the persons a text names and finds the officers of one agency each name
fits. The rule is in ADR 0041. `src/cli/transform/personnel-resolver.ts` uses
it for every source that gives an officer's name as text: it looks up the
saved match of a text before it calls the matcher, and saves the match it makes
(design decision 25 of `shared-officer-matching`).

## Interface

- `officer-match.ts:createOfficerMatcher(shortNames)` returns
  `readText(text, officers)`, which gives a reason (`not-a-person` or
  `no-officer`), or the candidates with the plain name the text is, or the
  candidates alone when AI must read the names; `readName(name)` for a name AI
  returned, or `not-a-person` when that name is a placeholder such as John Doe,
  Jane Roe 2 or Does 1-10 (the same test gives `readText` its `not-a-person`); and
  `fitting(name, candidates)`, the candidates the name fits with how closely
  (`Fit`), the closest first. An officer whose stored first name has no
  letters or digits is never a candidate (owner, 2026-12-21), so it fits no name.
- `officer-match.ts:compareFit(left, right)` orders two fits: the first name as
  written, then as a short name, then as an initial; then the middle name as
  written, then as an initial, then no middle name on one side or both; then the
  same suffix, none on either side, then a suffix on one side only.
- `officer-match.ts:hasWords(words, run)` tells whether `run` is in `words`, in
  order. It returns false for an empty `run`.
- `name-variants.ts:nameVariants(name, shortNames)` returns the forms of a
  name's first, middle and last part and its suffix. It matches nothing.
- `name-variants.ts:nameWords(value)` returns the words of a name or text,
  without capitals, accents or punctuation; an apostrophe joins ("O'Brien" is
  one word).
- `name-variants.ts:spellings(name)` returns a name without punctuation; a name
  of initials only has two spellings ("K C" and "KC").
- `short-names.ts:loadShortNames()` returns the list in `short-names.yaml`, the
  short forms of first names, as `ShortNames`. Its license is in
  `short-names.LICENSE`.
- `short-names.ts:shortNamesFrom(list)` returns `ShortNames` for a list, looked
  up both ways: Robert gives Bob, and Bob gives Robert.
- `text-marks.ts:canNameSeveral(text)` tells whether a text has a mark or the
  word "and" that can join two people or add a nickname.
- `text-marks.ts:textKey(text)` returns the key under which texts ask the same
  question: capitals, accents, spaces and punctuation make no difference, except
  the marks that can separate people or add a nickname.
  `src/cli/transform/personnel-resolver.ts` builds the saved match's key with it.
- `exact-name.ts:readLastFirstName(text)` reads a name a source writes as
  "LAST,FIRST MIDDLE", with a suffix after the given names or after the last
  name, as `LastFirstName`; null for a text with no comma, no last name or no
  first name. Two texts with the same `key` are the same name.
- `exact-name.ts:officerNamed(name, officers)` gives the one officer the name
  is by the exact-name rule of `link-arrests-by-badge` decision 1: the stored
  first and last name are the name's, without capitals, accents and
  punctuation, and without spaces and hyphens in the last name; no short name
  and no initial fits. A suffix at the end of a stored last name is read out
  of it (`officer-match.ts:storedLastName`). With one officer of that first
  and last name the suffix is not compared, and a middle name or initial in
  the name that conflicts with the officer's stored middle name makes it
  nobody. When several officers have that first and last name, the suffix
  decides first, among the officers whom the name's middle name also fits,
  then the middle name. A stored last name that ends in V or I is also
  compared whole. Undefined when that is not exactly one officer.
- `plain-case.ts:readBadges(cells, officers)` reads every badge of a file
  against the officers of one agency (the same decision 1): the names on it
  with their cells and periods, which names are holders, and its `BadgeKind`:
  the plain case, or why it is not. `plain-case.ts:badgeNameKey(name)` is the
  key under which two spellings are one name on a badge.
  `src/cli/transform/arrest-officers.ts` uses both.
- `officer-match.ts:storedLastName(officer)` gives an officer's stored last
  name as words, without a suffix stored at its end, and the officer's suffix.
  The shared name matching and the exact-name rule both read it.
- `officer-match.ts:suffixBesideName(word)` gives the suffix a word is at the
  end of a "LAST,FIRST MIDDLE" name part, or undefined.
- `agency-personnel-on-date.ts:AgencyPersonnel` - type; an agency_personnel row's `id`, `title`, `startDate` and `endDate`.
- `agency-personnel-on-date.ts:RecordDay` - type; a record's date as the matcher compares
  it: its `kind` (`filed` or `event`), its `first` day and its `last` day.
- `agency-personnel-on-date.ts:readRecordDate(value)` reads a date, a year and month, or a
  year: `date` is its last day, compared with a start, and `first` its first
  day, compared with an end. A date can carry a time (`T` or a space, then
  `hh:mm`, optional seconds and fraction, optional `Z` or offset), and nothing
  else may follow it. The calendar day is read as written: the time and any
  offset are ignored, not converted. Both are null for a value that is not a real date, and
  `skipped` is true when that value is not blank.
- `agency-personnel-on-date.ts:isRealDay(value)` is true when the value starts with a
  `YYYY-MM-DD` day that exists and `readRecordDate` reads it, with or without a
  time: `2023-12-04` and `2023-12-04T08:00:00Z`, not `2023`, `2023-12`,
  `2023-02-30` or `2023-13-01`. The CourtListener acquire and transform and
  the Clearinghouse, submissions and YouTube transforms use it.
- `agency-personnel-on-date.ts:startedBy(agencyPersonnelRow, on)` tells whether an agency_personnel row had started by the
  record's last day; an agency_personnel row with no start date, or a record with no date, counts
  as started.
- `agency-personnel-on-date.ts:inRange(agencyPersonnelRow, on, filingYears)` tells whether an agency_personnel row is in range
  on a `RecordDay`: started by its last day and, for a `filed` date, ended no
  longer before its first day than the filing period.
- `agency-personnel-on-date.ts:agencyPersonnelOnDate(agencyPersonnel, on, filingYears)` picks the agency_personnel row to link among
  those in range, and
  `serviceStart(agencyPersonnel, on)` the earliest start among the agency_personnel rows started by then.
- `person-name-reader.ts:createPersonNameReader(deps)` returns a function that
  asks AI who each text names.
- `person-name-reader.ts:PersonNameReader` - type; `(texts)` gives one
  `PersonNames` answer for each text, in order.
- `person-name-reader.ts:PersonNames` - type; `name` with `names`, `not-name`,
  or `unknown` or `ai-not-reached` with a `reason`.
- `person-name-reader.ts:PERSON_NAME_MODEL`,
  `person-name-reader.ts:PERSON_NAME_PROMPT` - the model asked and the prompt
  sent.
- `person-name-reader.ts:personNameAnswers` - the schema of AI's answer.
- `officer-match.ts:Officer`, `PersonName`, `Fit`, `TextRead` - types; an
  officer's `NameParts`, a name read from a text with the text's spelling
  (`shown`), how closely a name fits (first, middle, suffix; lower first), and
  what `readText` gives.
- `name-variants.ts:NameParts`, `ShortNames`, `NameVariants` - types; a name in
  parts (`first` and `last` required), the lookup of other first names, and
  the variants of each part.

## Invariants

- `exact-name.ts` and `plain-case.ts` keep nothing and read no file: every call
  works from the cells and officers given. A badge is compared as written; no
  code reads a letter in it.

- `officer-match.ts` gives every officer a name fits, closest first; officers
  who fit equally keep their order. It links nobody itself.
- `agency-personnel-on-date.ts:inRange` asks `filingYears` only for a `filed` date and an agency_personnel row
  with an end; the resolver's `filingYears` throws, naming the agency and its
  location path, when the agency's state has no filing period.
- `person-name-reader.ts` saves only the answers `name` and `not-name`
  (operation `person-name`) and reads back only those. The claude-code client
  also records each batch call under the command's `runId`, so a later run
  never reuses those records. A text
  whose answer is `unknown`, or that AI was not reached for, is asked again in
  the next run, except in `org/policeconduct/submissions`, whose transform
  stops (owner, 2026-12-22). A name with no words is `unknown` (owner, 2026-12-21). So is a name with
  a word the text does not have (the design's check). The reader passes
  `maxTokens: 8192`: the Anthropic API client would send it (owner,
  2026-12-22), but intake builds the reader only on the Claude subscription
  client, which has no such setting, so no cap is sent today.
  Once AI is not reached, the reader asks nothing more in that run. A batch
  that fails is asked again in halves, down to one text. An answer that does
  not fit the schema (a failure with error kind `shape`) throws
  `<namespace>: Claude's person-name answer has a changed shape, so the run stops: <message>`
  (owner, 2026-12-22: a changed shape never fails silently).

## Side Effects

- `person-name-reader.ts` calls the inference client it is given, and reads and
  writes the cache of call results it is given. `short-names.ts` reads
  `short-names.yaml`. The other files, `officer-match.ts`, `name-variants.ts`,
  `agency-personnel-on-date.ts` and `text-marks.ts`, have none.

## Verification

- Run: `npx vitest run test/shared/names`
