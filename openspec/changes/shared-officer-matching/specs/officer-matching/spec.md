## ADDED Requirements

### Requirement: One matcher for every source

Every source whose transform links a record to an officer by name SHALL link officers only through `resolvePersonnel`, giving it the record, the agencies to look in, the text that names a person, and the record's date with its kind (`filed` or `event`) or an explicit `null`. No such source SHALL have matching rules of its own. Officers SHALL be looked up only within the given agencies.

#### Scenario: Blank text

- **WHEN** a party, an article's officer or an officer entry has a blank name
- **THEN** the source does not pass it to the matcher

#### Scenario: Officer at another agency

- **WHEN** the text names an officer who works only at another agency
- **THEN** no officer matches

### Requirement: One result for each person

Results SHALL come back in the order of the texts, with one for each person a text names, and one for a text that names nobody or has no candidate. A text with a saved match SHALL get the results the first run gave it: a link for each person matched and the reason of each person not matched (owner, 2026-12-22).

#### Scenario: Two people in one text

- **WHEN** the text is `Robert and Mary Smith` and both are officers of the agency
- **THEN** that text has two results, one link for each

#### Scenario: Two names for one officer

- **WHEN** AI reads `Robert Jones aka Bob Jones` as `Robert Jones` and `Bob Jones`, and both fit the same officer
- **THEN** the text has two results, each a link to that officer, and every later run gives the same two from the saved match (owner, 2026-12-22)

#### Scenario: Only Doe names from AI

- **WHEN** AI reads a text as `John Doe` and `Jane Doe`
- **THEN** the text has one result, `not-a-person`

#### Scenario: One record and text at two agencies

- **WHEN** one call has two queries with the same record and text, one for agency A and one for agency B, as for a PSV person at two agencies when the conduct happened
- **THEN** the text is matched once, against the officers of A and B, and both queries get that result

#### Scenario: One person matched and one not, on a later run

- **WHEN** `Robert Jones as next friend of Mary Smith` linked Robert Jones and found no officer for Mary Smith, and a later run has the same record and text
- **THEN** the later run gives the same two results, the link and `no-officer` for Mary Smith, with no AI call (owner, 2026-12-22)

#### Scenario: Submission entries at two departments

- **WHEN** a submission has two officer entries with the same name, one at department A and one at department B
- **THEN** each entry is matched with its own department's officers and saved under the submission ID and that department's agency ID, a key the design chose from the owner's answer that a submission can be edited after import and each entry is matched against its own department (2026-12-22)

#### Scenario: Submission entries with one name at one department

- **WHEN** a submission has two officer entries at the same department whose names the matcher reads as one text, such as `James Markham` and `james  MARKHAM`
- **THEN** the transform stops, naming the submission and the two entries by position, never the name: officer matching on a submission always stops on ambiguous data for a person to resolve (owner, 2026-12-22)

#### Scenario: Two submission entries that link one officer

- **WHEN** two officer entries of one submission, with different names such as `Bob Smith` and `Robert Smith`, link the same agency_personnel row
- **THEN** the transform stops, naming the submission and both entries by position, never the names (owner, 2026-12-22: officer matching on a submission always stops on ambiguous data for a person to resolve)

#### Scenario: One submission entry whose names link one officer twice

- **WHEN** one officer entry names two people, such as `Bob Smith and Robert Smith`, and both link the same agency_personnel row
- **THEN** the transform stops, naming the submission and the entry by position, never the names (owner, 2026-12-22)

#### Scenario: Two submission entries that link two rows of one person

- **WHEN** two officer entries of one submission link two agency_personnel rows of the same person, at one department or two
- **THEN** the transform stops, naming the submission and both entries by position, never the names (owner, 2026-12-22)

### Requirement: An officer hired after the record does not match

An officer SHALL be left out when the agency_personnel row certainly started after the record's date. The date SHALL be read as a full date, also with a time after it, a year and month, or a year; a year or a month counts as its last day when compared with a start, and as its first day when compared with an end. Any other value SHALL count as no date, and SHALL be logged when it is not blank.

#### Scenario: Date with a time

- **WHEN** a report's incident date is `2023-12-04T08:00:00Z`
- **THEN** the record's date is 2023-12-04

#### Scenario: Submission date with a time and no time zone

- **WHEN** an approved submission's incident date is `2023-12-04T08:30`
- **THEN** the transform stops, naming the submission and the date as typed (owner, 2026-12-22)

#### Scenario: Date with only a month

- **WHEN** a record's date is `2023-12`
- **THEN** an officer hired in December 2023 can match, and one hired in 2024 does not

#### Scenario: Date that is not real

- **WHEN** the record's date is `2023-13` or `2023-02-30`
- **THEN** it counts as no date and is logged, and the other records of the source are still matched

#### Scenario: PSV article

- **WHEN** a person's accusations in an article have the dates `2021-05`, `2021` and `2023-13`
- **THEN** the source logs `2023-13` and passes `2021`, and without a date that can be read it passes the article's own date

#### Scenario: Clearinghouse case with only a year

- **WHEN** a Clearinghouse case has only the filing year 2022
- **THEN** the source passes `2022`, and not 2022-01-01

#### Scenario: Clearinghouse filing date that cannot be read

- **WHEN** a Clearinghouse case has a filing date that is not a date, and the filing year 2022
- **THEN** the source passes `2022`

#### Scenario: Clearinghouse case with no filing day

- **WHEN** a Clearinghouse case that fits an officer has no filing date, only a filing year (`2022`), a filing date that is a year alone (`2023`) or has no day (`2023-05`), a filing date that is not a real day (`2023-02-30`, `2023-13-01`), or one that is not a date (`unknown`)
- **THEN** the source passes the year or the readable date, if any, to the matcher, writes no case, logs the case as left out, and reports `civil-case-not-buildable` naming which of these it is; no filing date is made up (owner's ruling, 2026-12-20)

#### Scenario: Irving arrests

- **WHEN** Irving's arrests are matched
- **THEN** the source passes `null`, because an officer's arrests there are one profile and not one record for each date

#### Scenario: Source has no date

- **WHEN** a source's record has no date
- **THEN** the source passes `null` and no officer is left out for a later start date

#### Scenario: Agency_personnel row without a start date

- **WHEN** the officer's agency_personnel row has no start date
- **THEN** that officer can match a record of any date

#### Scenario: Date with only a year

- **WHEN** the record's date is 2022 and the officer's agency_personnel row started on 2022-05-01
- **THEN** that officer can match

#### Scenario: Agency_personnel row started later

- **WHEN** the record's date is 2021-05-06 and the officer's agency_personnel row started on 2022-10-14
- **THEN** that officer does not match

### Requirement: No filing period stops the transform

With no filing period for the agency, a `filed` text with no saved match SHALL stop the transform, naming the agency and its location path, when an officer there has a row with a known end. The check SHALL run before any name is read.

#### Scenario: Agency with no filing period

- **WHEN** a `filed` text with no saved match goes to an agency whose state has no row in `state_filing_period`, and an officer there has a row with a known end
- **THEN** the transform stops, naming the agency and its location path, before any name is read

### Requirement: A case filed long after the agency_personnel row ended does not match

For a `filed` date, an officer SHALL be left out when the agency_personnel row certainly ended more than the filing period of the agency's state before the date. A row with no end SHALL have no upper limit. A row that ended exactly one filing period before the date SHALL be in range. For an `event` date, the end SHALL NOT count.

#### Scenario: Ended exactly one period before

- **WHEN** a Texas case is filed on 2022-03-01 and the officer's agency_personnel row ended on 2020-03-01
- **THEN** that officer can match

#### Scenario: Agency with no state

- **WHEN** a case is filed for an agency with no state ancestor, and one of its officers' agency_personnel rows has an end date
- **THEN** the transform stops and names the agency and its location path

#### Scenario: Within the filing period

- **WHEN** a Texas case was filed on 2023-06-01, Texas has a filing period of 2 years, and the officer's agency_personnel row ended on 2022-01-15
- **THEN** the officer can match

#### Scenario: After the filing period

- **WHEN** a Texas case was filed on 2023-06-01 and the officer's agency_personnel row ended on 2021-03-01
- **THEN** the officer does not match

#### Scenario: State with no filing period

- **WHEN** a case is filed for an agency in a state that has no row in `state_filing_period`
- **THEN** the transform stops for a `filed` text with no saved match, before any name is read, when an officer there has a row with a known end, and names the agency and its location path

### Requirement: The person's name is split with the officer's stored name

The matcher SHALL split the person's name with the officer's stored name: the last name at the end, the longest form of the first name that fits at the front, and the rest as the middle name. The first name SHALL NOT be left out.

#### Scenario: Short name with points

- **WHEN** the text is `K.C. Smith`, `K. C. Smith` or `KC Smith` and the agency has Kasey Smith
- **THEN** that officer matches

#### Scenario: First name of two words

- **WHEN** the text is `Mary Ann Smith` and the agency has an officer with first name Mary Ann and last name Smith
- **THEN** that officer matches

### Requirement: Names match part by part

Names SHALL match when the first, middle and last names each fit: either side as written is the same as or a variant of the other. A first name's variants are its initial, its short names and the names it is short for; a middle name's is its initial, and it can be left out. Middle names are compared word by word from the left; either can have fewer. When only one name has a middle name, the first name of the one without SHALL be the same as or a variant of the first name of the one with it.

#### Scenario: Two short names of one full name

- **WHEN** the text is `Bob Smith`, the agency has Bobby Smith and Robby Smith, and the list of short names has the pair Bob and Bobby and not Bob and Robby
- **THEN** Bobby Smith matches and Robby Smith does not, because only a pair in the list counts

#### Scenario: Middle name of two words

- **WHEN** the text is `Mary L Smith` or `Mary L A Smith` and the agency has Mary Lee Ann Smith
- **THEN** Mary Lee Ann Smith matches

#### Scenario: Initial with a middle name

- **WHEN** the text is `M. Patricia Cantu` and the agency has Melissa Cantu with no middle name
- **THEN** no officer matches

#### Scenario: Each side shortens another part

- **WHEN** the text is `J. Noe Diaz` and the agency has Jose N Diaz
- **THEN** Jose N Diaz matches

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

### Requirement: People with no name do not match

John Doe, Jane Doe, John Roe and Jane Roe, also with a number, and Doe, Does, Roe or Roes with a number, with or without John or Jane before it, SHALL match no officer, with the reason `not-a-person`, before candidates are looked for. This holds with or without a rank before or after the name, with the last name first, and when AI returns the name. No other text SHALL be left out for these words.

#### Scenario: Officer John Doe

- **WHEN** the text is `Officer John Doe`, `Doe, John`, `John Doe 1` or `John Does 1-10` and the agency has an officer named John Doe
- **THEN** no officer matches, the reason is `not-a-person`, and AI is not asked

#### Scenario: John Roe with a number

- **WHEN** the text is `John Roe 1` and the agency has an officer named John Roe
- **THEN** no officer matches, the reason is `not-a-person`, and AI is not asked

#### Scenario: Officer whose last name is Roe

- **WHEN** the text is `Robert Roe` and the agency has Robert Roe
- **THEN** Robert Roe matches

### Requirement: Last names

Intake SHALL read a text as last name first only when a comma comes directly after the last name, or after a suffix that follows the last name. Spaces and hyphens in a last name SHALL NOT count. A letter alone in the text, other than O, SHALL NOT be joined to the word after it, unless the stored last name has the same letter alone. A suffix stored in the last name SHALL be read as the suffix.

#### Scenario: Last name first

- **WHEN** the text is `Smith, Robert A.` and the agency has Robert A Smith
- **THEN** Robert A Smith matches and AI is not asked

#### Scenario: Last name of two parts

- **WHEN** the text is `Maria Garcia-Lopez` and the officer's stored last name is `Garcia Lopez`
- **THEN** Maria Garcia Lopez matches

#### Scenario: Space in the stored last name

- **WHEN** the text is `John McCann` and the officer's stored last name is `Mc Cann`
- **THEN** John Mc Cann matches

#### Scenario: Space in the text

- **WHEN** the text is `Tim O Rourke` and the officer's stored last name is `O'Rourke`
- **THEN** Tim O'Rourke matches

#### Scenario: Middle initial before the last name

- **WHEN** the text is `John P Rice` and the agency has John Price
- **THEN** John Price does not match

#### Scenario: Suffix in the last name

- **WHEN** the text is `John Smith` and the officer's stored last name is `Smith Jr`
- **THEN** the officer matches

### Requirement: Text is compared by whole words

Comparison SHALL ignore capitals, accents, punctuation and repeated spaces and SHALL match whole words only.

#### Scenario: Inside a longer word

- **WHEN** the text is `Rob Smithson` and the agency has Robert Smith
- **THEN** Robert Smith does not match

### Requirement: Suffixes do not conflict

When both names have one of the suffixes Jr, Sr, I, II, III, IV or V, the suffixes SHALL be the same. A suffix on one name only SHALL be ignored. Any other stored suffix SHALL be ignored. Jr, Sr, II, III and IV just before the last name, with a first name before them, SHALL be read as the suffix. The officer's stored prefix SHALL NOT be compared.

#### Scenario: Suffix before the last name

- **WHEN** the text is `Smith, John, Jr.`, `Smith Jr., John` or `JOHN JR. SMITH` and the agency has John Smith Sr.
- **THEN** no officer matches

#### Scenario: Different suffixes

- **WHEN** the text is `John Smith, Sr.` and the agency has John Smith Jr
- **THEN** John Smith Jr does not match

### Requirement: I and V are a suffix or a middle initial

I and V after the last name, or after a comma of their own, SHALL be read as a suffix. Between the first and the last name, with no such comma, they SHALL be read as a middle initial.

#### Scenario: V as a suffix

- **WHEN** the text is `John Smith V`, `Smith V, John` or `Smith, John, V` and the agency has only John Smith Jr.
- **THEN** no officer matches, because V is the suffix

#### Scenario: V as a middle initial

- **WHEN** the text is `Smith, John V` or `JOHN V SMITH` and the agency has only John Victor Smith
- **THEN** that officer matches

### Requirement: Suffixes written out

Directly after a name, "Senior" SHALL be read as Sr, "Junior" as Jr, and "2nd", "3rd", "4th" and "5th" as II, III, IV and V, unless the word is the candidate's own last name. When the last name comes first, the same SHALL hold after the first name and directly after the last name. When another word that is left out follows with no comma between, the text SHALL go to AI.

#### Scenario: Suffix written out

- **WHEN** the text is `John Smith Senior`, `John Smith, Senior`, `Smith, John Senior`, `Smith Senior, John` or `John Smith 3rd` and the agency has John Smith Jr
- **THEN** the suffix is Sr or III, and John Smith Jr does not match

#### Scenario: Rank that starts with Senior

- **WHEN** the text is `John Smith, Senior Corporal` or `John Smith, 2nd Lieutenant`, the case was filed in 2020, and the agency has John Smith Sr, who started in 2001, and John Smith Jr, who started in 2010
- **THEN** AI is asked and returns `John Smith`, both fit equally, and John Smith Sr is linked for the longer service

#### Scenario: Suffix before a rank

- **WHEN** the text is `John Smith Senior, Sergeant` and the agency has only John Smith Jr
- **THEN** "Senior" is the suffix, and John Smith Jr does not match

#### Scenario: Last name Senior

- **WHEN** the text is `Geraldine Senior` and the agency has an officer with first name Geraldine and last name Senior
- **THEN** AI is asked and returns `Geraldine Senior`, and that officer matches

### Requirement: Candidates

An officer who can match by date SHALL be a candidate when the text has their last name and a form of their first name: the name or one of its variants. When the stored first name is one letter, any word other than the words that matched the last name that starts with it is a form (owner, 2026-12-21). An officer with no stored last name, or whose stored first name has no letters or digits, is never a candidate, and nothing is thrown (owner, 2026-12-21). With no candidate, AI SHALL NOT be asked.

#### Scenario: Stored initial

- **WHEN** the text is `John Smith` and the agency has an officer stored as J Smith
- **THEN** AI is asked and returns `John Smith`, and that officer matches

#### Scenario: Stored initial and only the last name in the text

- **WHEN** the text is `Smith` and the agency has an officer stored as S Smith
- **THEN** the word `Smith` matched the last name, so it is not a form of the first name: there is no candidate, and AI is not asked

#### Scenario: Stored first name with no letters or digits

- **WHEN** the agency has an officer whose stored first name is `-` and last name is Smith, and the text is `John Smith`
- **THEN** that officer is not a candidate, and the transform goes on

#### Scenario: Only officer with the name was hired later

- **WHEN** the only officer whose name is in the text started after the record's date
- **THEN** there is no candidate: AI is not asked, and the one result is the reason `no-officer`, with no name

#### Scenario: No candidate

- **WHEN** no officer of the agency has both a last name and a form of a first name in the text
- **THEN** AI is not asked, and the one result is the reason `no-officer`

### Requirement: A plain name is compared without AI

A text SHALL be a plain name for a candidate when, without the words left out and words with a digit before and after it, it is a form of the first name, at most one middle word or the stored middle name, the last name, and perhaps a suffix. When it matches a candidate, AI SHALL NOT be asked, and every candidate SHALL be compared with it.

#### Scenario: Second officer with an initial

- **WHEN** the text is `John Adam Smith` and the agency has John Smith and J Smith
- **THEN** both match, and John Smith is linked, because his first name fits as written

#### Scenario: Rank after a comma

- **WHEN** the text is `John Smith, Sergeant` and the agency has John Smith
- **THEN** John Smith matches and AI is not asked

### Requirement: Words left out

The ranks and standard wording left out before and after a name SHALL be a closed list. A word that is not on it, and has no digit, SHALL be kept. A word that is read as a suffix SHALL NOT be left out.

#### Scenario: The list

- **WHEN** one of these words stands before or after a name: officer, officers, ofc, ofcr, off, sgt, sergeant, lt, lieutenant, capt, captain, cpt, chief, deputy, deputies, dep, det, detective, cpl, corporal, sheriff, constable, trooper, agent, special, investigator, inspector, commander, patrol, police, reserve, senior, assistant, asst, dr, mr, mrs, ms, jailer, the, individual, individually, badge, fnu, official, capacity, honorable, judge, defendant, interim, former, warden
- **THEN** it is left out, except `senior` when it is the suffix

#### Scenario: Words that are kept

- **WHEN** "major", "marshal", "ranger", "an", "in" or "hon" stands before or after a name
- **THEN** it is kept

### Requirement: A title is not read as a first name

A text SHALL NOT be a plain name for a candidate whose stored first name is one letter, unless the first name in the text is that letter, or for a candidate whose first or last name has one of the words left out. No word SHALL be left out of a name that AI returns.

#### Scenario: Rank as a first name

- **WHEN** the text is `Judge Robert Smith` and the agency has Judge Smith
- **THEN** AI is asked, and Judge Smith does not match

#### Scenario: Job that is an officer's last name

- **WHEN** the text is `John Smith, Constable` and the agency has John Constable
- **THEN** AI is asked and returns `John Smith`, and John Constable does not match

#### Scenario: Officer whose last name is a title

- **WHEN** the text is `Officer John Judge` and the agency has John Judge
- **THEN** AI is asked and returns `John Judge`, and John Judge matches

#### Scenario: Title and last name

- **WHEN** the text is `Major Smith` and the agency has M Smith
- **THEN** AI is asked, and when it returns `Smith`, M Smith does not match

#### Scenario: Job before an initial

- **WHEN** the text is `Director Joe Longway` and the agency has D Longway
- **THEN** the text is not a plain name and AI is asked

### Requirement: A text that can name two people is not a plain name

A text SHALL NOT be a plain name when a rank, standard wording or a word with a digit stands between two words of the name, except after the comma of a last name that comes first, or when it has "and", "&", "/", ";", a word in quotation marks or brackets, or a comma. A comma is allowed after a last name that comes first, before a suffix, and where one side of it has only ranks, standard wording and words with a digit.

#### Scenario: Rank between two names

- **WHEN** the text is `Robert Jones, Sgt. Smith` or `Robert Jones Sgt. Smith` and the agency has Robert Smith
- **THEN** AI is asked, and Robert Smith does not match

#### Scenario: Rank after the last name

- **WHEN** the text is `Smith, Sgt. John` and the agency has John Smith
- **THEN** John Smith matches and AI is not asked

### Requirement: AI gives the names when the text is not a plain name

When there are candidates and the text is not a plain name that matches one of them, the matcher SHALL ask AI for the name of each person in the text, and SHALL match each of them on its own.

#### Scenario: Nickname in quotation marks

- **WHEN** the text is `Robert "Bob" Smith` and the agency has Robert James Smith
- **THEN** AI gives Robert Smith, without the nickname, and Robert James Smith matches

#### Scenario: Plain name of another person

- **WHEN** the text is `Robert Thomas Smith` and the agency has Robert James Smith
- **THEN** AI is asked, and no officer matches

#### Scenario: Job title

- **WHEN** the text is `Regional Director  Joe Longway` and the agency has Joseph C Longway
- **THEN** AI returns `Joe Longway` and Joseph C Longway matches

#### Scenario: Part of a longer name

- **WHEN** the text is `Jade Phuong Tran` and the agency has Phuong T Tran
- **THEN** Phuong T Tran does not match

#### Scenario: Not a person

- **WHEN** the text is `The Dave Perry Miller Company` and the agency has Dave Miller
- **THEN** AI returns type `not-name` and no officer matches

#### Scenario: Two people

- **WHEN** the text is `Robert and Mary Smith` and the agency has Robert Smith
- **THEN** AI returns `Robert Smith` and `Mary Smith`, and Robert Smith matches

#### Scenario: Two people with different last names

- **WHEN** the text is `Robert Jones and Mary Smith` and the agency has Robert Smith
- **THEN** AI returns `Robert Jones` and `Mary Smith`, and Robert Smith does not match

#### Scenario: Two people without a joining word

- **WHEN** the text is `Robert Jones as next friend of Mary Smith` and the agency has Robert Smith
- **THEN** AI is asked, and Robert Smith does not match

#### Scenario: John Doe beside another person

- **WHEN** the text is `John Doe and Robert Smith` and the agency has officers of both names
- **THEN** Robert Smith matches and John Doe does not

#### Scenario: Last name first and a job title

- **WHEN** the text is `Smith, Robert A., Regional Director` and the agency has Robert A Smith
- **THEN** AI returns `Robert A. Smith`, and Robert A Smith matches

#### Scenario: Word that can be a name is kept

- **WHEN** the text is `An Thi Nguyen` and the agency has Thi Nguyen
- **THEN** Thi Nguyen does not match

#### Scenario: Name not clear

- **WHEN** AI is not sure which words of a text are the name
- **THEN** it returns type `unknown` with a reason, no officer matches, the log gives the reason, and the next run asks again, except for a submission entry, which stops the transform

### Requirement: The AI answer has three types

The answer SHALL be JSON that fits a schema: type `name` with the full name of each person in the words of the text, type `not-name`, or type `unknown` with a `reason` when AI is not sure. A name with a word that is not in the text, a missing answer, and more than one answer for a text SHALL count as `unknown`. `not-name` SHALL give the reason `not-a-person`, and `unknown` the reason `name-unknown`.

#### Scenario: Name not in the text

- **WHEN** the text is `Director Joe Longway` and AI returns the name `Joseph Longway`
- **THEN** the answer counts as `unknown`

### Requirement: One bad text does not lose the others

When the client gives a batch the result `failed`, for example because Claude rejects the request (status 400), its texts SHALL be asked again in halves, down to one. A single text that still fails SHALL count as `unknown`. After an outage that lasts through the client's retries, the texts SHALL be `ai-not-reached`.

#### Scenario: Claude rejects a batch

- **WHEN** Claude rejects the request of a batch of 50 texts because of one of them
- **THEN** the other 49 are answered, that one is `name-unknown`, and the log has Claude's message

#### Scenario: A batch times out

- **WHEN** a batch times out through every retry
- **THEN** its texts, and those not asked yet, are `ai-not-reached`, and the next run asks again, except for a submission entry, which stops the transform

### Requirement: A changed answer shape stops the run

An answer that does not fit the schema is a changed shape, not a bad text: the run SHALL stop with the schema's problems, and no halves SHALL be asked (owner, 2026-12-22: a changed shape never fails silently).

#### Scenario: Claude's answer does not fit the schema

- **WHEN** Claude's answer for a batch does not fit the schema
- **THEN** the run stops, naming the source and the schema's problems, and no text is counted as `unknown` (owner, 2026-12-22)

#### Scenario: Login check answer of a changed shape

- **WHEN** `claude auth status` gives an answer that does not fit its shape
- **THEN** the run stops with `claude auth status gave an answer of a changed shape (<problems>).`; a logged-out status still reads as not logged in (owner, 2026-12-22)

#### Scenario: A model response that names no model

- **WHEN** a Claude answer, from the Claude subscription or the Anthropic API, names no model
- **THEN** it is a changed shape and the run stops (the design's reading of the 2026-12-22 zod rule)

### Requirement: A clear answer is saved and not asked for again

The matcher SHALL save each `name` and `not-name` answer under the text, prompt and effort, and SHALL NOT ask again for that source while they are the same. Capitals, accents, repeated spaces and punctuation make no difference, except commas, "&", "/", ";", quotation marks and brackets (an apostrophe in a word is not a quotation mark). It SHALL NOT save `unknown` as the answer for a text.

#### Scenario: Same party in two cases

- **WHEN** `Regional Director  Joe Longway` is a party in two cases
- **THEN** AI is asked about it once

#### Scenario: Two texts that differ in a mark

- **WHEN** `John & James Smith` has a saved answer and `John James Smith` has none
- **THEN** AI is asked about `John James Smith`

#### Scenario: AI not available

- **WHEN** a text has no saved answer and AI cannot be reached
- **THEN** the reason is `ai-not-reached`: no answer is saved, it has no match in this run, the log lists it, and the next run asks again, except for a submission entry, which stops the transform

### Requirement: The first officer that fits is linked

When two or more officers of one agency match one person named in a text, the matcher SHALL link the first in the order of design decision 23: the closest name fit (first name, then middle name, then suffix), then the longest service at the agency, counted from the person's earliest start there by the record's date, then the lowest ID of the linked agency_personnel row.

#### Scenario: Two officers share the name

- **WHEN** a case filed on 2021-05-06 names John Smith, and the agency has two officers named John Smith, who started on 2012-01-03 and 2016-04-01
- **THEN** the officer who started on 2012-01-03 is linked

#### Scenario: Suffix on one side

- **WHEN** the text is `John Smith Jr` and the agency has John Smith Jr and John Smith, who started earlier
- **THEN** John Smith Jr is linked, because the same suffix on both sides comes first

#### Scenario: Written first name before an initial

- **WHEN** the text is `James Taylor` and the agency has James I Taylor and J Taylor
- **THEN** James I Taylor is linked

#### Scenario: Hired again

- **WHEN** the text is `John Smith`, the case was filed in 2020, and the agency has John A Smith, hired in 2000 and again in 2018, and John B Smith, hired in 2010
- **THEN** John A Smith is linked, because his service counts from 2000

#### Scenario: Same fit

- **WHEN** the text is `Bob Smith`, the agency has Robert Smith, who started in 2005, and Bobby Smith, who started in 2015, and the case was filed in 2020
- **THEN** Robert Smith is linked, and Bobby Smith can still match other texts

### Requirement: AI once for a text with several agencies

When a source gives more than one agency for a text, AI SHALL be asked about the text at most once. When no agency has an officer who fits, the reason SHALL be the same as for one agency: `not-a-person` for a Doe text or an AI `not-name` answer, `name-unknown` or `ai-not-reached` when AI was needed and gave no names, else `no-officer`.

#### Scenario: Two agencies and a long text

- **WHEN** the text `Officer Smith, individually and as an employee of the City` is given with two agencies, and neither has a candidate for whom it is a plain name
- **THEN** AI is asked once, and each name it returns is matched at each of the two agencies

### Requirement: Officers must fit at one agency only

When a source gives more than one agency for a text, the matcher SHALL try each of them, in no order of size. When officers fit a person at one agency only, it SHALL link the first of them (requirement "The first officer that fits is linked"). When officers fit at more than one agency, it SHALL link nobody, with the reason `no-officer` (owner, 2026-12-24; design decision 24).

#### Scenario: Officer at one of two agencies

- **WHEN** the text `Mary Lee` is given with two agencies, and only the second has an officer who fits
- **THEN** that officer is linked

#### Scenario: Officers at both agencies

- **WHEN** the text `J. Taylor` is given with Harris County Sheriff's Office and Houston Police Department, and an officer fits at each
- **THEN** nobody is linked, the reason is `no-officer`, and nothing is saved

### Requirement: A text given with no agency

When a source gives no agency for a text, the matcher SHALL return the text's saved match, or else `not-a-person` for a Doe text and `no-officer` for any other, and SHALL NOT ask AI (design decision 24).

#### Scenario: No agency

- **WHEN** the text `John Smith` is given with no agency and has no saved match
- **THEN** the reason is `no-officer`, and AI is not asked

#### Scenario: No agency and a saved match

- **WHEN** the text `John Smith` was matched to an officer in an earlier run and is now given with no agency
- **THEN** the saved officer is linked

### Requirement: A case found for several agencies links only at a department it names

CourtListener SHALL match a case in several agency files once. It SHALL give each party text of such a case only the agencies that the case names as a party, and no agency when it names none. A case in one agency's file SHALL be matched at that agency. A saved match SHALL be returned as it is (owner, 2026-12-24; design decision 24).

#### Scenario: Department named as a party

- **WHEN** a case is in the files of Irving Police Department and Dallas County Sheriff's Office, and its parties are `Irving Police Department` and `John Smith`
- **THEN** `John Smith` is matched at Irving Police Department only

#### Scenario: Only the city is a party

- **WHEN** a case is in the files of two agencies, and its parties are `City of Irving` and `John Smith`
- **THEN** each party text is given to the matcher with no agency, and no officer is linked unless the text has a saved match

#### Scenario: Two departments named, an officer at one

- **WHEN** a case names both of its two agencies as parties, and `John Smith` fits an officer of one only
- **THEN** that officer is linked

#### Scenario: Two departments named, an officer at each

- **WHEN** a case names both of its two agencies as parties, and `John Smith` fits an officer of each
- **THEN** nobody is linked

#### Scenario: Case in one file

- **WHEN** a case is in one agency's file, and its parties are `City of Irving` and `John Smith`
- **THEN** `John Smith` is matched at that agency, as before

#### Scenario: Saved match in a case that names no department

- **WHEN** a party of a case in two agency files was matched to an officer in an earlier run, and the case names no department
- **THEN** the saved officer is linked, and the case is kept

### Requirement: A case names an agency by the agency's own name

A case SHALL name an agency only when one of its party texts is one of the names in the agency's file (`agency.name`, and `agency.names` when the file has it), compared as `resolveAgency` compares an agency name: abbreviations spelled out, capitals and punctuation ignored. A city or county SHALL NOT count as its department (owner, 2026-12-24: "Department name only").

#### Scenario: Abbreviation and capitals

- **WHEN** a party text is `IRVING POLICE DEPT.` and the agency's name is `Irving Police Department`
- **THEN** the case names the agency

#### Scenario: A name the file lists

- **WHEN** a party text is `Irving PD`, and the agency's file lists the names `Irving Police Department`, `Irving Police` and `Irving PD`
- **THEN** the case names the agency

#### Scenario: City, county, jail or a longer text

- **WHEN** the party texts are `City of Irving`, `Dallas County`, `Dallas County Jail` and `Irving Police Department Officer John Smith`
- **THEN** the case names no agency

### Requirement: A case found for several agencies with no officer linked has no data annotation

A CourtListener case in several agency files that ends with no officer linked SHALL be left out, logged, and counted under `no officer linked`, as a case in one agency's file is. It SHALL get no finding and SHALL NOT count as reported. No result of "no officer" SHALL be saved: its party texts are matched again on each run (owner, 2026-12-24: "Only matches stay fixed"; design decision 24).

#### Scenario: No department named

- **WHEN** a case is in the files of three Texas agencies, names none of them as a party, and no party text has a saved match
- **THEN** no case is written, the case is counted once under `no officer linked`, and the licensing authority of Texas has no finding for the docket

#### Scenario: Department named and no officer fits

- **WHEN** a case in two agency files names one of them as a party, and no officer of that agency fits any party
- **THEN** no case is written, the case is counted under `no officer linked`, and the licensing authority has no finding for the docket

#### Scenario: Agencies in different states

- **WHEN** a case is in the files of agencies of two states and no party is linked
- **THEN** the licensing authority of neither state has a finding for the docket

#### Scenario: Case in one file with no officer

- **WHEN** a case in one agency's file links no officer
- **THEN** it is left out, logged and counted under `no officer linked`, with no finding

#### Scenario: Tried again on a later run

- **WHEN** such a case linked no officer, and in a later run an officer of a department it names fits a party
- **THEN** the later run links that officer

### Requirement: A match is saved

`data transform` SHALL save the match of a text under the source, the record and the text (with capitals, accents and spaces ignored, but the marks that can separate people or add a nickname kept), with the results it gave (owner, 2026-12-22). A text with no match, `name-unknown` or `ai-not-reached` SHALL save nothing. A later run SHALL look up the saved match before it reads names or asks AI, SHALL use it as is, and SHALL NOT match that text again.

#### Scenario: Saved match in another agency's file

- **WHEN** a party was matched to an officer of agency A, and in a later run the case is in agency B's file only
- **THEN** the later run returns the saved match as is, with no new outcome (owner, 2026-12-20); a record found in several agency files in one run is matched once, and that saved match is used by every file (owner, 2026-12-22)

#### Scenario: Saved match whose agency_personnel row is gone

- **WHEN** a party was matched, and the database no longer has the saved agency_personnel row
- **THEN** the matcher (`resolvePersonnel`) returns the saved match as is and logs nothing
- **AND** a source that then reads the row through `agencyOfPersonnel` or `personOfPersonnel` (submissions with two or more links, and PSV) stops, naming the row

#### Scenario: New officer after a match

- **WHEN** a party was matched to an officer, and a later run has another officer who fits better
- **THEN** the later run links the saved officer

#### Scenario: Agencies in another order

- **WHEN** a party was matched to an officer of agency A, one of two agencies of the case, and in a later run the agencies are given in the other order and agency B has an officer who fits
- **THEN** the later run links the saved officer of agency A (owner, 2026-12-24)

#### Scenario: Name read differently

- **WHEN** a party was matched under the name AI read, and after a change of prompt AI would read another name from the same text
- **THEN** the later run returns the saved match and does not ask AI (owner, 2026-12-20)

#### Scenario: No candidate today

- **WHEN** a party was matched, and a later run has no officer at the record's agencies who could fit
- **THEN** the later run returns the saved match

#### Scenario: No match yet

- **WHEN** a party matched nobody, and a later run has an officer who fits
- **THEN** the later run links that officer

### Requirement: A person with several agency_personnel rows is linked to one

When the matched person has more than one agency_personnel row at the agency, the matcher SHALL link, among those rows in range, the one that started most recently on or before the record's date, or the one that started last when the record has no date. When several of those started on the same day, it SHALL link the Peace Officer row, else one that is not Jailer or Telecommunications Operator, else the first by ID (design decision 16). A row with a start date comes before one without.

#### Scenario: Latest agency_personnel row out of range

- **WHEN** a Texas case is filed in 2020, and the person has agency_personnel row A, started 2000 with no end, and agency_personnel row B, from 2010 to 2012
- **THEN** agency_personnel row A is linked, because agency_personnel row B ended more than two years before the filing

#### Scenario: Two agency_personnel rows of the same kind on one day

- **WHEN** a person's two latest agency_personnel rows at the agency started on the same day, and both are Peace Officer agency_personnel rows or both are Jailer agency_personnel rows
- **THEN** the one whose `agency_personnel` ID is first in order is linked

#### Scenario: No start date on the agency_personnel rows left

- **WHEN** the person has an agency_personnel row that started after the record's date and two agency_personnel rows with no start date, one of them Peace Officer
- **THEN** the Peace Officer agency_personnel row is linked: the order for agency_personnel rows that started on the same day holds here too

#### Scenario: Two agency_personnel rows

- **WHEN** the record's date is 2012-03-01 and the person's agency_personnel rows at the agency started on 2001-09-17 and 2010-07-01
- **THEN** the agency_personnel row that started on 2010-07-01 is linked

#### Scenario: Same start day

- **WHEN** the person's latest agency_personnel rows at the agency, Jailer and Peace Officer, both started on 1994-10-04
- **THEN** the Peace Officer agency_personnel row is linked

#### Scenario: Same start day without a Peace Officer agency_personnel row

- **WHEN** the person's latest agency_personnel rows, Jailer and Sheriff, started on the same day
- **THEN** the Sheriff agency_personnel row is linked

### Requirement: No match has a reason

The matcher SHALL give one reason for each person it does not match: `no-officer`, `not-a-person`, `name-unknown` or `ai-not-reached`. A source SHALL say that no officer was found only for `no-officer`. The result SHALL have the person's name when AI read one or the text is a plain name, except for `not-a-person` and for a text with no candidate: first name first, as spelled in the text, with the suffix.

#### Scenario: No officer fits a party

- **WHEN** the text is `Bob Smith` and the agency has no officer named Smith who can match
- **THEN** the reason is `no-officer`

### Requirement: The log shows why there is no link

The log SHALL list each text that is `name-unknown` or `ai-not-reached`, and, for each call, the number that are `ai-not-reached`, also when it is 0 (decision 20). Each source but Irving SHALL write one line for each record in which it looked for names and that has no link: the count of each reason, and why a name did not go to the matcher. A record left out before that, for a reason of the source's own, SHALL keep its present count and log.

#### Scenario: AI reached for every text

- **WHEN** a call has no text that is `ai-not-reached`
- **THEN** the log says that 0 texts were not asked because AI was not reached

#### Scenario: Irving blank officer name

- **WHEN** an Irving booking has an officer name that is blank
- **THEN** the name is skipped and logged, naming the booking (owner, 2026-12-22), and is not counted in `unresolvedNameCount` (the design's choice)

#### Scenario: CourtListener party with no name

- **WHEN** a CourtListener party has a missing, null or blank name
- **THEN** that party is skipped and logged, and the case stays with its other parties (owner, 2026-12-22)

#### Scenario: Clearinghouse answer of the wrong shape

- **WHEN** a Clearinghouse search or dockets answer has a field the transform reads of the wrong type (for example a case ID that is not text or a number, a filing date that is a number, or a filing year that is text), or is not an object with a list of results
- **THEN** that agency's search fails, the other searches run, and the acquire fails at its end (owner, 2026-12-22: response shapes are validated with zod; a changed shape never fails silently)

#### Scenario: Clearinghouse dockets on several pages

- **WHEN** a case's dockets list has a `next` page
- **THEN** the acquire reads every page and keeps the dockets of all of them; a next link that repeats a page or leaves the API fails that agency's search, and the acquire fails at its end (reading every page: owner, 2026-12-22; the failure: the design's reading of rulings G and K)

#### Scenario: Wrong-type field in a transform's input

- **WHEN** a Clearinghouse case, a YouTube video or a CourtListener docket in a transform's input has a field of the wrong type
- **THEN** the transform throws, naming the file, the record's position and the field (invariant broken); the data never becomes a skip, a null or "no filed date" (owner, 2026-12-22); a Clearinghouse filing date or filing year is checked only for a case that is saved (owner, 2026-12-22, change `owner-list-fixes`)

#### Scenario: YouTube answer of the wrong shape

- **WHEN** a YouTube search answer has a field the acquire reads of the wrong type, or no list of items
- **THEN** that agency's search fails, naming the search and the field, the other agencies are still searched, and the acquire fails at its end (owner, 2026-12-22)

#### Scenario: YouTube search at the 500-video limit

- **WHEN** a YouTube search reaches the API's limit of 500 videos
- **THEN** the search stops paging, keeps the videos it read, logs one line naming the agency-year and that the limit was reached, and is a successful search (owner, 2026-12-22)

#### Scenario: Saved CourtListener docket of the wrong shape

- **WHEN** a saved CourtListener docket answer has a field intake reads of the wrong type
- **THEN** the client returns it as an answer that cannot be read, and the acquire makes one forced request (ruling M; owner, 2026-12-22)

#### Scenario: Complaint docket entries skipped during import

- **WHEN** `data import` builds a complaint summary and CourtListener's docket entries come back skipped
- **THEN** the import stops, naming the case, and the stored complaint fields are not kept (owner, 2026-12-22)

#### Scenario: Complaint docket entries of a changed shape during import

- **WHEN** `data import` builds a complaint summary and CourtListener's docket entries have a changed shape, after the one forced request for a saved answer
- **THEN** the import stops, naming the case and the problem, and no `complaint-entries` finding is made (owner, 2026-12-22)

#### Scenario: Irving arrest with two people in one name

- **WHEN** an officer text of an Irving arrest names two people and one of them is linked
- **THEN** that officer gets the arrest, and the text is not counted as an unresolved name

#### Scenario: Case with several reasons

- **WHEN** no party of a CourtListener case is linked, one because AI was not sure and the others because no officer was found
- **THEN** the case is counted once, as "no officer linked", and its line in the log has the count of both reasons

#### Scenario: Count of records with no link

- **WHEN** a CourtListener or Clearinghouse case, a PSV article or a YouTube video is left out because it has no link
- **THEN** it is counted as "no officer linked", and PSV counts the spreadsheet rows that cite the article

#### Scenario: Case that cannot be shown

- **WHEN** a CourtListener or Clearinghouse case fits an officer but has no title or no filing date that is a real day
- **THEN** it makes no link, keeps the finding it makes today, and its line in the log has the source's own ID of each such officer's agency_personnel row (`agencyPersonnelId`)

#### Scenario: Report held for its location

- **WHEN** an approved report fits an officer, and neither its location nor the agency's address can be placed on a map
- **THEN** it is held as today, and its line in the log has the `agencyPersonnelId` of each such officer

#### Scenario: Case with no names

- **WHEN** a CourtListener case has only blank parties
- **THEN** it is counted as "no officer linked", and its line in the log says "no name found"

#### Scenario: Left out before names are looked for

- **WHEN** a PSV article could not be retrieved, no defendant of a Clearinghouse case names the agency, or a submission is not approved
- **THEN** it keeps its own count, is not counted as "no officer linked", and gets no new line in the log

#### Scenario: Submission with a blank name

- **WHEN** an approved submission has one officer entry and its name is blank
- **THEN** its line in the log says "name or agency blank"

#### Scenario: PSV officer not matched

- **WHEN** an article names an officer who is not matched
- **THEN** `mapping-report.json` has an entry with the status `officer-unresolved`, the `reason` and the name in the article
- **AND** when the name did not go to the matcher, the article's line in the log says "agency not found" or "state unknown"
- **AND** an officer name of only spaces has the status `name-blank`, does not go to the matcher, and is not counted in the log line (ruling I, owner, 2026-12-22)

### Requirement: The log shows AI answers that linked nobody

For every source, the matcher SHALL log one line for each text that AI answered with `name` or `not-name`, in this run or an earlier one, and that linked nobody in this run, with the text and the answer.

#### Scenario: Saved answer that is wrong

- **WHEN** an earlier run saved `not-name` for `John Smith as next friend of M.S.` and the agency has John Smith
- **THEN** each later run that has this text logs it with `not-name`

#### Scenario: Text linked in one of two records

- **WHEN** the same text links an officer in one record of the run and nobody in another
- **THEN** the text has no such line

### Requirement: Findings on a published submission

A submission with a linked officer SHALL get one finding for each officer entry and each reason why a person in it is not linked. An entry that is `name-unknown` or `ai-not-reached` SHALL stop the transform instead (owner, 2026-12-22).

#### Scenario: Submission entry AI is unsure of

- **WHEN** AI answers `unknown` for an officer entry of an approved submission
- **THEN** the transform stops, naming the submission and the entry's position, never the text (owner, 2026-12-22)

#### Scenario: AI not reached for a submission

- **WHEN** AI is not reached for an officer entry of an approved submission
- **THEN** the transform stops, naming the submission and the entry's position (`officers[<index>]`); there is no retry in a later run without the stop (owner, 2026-12-22)

#### Scenario: One of two people linked

- **WHEN** a published submission's officer entry is `Robert and Mary Smith` and the agency has only Robert Smith
- **THEN** the submission is linked to Robert Smith, and has one finding that says the entry is only partly linked, because for a name in the entry no officer was found

#### Scenario: One person linked and one with no name

- **WHEN** a published submission's officer entry is `John Doe and Robert Smith` and Robert Smith is linked
- **THEN** it has one finding: "An officer entry in this report is only partly linked, because the entry, or a part of it, does not name a particular person"

#### Scenario: Two officers fit an entry

- **WHEN** a submitted report names Bob Smith, and the agency has Robert Smith and Bobby Smith, who both fit as short names
- **THEN** the one with the longer service is linked, and the report has no finding for that name

#### Scenario: AI not reached

- **WHEN** a submitted report names two officers, one is linked, and AI cannot be reached for the other
- **THEN** the transform stops, naming the submission and the entry's position (owner, 2026-12-22)

### Requirement: Messages of the findings

Each reason a published submission can have SHALL have its own code. The message for `no-officer` depends on whether the report has a date.

#### Scenario: Codes and messages

- **WHEN** the matcher does not match an officer entry of a published submission
- **THEN** its message opens with "An officer entry in this report is not linked to an officer, because" when nobody in the entry is linked, or "An officer entry in this report is only partly linked, because" when somebody is, and its code and the rest of the message are those in this table

| Reason                           | Code                           | Message                                                                                                       |
| -------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `no-officer`, report with a date | `officer-not-on-agency-roster` | for a name in the entry, no officer was found who had started at the agency given by the date of the incident |
| `no-officer`, no date            | `officer-not-on-agency-roster` | for a name in the entry, no officer was found on the roster of the agency given                               |
| `not-a-person`                   | `officer-name-not-a-person`    | the entry, or a part of it, does not name a particular person                                                 |

#### Scenario: Entry that does not reach the matcher

- **WHEN** an officer entry has a blank name or agency
- **THEN** its finding keeps the code `officer-name-or-agency-blank` with the reason "the entry gives no name or no agency", after the opening for an entry where nobody is linked

#### Scenario: Submission department not found

- **WHEN** an approved submission's officer entry gives a department that is not found
- **THEN** the transform stops, naming the submission and the department (owner, 2026-12-22)

#### Scenario: Officer hired after the incident

- **WHEN** a published report names a second officer whose agency_personnel row at the agency started after the incident
- **THEN** the finding has the code `officer-not-on-agency-roster` and its message ends "for a name in the entry, no officer was found who had started at the agency given by the date of the incident"
