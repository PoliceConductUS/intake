## ADDED Requirements

### Requirement: Cases are found by the agency's name in their text or parties

The CourtListener acquire SHALL search the text of cases for the agency's stored name, its alternate names and its short forms, each as an exact phrase, limited to the federal courts of the agency's state. It SHALL also search the parties for the same names in the same courts, and SHALL keep a case found that way only when one party has the whole name. It SHALL NOT search for the agency's city or county alone, or for officer names.

#### Scenario: Alternate name

- **WHEN** a complaint names the agency only by an alternate name that the database has for it
- **THEN** the case is found by the text search and saved

#### Scenario: City is a party and the agency is in the complaint

- **WHEN** a case names City of Irving as a party and a complaint that CourtListener has says Irving Police Department
- **THEN** the acquire saves the case for Irving Police Department

#### Scenario: Words spread over several parties

- **WHEN** a case has the parties `Coal City Cob Company, Inc.` and a person whose last name is Laredo, and no document names Laredo Police Department
- **THEN** the acquire does not save the case for Laredo Police Department

#### Scenario: Agency is a party and no document is shared

- **WHEN** a case has the party `Irving Police Department` and CourtListener has none of its documents
- **THEN** the acquire saves the case for Irving Police Department

### Requirement: Spelling of an agency's name

A slash or backslash in a name SHALL be sent as a space. A name with an apostrophe, or with the word "Sheriffs", SHALL be searched with a straight apostrophe, with a curly one and without it, all such places in the name together. When a party is compared with a name, capitals, accents, punctuation and repeated spaces SHALL NOT count, and "Sheriff", "Sheriffs" and "Sheriff's" SHALL be the same.

#### Scenario: Stored name without an apostrophe

- **WHEN** the stored name is `Polk County Sheriffs Office`
- **THEN** `Polk County Sheriff's Office`, `Polk County Sheriff` and `Polk County Sheriff's Department` are searched too

#### Scenario: Party written without an apostrophe

- **WHEN** a case with no shared document has the party `HARRIS COUNTY SHERIFFS OFFICE`
- **THEN** the acquire saves the case for Harris County Sheriff's Office

### Requirement: Shared searches

Agencies with the same list of names and the same courts SHALL share one search, which SHALL go back to the earliest of their dates. Each agency SHALL get only cases since its own date, as the `courtlistener-docket-search` spec of `courtlistener-look-back` sets it, and cases with no filing date, and a case found by both searches SHALL be saved once. The saved file SHALL list the names searched for the agency, and SHALL NOT have its county or city.

#### Scenario: Two agencies with different dates

- **WHEN** two agencies share a search, from 2001 and from 2015, and it returns a case filed in 2005
- **THEN** only the agency with the date in 2001 gets the case

### Requirement: Short forms of an agency's name

The acquire SHALL also search these short forms of the stored name: for "X Police Department", "X Police" and "X PD"; for "X Sheriff's Office", with or without its apostrophe, "X Sheriff" and "X Sheriff's Department"; for "X Constable Precinct N", "X Precinct N Constable". Other names have none.

#### Scenario: Short form

- **WHEN** a complaint that CourtListener has says only Irving PD
- **THEN** the acquire saves the case for Irving Police Department

### Requirement: Only a party is linked

The transform SHALL link an officer to a case only when the officer matches one of its parties. It SHALL keep cases of every type.

#### Scenario: Officer only mentioned

- **WHEN** a document of a case mentions an officer who is not a party
- **THEN** the case is not linked to that officer
