## ADDED Requirements

### Requirement: Cases are found by the agency's name in their complaint

The CourtListener acquire SHALL search the text of complaint documents for the agency's stored name, its alternate names and its short forms, each as an exact phrase, limited to the federal district courts of the agency's state. It SHALL keep a case for the agency only when the case's latest complaint whose text CourtListener has is among the documents that search returned. It SHALL NOT search the parties, the agency's city or county alone, or officer names.

#### Scenario: Alternate name

- **WHEN** a complaint names the agency only by an alternate name that the database has for it
- **THEN** the case is saved for the agency

#### Scenario: Agency only in a later order

- **WHEN** a court order of a case names Irving Police Department and its complaint does not
- **THEN** the acquire does not save the case for Irving Police Department

#### Scenario: Agency only a party

- **WHEN** a case has the party `Irving Police Department` and CourtListener has the text of none of its complaints
- **THEN** the acquire does not save the case

#### Scenario: Amended complaint

- **WHEN** CourtListener has the text of the original complaint and of a first amended complaint, and only the amended one names the agency
- **THEN** the acquire saves the case for the agency

### Requirement: A failed request

A search that fails or is skipped SHALL write no file for the agencies that share it, and the acquire SHALL throw. A per-case request that is skipped, or a `parties`, `dockets/<id>/` or forced `docket-entries` request that fails, SHALL write no file for the agencies whose search returned the case, and the acquire SHALL throw at its end naming the case. An answer that cannot be read SHALL count as failed. A failed or unreadable `docket-entries` result SHALL first fire one forced request.

#### Scenario: Parties or docket answer that cannot be read

- **WHEN** a case's `parties` or `dockets/<id>/` request answers 200 with a body that cannot be read (not JSON, not an object, or not a page of objects)
- **THEN** no file is written for the agencies whose search returned the case, and the acquire throws at its end naming the case (owner's ruling, 2026-12-20)

#### Scenario: Docket entries that cannot be read

- **WHEN** a case's `docket-entries` answer, after its forced request, is not JSON, is not a page, or has entries of the wrong shape
- **THEN** no file is written for the agencies whose search returned the case, and the acquire throws at its end naming the case (owner's ruling, 2026-12-20)

#### Scenario: Refused search

- **WHEN** CourtListener refuses an agency's search
- **THEN** no file is written for the agencies that share it, and the acquire throws

#### Scenario: Forced request fails too

- **WHEN** a case's `docket-entries` result is a failure and the forced request also fails
- **THEN** no file is written for the agencies whose search returned the case, and the acquire throws naming the case

#### Scenario: Failed parties request

- **WHEN** the `parties` request of one case fails for that case
- **THEN** no file is written for the agencies whose search returned the case, and the acquire throws naming the case

### Requirement: A readable answer that lacks data

Only a readable answer that lacks data SHALL leave a case out; the acquire SHALL log the case and SHALL NOT fail for it.

#### Scenario: Readable answer that lacks data

- **WHEN** a case's answers can be read, but the docket has no address, court or docket number (missing or blank), no complaint has text, the latest complaint with text does not name the agency, or the case has no date
- **THEN** the case is left out and logged, and the acquire does not fail for it (a party with a missing, null or blank name only skips that party, the next scenario: owner, 2026-12-21 and 2026-12-22)

#### Scenario: Party with a blank name

- **WHEN** a case's party has a name that is blank text
- **THEN** only that party is left out of the case, and it is logged; the case's other parties are still matched (owner, 2026-12-21)

#### Scenario: Answer of the wrong type

- **WHEN** a party's name is present but not text, a `parties` answer is not a list of objects, or a docket answer has a field of the wrong type or a termination date that is not a real day, in an answer made in this acquire or in the answer after the one forced request; or a `docket-entries` answer, saved or made in this acquire, is not a list of objects in the answer after its one forced request
- **THEN** the lookup counts as failed: no file is written for the agencies whose search returned the case, and the acquire throws at its end naming the case (owner's ruling, 2026-12-20; the termination date, owner, 2026-12-21)

### Requirement: An answer that cannot be read is asked for again once

A saved `parties`, docket (owner, 2026-12-22) or search answer, from an earlier acquire, that cannot be read SHALL fire one forced request before the case or the search fails. A fresh answer that cannot be read SHALL fail the case or the search with no forced request (owner, 2026-12-21) and no time to try again (ruling A, 2026-12-20). An answer that cannot be read SHALL be one that came back (HTTP 2xx) with a body that is not JSON, is not a page of objects, or does not fit.

#### Scenario: Parties answer that cannot be read gets one forced request

- **WHEN** a case's saved `parties` answer cannot be read
- **THEN** one forced request is made; a fresh answer that can be read is used and the case goes on, and one that cannot fails the case, naming it, with no time to try again (forced request: owner, 2026-12-21; no time to try again: ruling A, 2026-12-20)

#### Scenario: Saved docket answer that cannot be read gets one forced request

- **WHEN** a docket answer saved by an earlier acquire is not JSON
- **THEN** one forced request is made, a fresh answer that can be read is used, and the case fails with no time to try again only when the fresh answer cannot be read either (owner, 2026-12-22)

#### Scenario: Fresh parties answer that cannot be read gets no forced request

- **WHEN** a case's `parties` answer made in this acquire cannot be read
- **THEN** no forced request is made (owner, 2026-12-21), and the case fails, naming it, with no time to try again (ruling A, 2026-12-20)

#### Scenario: Search answer that cannot be read gets one forced request

- **WHEN** a saved search answer cannot be read, or has a result with no docket or document ID
- **THEN** one forced request is made; a fresh answer that can be read is used, and one that cannot fails that search: its agencies get no file, the other searches still run, and the acquire throws at its end naming the agencies of the search and the result (owner, 2026-12-21)

#### Scenario: Fresh search answer that cannot be read gets no forced request

- **WHEN** a search answer made in this acquire cannot be read, or has a result with no docket or document ID
- **THEN** no forced request is made, and that search fails: its agencies get no file, the other searches still run, and the acquire throws at its end naming the agencies of the search and the result (owner, 2026-12-21)

### Requirement: A saved docket answer that cannot be read is asked for again once

A saved docket answer that cannot be read SHALL get at most one forced `dockets/<id>/` request in an acquire (owner, 2026-12-22).

#### Scenario: Saved docket answer forced once

- **WHEN** a saved docket answer cannot be read
- **THEN** one `dockets/<id>/` request is made, and no other for that case in the acquire

### Requirement: One docket in several files is the same

The transform SHALL stop when one docket is in several agency files with different copies, naming both files. Copies SHALL be compared without their parties; the case SHALL have every distinct party name of every copy, the first file's names in their order, then each new name of a later file in file order. (owner, 2026-12-22).

#### Scenario: Different copies of one docket

- **WHEN** docket 123 is in the files of two agencies, and the two copies differ in a field other than parties
- **THEN** the transform stops, naming both files

#### Scenario: Copies with different parties

- **WHEN** docket 123 is in the files of two agencies, and the copies differ only in their parties (one lists "JODI S. BALSAM", the other "JODI BALSAM")
- **THEN** the transform keeps one case with both agencies and both names, the first file's names first (owner, 2026-12-22)

### Requirement: Two dockets of one case are the same

Among kept dockets only (owner, 2026-12-22), the dockets of one case SHALL match on all fields but end date, cause and title, and those with the latest end date, a blank one counting as latest, SHALL supply all three, sharing one title and one filled-in cause (owner, 2026-12-22). Any other difference SHALL stop the transform, naming the two dockets that differ, whatever their order. The first kept docket's page SHALL be kept (owner, 2026-12-22).

#### Scenario: Two dockets give the same case

- **WHEN** dockets 123 and 124 give the same record of one case apart from their own page
- **THEN** the transform keeps one case with docket 123's page

#### Scenario: Two dockets give different records of one case

- **WHEN** dockets 123 and 124 give records of one case that differ in a field other than end date, cause and title, or both have the latest end date and differ in title or in two filled-in causes
- **THEN** the transform stops in any order of the dockets, naming those two dockets and their files

#### Scenario: Two dockets of one case have different end dates

- **WHEN** dockets 123 and 124 give records of one case that differ only in end date, cause and title, and docket 124 has the later end date or no end date
- **THEN** the transform keeps one case with docket 124's end date, cause and title, docket 123's page, and the officers of both dockets

#### Scenario: Two dockets of one case with the same end date differ in cause

- **WHEN** dockets 123 and 124 have the same end date and differ only in cause, one blank and one filled in
- **THEN** the transform keeps one case with the filled-in cause

#### Scenario: A left-out docket of the case

- **WHEN** docket 124 has the latest end date but no title, or a filed date that is not a real day, and docket 123 of the same case is kept
- **THEN** the transform keeps one case with docket 123's values, does not stop, and reports that docket 124's record is left out

#### Scenario: Dockets without the latest end date differ

- **WHEN** dockets 123 and 125 end on one day with different causes, and docket 124 ends later
- **THEN** the transform keeps one case with docket 124's end date, cause and title, in any order of the dockets

### Requirement: A personnel record links to a case once

A personnel record SHALL be linked to a case once, for the first of the case's party names that matches it; a later name matching the same record SHALL go unmatched (owner, 2026-12-22).

#### Scenario: Two names match one personnel record

- **WHEN** two party names of one case match the same personnel record
- **THEN** the record is linked to the case once, for the first name, and the second name goes unmatched (owner, 2026-12-22)

### Requirement: A case's agencies are in one state

The transform SHALL stop when a docket with a party linked to agency personnel is in the files of agencies in different states, naming the docket and the states. The check SHALL run after matching, which uses all the docket's agencies; a docket in agencies of different states with no party linked SHALL be left out and logged as any docket with no officer linked (owner, 2026-12-22).

#### Scenario: Agencies in different states

- **WHEN** docket 123 is in the files of a Texas agency and a District of Columbia agency and a party is linked to agency personnel
- **THEN** the transform stops, naming the docket and the states

#### Scenario: Agencies in different states with no officer linked

- **WHEN** docket 123 is in the files of a Texas agency and a District of Columbia agency and no party is linked to agency personnel
- **THEN** the docket is left out with the no-officer-linked log line and the transform completes (owner, 2026-12-22)

### Requirement: Which documents are complaints

The acquire and `data generate` SHALL use one rule for which documents are complaints: a main document whose own or its entry's description starts with an optional `Plaintiff`, `Plaintiff's` or `Plaintiffs'`, an optional ordinal, any of `amended`, `corrected` or `supplemental`, then `complaint`; or an attachment of such an entry whose own description is a complaint label; never a duplicate stub.

#### Scenario: Answer to a complaint

- **WHEN** a document's description is `ANSWER to 1 Complaint with Jury Demand`
- **THEN** it is not a complaint

#### Scenario: Older court without short descriptions

- **WHEN** a document has no short description and its description is `Plaintiff's FIRST AMENDED COMPLAINT against Stephanie Barnes`
- **THEN** it is a complaint

#### Scenario: Attachment

- **WHEN** an attachment's description is `Exhibit A-First Amended Complaint`
- **THEN** it is not a complaint

#### Scenario: Corrected complaint

- **WHEN** a main document's description is `Corrected Complaint`
- **THEN** it is a complaint

### Requirement: The latest complaint

The latest complaint SHALL be, among the documents that count as complaints and whose `plain_text` is not blank, the one with the highest entry number, then an attachment before its main document, then the highest document ID. An entry with no number (a missing or null `entry_number`) SHALL come after every numbered one. When none has text, the same rule SHALL give the latest complaint without text, which `data generate` downloads, or reports as `complaint-no-copy` when it has no PDF.

#### Scenario: Newer complaint without text

- **WHEN** an amended complaint is available but its text is blank, and the original complaint has text
- **THEN** the original complaint is the latest complaint

#### Scenario: Later entry

- **WHEN** two complaints with text are in entries 12 and 14
- **THEN** the one in entry 14 is used

### Requirement: An entry number of the wrong kind makes the answer unreadable

An `entry_number` that is not an integer or a digit string, blank text included, SHALL be a changed shape: the `docket-entries` answer cannot be read (owner, 2026-12-22).

#### Scenario: Blank entry number

- **WHEN** a docket entry's `entry_number` is `""`
- **THEN** the `docket-entries` answer cannot be read, and it gets the forced request of an answer that cannot be read

### Requirement: Spelling of an agency's name

A slash or backslash in a name SHALL be sent as a space. A name with an apostrophe, or with the word "Sheriffs", SHALL be searched with a straight apostrophe, with a curly one and without it, all such places in the name together.

#### Scenario: Stored name without an apostrophe

- **WHEN** the stored name is `Polk County Sheriffs Office`
- **THEN** `Polk County Sheriffs Office`, `Polk County Sheriff's Office` and `Polk County Sheriff’s Office` are searched

### Requirement: Shared searches

Agencies with the same list of names and the same courts SHALL share one search, which SHALL go back to the earliest of their dates. Each agency SHALL get only cases since its own date: the earliest start date of any of its officers, current or former, or 2022-01-01 when none has one.

#### Scenario: Two agencies with different dates

- **WHEN** two agencies share a search, from 2001 and from 2015, and it returns a case filed in 2005
- **THEN** only the agency with the date in 2001 gets the case

### Requirement: Forced requests for answers that cannot be read

An acquire SHALL make at most one forced request of each kind: `docket-entries`, when a returned document is missing or blank in the saved answer or the result is a failure; `parties` and search, when the saved answer cannot be read (owner, 2026-12-21); and `dockets/<id>/`, when the saved answer cannot be read (owner, 2026-12-22).

#### Scenario: Saved docket answer that cannot be read

- **WHEN** the saved `dockets/<id>/` answer of a case does not fit its shape
- **THEN** the docket is asked for once more, skipping the saved answer, and the case fails only when the fresh answer cannot be read either

### Requirement: One request for each case

The complaints, the parties and the docket of a case SHALL be asked for once in an acquire, whatever agencies found it, plus the forced requests of the requirement "Forced requests for answers that cannot be read". The saved file SHALL list the names searched, and SHALL NOT have its county or city.

#### Scenario: Returned document missing from the saved answer

- **WHEN** the search returns a complaint that the saved `docket-entries` answer of its case does not have
- **THEN** the docket entries are asked for once more, skipping the saved answer, and the complaint is chosen from the new answer

#### Scenario: Case found for two agencies

- **WHEN** the searches of Houston Police Department and Harris County Sheriff's Office both return a case
- **THEN** its complaints and parties are asked for once, and both files have the case

### Requirement: A name inside another agency's name does not count

A searched phrase SHALL NOT count where it appears only as part of the stored name, an alternate name or a short form of another agency in the same state. Phrases and names SHALL be compared as whole words.

#### Scenario: South Houston

- **WHEN** a complaint names South Houston Police Department and no other Houston agency
- **THEN** the case is not saved for Houston Police Department

#### Scenario: Alternate name of another agency

- **WHEN** another agency in the state has the alternate name `South Irving PD`, and a complaint names only `South Irving PD`
- **THEN** the case is not saved for Irving Police Department

#### Scenario: Same name

- **WHEN** two agencies in the state have the stored name `Polk County Sheriff's Office`, and a complaint names it
- **THEN** the case is saved for both

#### Scenario: Both named

- **WHEN** a complaint names South Houston Police Department and, elsewhere, Houston Police Department
- **THEN** the case is saved for both

### Requirement: Short forms of an agency's name

The acquire SHALL also search these short forms of the stored name: for "X Police Department", "X Police" and "X PD"; for "X Sheriff's Office", in any of its three spellings, "X Sheriff" and "X Sheriff's Department"; for "X Constable Precinct N", "X Precinct N Constable". Other names have none.

#### Scenario: Short form

- **WHEN** a complaint that CourtListener has says only Irving PD
- **THEN** the acquire saves the case for Irving Police Department

### Requirement: Only a party is linked

The transform SHALL link an officer to a case only when the officer matches one of its parties. It SHALL keep cases of every type.

#### Scenario: Officer only mentioned

- **WHEN** the complaint mentions an officer who is not a party
- **THEN** the case is not linked to that officer
