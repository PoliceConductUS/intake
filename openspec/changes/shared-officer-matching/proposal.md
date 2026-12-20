## Why

Six sources link records to officers through `resolvePersonnel`, but each prepares the name its own way, and news search has its own matcher. The shared matcher misses common forms: "Sgt. Steve Hall", "Bob Smith" and "Jeffrey Wayne Cotton" do not match Steven Hall, Robert Smith and Jeffrey W. Cotton. Only CourtListener leaves out officers whose job started after the record's date.

## What Changes

- `resolvePersonnel` takes the agency, the text that names a person, and the record's date. All matching rules are inside it. A source has none of its own.
- It makes the variants of the officer's name and of the person's name in the text. They match when the longest form of either one is among the variants of the other.
- Ranks and standard wording are left out. When that does not give a match, AI reads the text and returns the person's name, and intake compares it.
- A clear AI answer, a name or not a name, is saved by the text it was asked about and is not asked again. Anything else is not saved.
- The date is required. A source with no date says so.
- `com/serpapi/landing-page-search` uses `resolvePersonnel`; `bodyNameMatcher` and `personnelSearchNames` are removed.
- The similarity score and its 0.85 limit are removed.

## Capabilities

### New Capabilities

- `officer-matching`: how the text of any source becomes a link to an officer.

### Modified Capabilities

- `civil-party-names`: its two requirements are replaced by `officer-matching`.

## Impact

- Code: `src/cli/transform/personnel-resolver.ts`, `src/cli/import/artifacts/name-similarity.ts`, `sources/lib/{civil-defendants,news,personnel-names}.ts`, and the transform of each source that links officers.
- Data: links of every source can change. Each source's links before and after are compared and shown to the owner before anything is loaded.
- ADR 0041 records the rule.
