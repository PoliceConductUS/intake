## ADDED Requirements

### Requirement: One matcher for every source

Every source SHALL link officers only through `resolvePersonnel`, giving it the agency, the text that names a person, and the record's date or an explicit `null`. No source SHALL have matching rules of its own. Officers SHALL be looked up only within the given agency.

#### Scenario: Source has no date

- **WHEN** a source's record has no date
- **THEN** the source passes `null` and no officer is left out for a later start date

#### Scenario: Job started later

- **WHEN** the record's date is 2021-05-06 and the officer's job started on 2022-10-14
- **THEN** that officer does not match

### Requirement: Names match on the longest form

The matcher SHALL make variants of the officer's stored name and of the person's name in the text with the same rules: the first name, its initial, its short names and the names it is short for; the middle name, its initial or neither; and the last name. The first name SHALL NOT be left out. The names SHALL match when the longest form of either one is among the variants of the other.

#### Scenario: Short name and rank

- **WHEN** the text is `Sgt.  Steve Hall` and the agency has Steven P Hall
- **THEN** Steven P Hall matches without asking AI

#### Scenario: Stored name has no middle name

- **WHEN** the text is `Emanuel Preston Gibson` and the agency has Emanuel Gibson
- **THEN** Emanuel Gibson matches

#### Scenario: Stored middle initial

- **WHEN** the text is `Jeffrey Wayne Cotton` and the agency has Jeffrey W Cotton
- **THEN** Jeffrey W Cotton matches

#### Scenario: Different middle names

- **WHEN** the text is `Robert Thomas Smith` and the agency has Robert James Smith
- **THEN** Robert James Smith does not match

### Requirement: Text is compared by whole words

Comparison SHALL ignore capitals, accents, punctuation and repeated spaces and SHALL match whole words only.

#### Scenario: Inside a longer word

- **WHEN** the text is `Rob Smithson` and the agency has Robert Smith
- **THEN** Robert Smith does not match

### Requirement: Suffixes do not conflict

When both names have one of the suffixes Jr, Sr, I, II, III, IV or V, the suffixes SHALL be the same. A suffix on one name only SHALL be ignored. Any other stored suffix SHALL be ignored.

#### Scenario: Different suffixes

- **WHEN** the text is `John Smith, Sr.` and the agency has John Smith Jr
- **THEN** John Smith Jr does not match

### Requirement: AI gives the person's name when the text is not plain

When no candidate matches the text without its ranks and standard wording, the matcher SHALL ask AI whether the text names one person. The answer SHALL be JSON that fits a schema: type `name` with the person's full name exactly as written, type `not-name`, or type `unknown` with a `reason` when AI is not sure. A name that is not in the text word for word, a missing answer and an answer that does not fit the schema SHALL count as `unknown`. `not-name` and `unknown` SHALL be no match.

#### Scenario: Job title

- **WHEN** the text is `Regional Director  Joe Longway` and the agency has Joseph C Longway
- **THEN** AI returns `Joe Longway` and Joseph C Longway matches

#### Scenario: Part of a longer name

- **WHEN** the text is `Jade Phuong Tran` and the agency has Phuong T Tran
- **THEN** Phuong T Tran does not match

#### Scenario: Not a person

- **WHEN** the text is `The Dave Perry Miller Company` and the agency has Dave Miller
- **THEN** AI returns type `not-name` and no officer matches

#### Scenario: Name not clear

- **WHEN** AI is not sure which words of a text are the name
- **THEN** it returns type `unknown` with a reason, no officer matches, the log gives the reason, and the next run asks again

#### Scenario: Article

- **WHEN** a name is in an article's paragraph
- **THEN** AI is given the name and up to two words on each side of it, none of them from another line

### Requirement: Each text is asked about once

The matcher SHALL save each `name` and `not-name` answer under the text, prompt and model, and SHALL NOT ask again while they are the same. It SHALL NOT save `unknown`. The log SHALL list each `unknown` text with its reason.

#### Scenario: Same party in two cases

- **WHEN** `Regional Director  Joe Longway` is a party in two cases
- **THEN** AI is asked about it once

#### Scenario: AI not available

- **WHEN** a text has no saved answer and AI cannot be reached
- **THEN** the text is `unknown`: no answer is saved, it has no match in this run, the log lists it, and the next run asks again

### Requirement: More than one officer fits

When two or more officers of the agency match one text, the matcher SHALL link none of them to that text.

#### Scenario: Two officers

- **WHEN** the text is `Bob Smith` and the agency has Robert Smith and Bobby Smith
- **THEN** neither is linked to that text, and both can still match other texts

### Requirement: A person with several jobs is linked to one

When the matched person has more than one job at the agency, the matcher SHALL link the job that started most recently on or before the record's date.

#### Scenario: Two jobs

- **WHEN** the record's date is 2012-03-01 and the person's jobs at the agency started on 2001-09-17 and 2010-07-01
- **THEN** the job that started on 2010-07-01 is linked
