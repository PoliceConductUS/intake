## ADDED Requirements

### Requirement: One matcher for every source

Every source whose transform links a record to an officer by name SHALL link officers only through `resolvePersonnel`, giving it the agency, the text that names a person, and the record's date or an explicit `null`. No such source SHALL have matching rules of its own. Officers SHALL be looked up only within the given agency. Results SHALL come back in the order of the texts, with one for each person a text names, and one for a text that names nobody or has no candidate.

#### Scenario: Blank text

- **WHEN** a party, an article's officer or an officer entry has a blank name
- **THEN** the source does not pass it to the matcher

#### Scenario: Officer at another agency

- **WHEN** the text names an officer who works only at another agency
- **THEN** no officer matches

### Requirement: An officer hired after the record does not match

An officer SHALL be left out when the job certainly started after the record's date. The date SHALL be read as a full date, also with a time after it, a year and month, or a year; a year or a month counts as its last day. Any other value SHALL count as no date, and SHALL be logged when it is not blank.

#### Scenario: Date with a time

- **WHEN** a report's incident date is `2023-12-04T08:00:00Z`
- **THEN** the record's date is 2023-12-04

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

#### Scenario: Irving arrests

- **WHEN** Irving's arrests are matched
- **THEN** the source passes `null`, because an officer's arrests there are one profile and not one record for each date

#### Scenario: Source has no date

- **WHEN** a source's record has no date
- **THEN** the source passes `null` and no officer is left out for a later start date

#### Scenario: Job without a start date

- **WHEN** the officer's job has no start date
- **THEN** that officer can match a record of any date

#### Scenario: Date with only a year

- **WHEN** the record's date is 2022 and the officer's job started on 2022-05-01
- **THEN** that officer can match

#### Scenario: Two officers share the name

- **WHEN** a case filed on 2021-05-06 names two officers of one agency who share a name, and their jobs started on 2012-01-03 and 2022-10-14
- **THEN** the case is linked to the officer who started on 2012-01-03

#### Scenario: Job started later

- **WHEN** the record's date is 2021-05-06 and the officer's job started on 2022-10-14
- **THEN** that officer does not match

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

- **WHEN** the text is `John Smith, Senior Corporal` or `John Smith, 2nd Lieutenant` and the agency has John Smith Sr and John Smith Jr
- **THEN** AI is asked and returns `John Smith`, both match, and neither is linked

#### Scenario: Suffix before a rank

- **WHEN** the text is `John Smith Senior, Sergeant` and the agency has only John Smith Jr
- **THEN** "Senior" is the suffix, and John Smith Jr does not match

#### Scenario: Last name Senior

- **WHEN** the text is `Geraldine Senior` and the agency has an officer with first name Geraldine and last name Senior
- **THEN** AI is asked and returns `Geraldine Senior`, and that officer matches

### Requirement: Candidates

An officer who can match by date SHALL be a candidate when the text has their last name and a form of their first name: the name or one of its variants. When the stored first name is one letter, any word that starts with it is a form. An officer with no stored last name is never a candidate. With no candidate, AI SHALL NOT be asked.

#### Scenario: Stored initial

- **WHEN** the text is `John Smith` and the agency has an officer stored as J Smith
- **THEN** AI is asked and returns `John Smith`, and that officer matches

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
- **THEN** both match and neither is linked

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

#### Scenario: Last name first and a job

- **WHEN** the text is `Smith, Robert A., Regional Director` and the agency has Robert A Smith
- **THEN** AI returns `Robert A. Smith`, and Robert A Smith matches

#### Scenario: Word that can be a name is kept

- **WHEN** the text is `An Thi Nguyen` and the agency has Thi Nguyen
- **THEN** Thi Nguyen does not match

#### Scenario: Name not clear

- **WHEN** AI is not sure which words of a text are the name
- **THEN** it returns type `unknown` with a reason, no officer matches, the log gives the reason, and the next run asks again

### Requirement: The AI answer has three types

The answer SHALL be JSON that fits a schema: type `name` with the full name of each person in the words of the text, type `not-name`, or type `unknown` with a `reason` when AI is not sure. A name with a word that is not in the text, a missing answer, and more than one answer for a text SHALL count as `unknown`. `not-name` SHALL give the reason `not-a-person`, and `unknown` the reason `name-unknown`.

#### Scenario: Name not in the text

- **WHEN** the text is `Director Joe Longway` and AI returns the name `Joseph Longway`
- **THEN** the answer counts as `unknown`

### Requirement: One bad text does not lose the others

When the client gives a batch the result `failed`, for example because Claude rejects the request (status 400) or gives no answer that fits the schema, its texts SHALL be asked again in halves, down to one. A single text that still fails SHALL count as `unknown`. After an outage that lasts through the client's retries, the texts SHALL be `ai-not-reached`.

#### Scenario: Claude rejects a batch

- **WHEN** Claude rejects the request of a batch of 50 texts because of one of them
- **THEN** the other 49 are answered, that one is `name-unknown`, and the log has Claude's message

#### Scenario: A batch times out

- **WHEN** a batch times out through every retry
- **THEN** its texts, and those not asked yet, are `ai-not-reached`, and the next run asks again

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
- **THEN** the reason is `ai-not-reached`: no answer is saved, it has no match in this run, the log lists it, and the next run asks again

### Requirement: More than one officer fits

When two or more officers of the agency match one person named in a text, the matcher SHALL link none of them to that person and SHALL give the reason `several-officers`.

#### Scenario: Two officers

- **WHEN** the text is `Bob Smith` and the agency has Robert Smith and Bobby Smith
- **THEN** neither is linked to that text, and both can still match other texts

### Requirement: A person with several jobs is linked to one

When the matched person has more than one job at the agency, the matcher SHALL link the job that started most recently on or before the record's date, or the job that started last when the record has no date. When several of those started on the same day, it SHALL link the Peace Officer job; if there is none, one that is not Jailer or Telecommunications Operator; and otherwise the first by the database's `agency_personnel` ID. A job with a start date comes before one without.

#### Scenario: Two jobs of the same kind on one day

- **WHEN** a person's two latest jobs at the agency started on the same day, and both are Peace Officer jobs or both are Jailer jobs
- **THEN** the one whose `agency_personnel` ID is first in order is linked

#### Scenario: No start date on the jobs left

- **WHEN** the person has a job that started after the record's date and two jobs with no start date, one of them Peace Officer
- **THEN** the Peace Officer job is linked: the order for jobs that started on the same day holds here too

#### Scenario: Two jobs

- **WHEN** the record's date is 2012-03-01 and the person's jobs at the agency started on 2001-09-17 and 2010-07-01
- **THEN** the job that started on 2010-07-01 is linked

#### Scenario: Same start day

- **WHEN** the person's latest jobs at the agency, Jailer and Peace Officer, both started on 1994-10-04
- **THEN** the Peace Officer job is linked

#### Scenario: Same start day without a Peace Officer job

- **WHEN** the person's latest jobs, Jailer and Sheriff, started on the same day
- **THEN** the Sheriff job is linked

### Requirement: No match has a reason

The matcher SHALL give one reason for each person it does not match: `no-officer`, `several-officers`, `not-a-person`, `name-unknown` or `ai-not-reached`. A source SHALL say that no officer was found only for `no-officer`. The result SHALL have the person's name when AI read one or the text is a plain name, except for `not-a-person` and for a text with no candidate: first name first, as spelled in the text, with the suffix.

#### Scenario: Two officers fit a party

- **WHEN** the text is `Bob Smith` and the agency has Robert Smith and Bobby Smith
- **THEN** the reason is `several-officers` and not `no-officer`

### Requirement: The log shows why there is no link

The log SHALL list each text that is `name-unknown` or `ai-not-reached`, and the number that are `ai-not-reached`. Each source but Irving SHALL write one line for each record in which it looked for names and that has no link: the count of each reason, the names that several officers fit, and why a name did not go to the matcher. A record left out before that, for a reason of the source's own, SHALL keep its present count and log.

#### Scenario: Irving arrest with two people in one name

- **WHEN** an officer text of an Irving arrest names two people and one of them is linked
- **THEN** that officer gets the arrest, and the text is not counted as an unresolved name

#### Scenario: Case with several reasons

- **WHEN** no party of a CourtListener case is linked, one because two officers fit and the others because no officer was found
- **THEN** the case is counted once, as "no officer linked", and its line in the log has the count of both reasons and the name that two officers fit

#### Scenario: Count of records with no link

- **WHEN** a CourtListener or Clearinghouse case, a PSV article or a YouTube video is left out because it has no link
- **THEN** it is counted as "no officer linked", and PSV counts the spreadsheet rows that cite the article

#### Scenario: Case that cannot be shown

- **WHEN** a CourtListener or Clearinghouse case fits an officer but has no title or no filing date
- **THEN** it makes no link, keeps the finding it makes today, and its line in the log has the source's own ID of each such officer's job (`agencyPersonnelId`)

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

### Requirement: The log shows AI answers that linked nobody

For every source, the matcher SHALL log one line for each text that AI answered with `name` or `not-name`, in this run or an earlier one, and that linked nobody in this run, with the text and the answer.

#### Scenario: Saved answer that is wrong

- **WHEN** an earlier run saved `not-name` for `John Smith as next friend of M.S.` and the agency has John Smith
- **THEN** each later run that has this text logs it with `not-name`

#### Scenario: Text linked in one of two records

- **WHEN** the same text links an officer in one record of the run and nobody in another
- **THEN** the text has no such line

### Requirement: Findings on a published submission

A submission with a linked officer SHALL get one finding for each officer entry and each reason why a person in it is not linked, except `ai-not-reached`. An earlier finding on an entry that is now `ai-not-reached` SHALL be marked resolved, and come back when AI answers.

#### Scenario: One of two people linked

- **WHEN** a published submission's officer entry is `Robert and Mary Smith` and the agency has only Robert Smith
- **THEN** the submission is linked to Robert Smith, and has one finding that says the entry is only partly linked, because for a name in the entry no officer was found

#### Scenario: One person linked and one with no name

- **WHEN** a published submission's officer entry is `John Doe and Robert Smith` and Robert Smith is linked
- **THEN** it has one finding: "An officer entry in this report is only partly linked, because the entry, or a part of it, does not name a particular person"

#### Scenario: Two officers fit an entry

- **WHEN** a submitted report names an officer who is linked and Bob Smith, and the agency has Robert Smith and Bobby Smith
- **THEN** the finding says that more than one officer fits, and not that none has the name

#### Scenario: AI not reached

- **WHEN** a submitted report names two officers, one is linked, and AI cannot be reached for the other
- **THEN** the report has no finding for the other, and the log lists it

### Requirement: Messages of the findings

Each reason except `ai-not-reached` SHALL have its own code. The message for `no-officer` depends on whether the report has a date.

#### Scenario: Codes and messages

- **WHEN** the matcher does not match an officer entry of a published submission
- **THEN** its message opens with "An officer entry in this report is not linked to an officer, because" when nobody in the entry is linked, or "An officer entry in this report is only partly linked, because" when somebody is, and its code and the rest of the message are those in this table

| Reason                           | Code                           | Message                                                                                                       |
| -------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `no-officer`, report with a date | `officer-not-on-agency-roster` | for a name in the entry, no officer was found who had started at the agency given by the date of the incident |
| `no-officer`, no date            | `officer-not-on-agency-roster` | for a name in the entry, no officer was found on the roster of the agency given                               |
| `several-officers`               | `several-officers-fit-name`    | a name in the entry fits more than one officer on the roster                                                  |
| `not-a-person`                   | `officer-name-not-a-person`    | the entry, or a part of it, does not name a particular person                                                 |
| `name-unknown`                   | `officer-name-unclear`         | an officer's name could not be read from the entry                                                            |
| `ai-not-reached`                 | None (ADR 0039, section 5)     | The log only; the next run asks again                                                                         |

#### Scenario: Entry that does not reach the matcher

- **WHEN** an officer entry has a blank name or agency, or its agency is not found
- **THEN** its finding keeps the code `officer-name-or-agency-blank` with the reason "the entry gives no name or no agency", or `officer-agency-not-found` with the reason "the agency the entry gives is not one this site lists", after the opening for an entry where nobody is linked

#### Scenario: Officer hired after the incident

- **WHEN** a published report names a second officer whose job at the agency started after the incident
- **THEN** the finding has the code `officer-not-on-agency-roster` and its message ends "for a name in the entry, no officer was found who had started at the agency given by the date of the incident"
