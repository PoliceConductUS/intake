## ADDED Requirements

### Requirement: Cases are found by the agency's name in their text

The CourtListener acquire SHALL search the text of cases for the agency's name and its variants, limited to the federal courts of the agency's state. It SHALL NOT search for the agency's city or county alone, or for officer names.

#### Scenario: City is a party and the agency is in the complaint

- **WHEN** a case names City of Irving as a party and its complaint says Irving Police Department
- **THEN** the search for Irving Police Department returns the case

#### Scenario: Words spread over several parties

- **WHEN** a case has the parties `Coal City Cob Company, Inc.` and a person whose last name is Laredo, and no document names Laredo Police Department
- **THEN** the search for Laredo Police Department does not return the case

### Requirement: Only a party is linked

The transform SHALL link an officer to a case only when the officer matches one of its parties. It SHALL keep cases of every type.

#### Scenario: Officer only mentioned

- **WHEN** a document of a case mentions an officer who is not a party
- **THEN** the case is not linked to that officer
