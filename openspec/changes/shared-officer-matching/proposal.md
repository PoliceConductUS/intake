## Why

Six sources (CourtListener, Clearinghouse, submissions, the Police Sexual Violence Project (PSV), YouTube and Irving arrests) link records to officers through `resolvePersonnel`, but three of them (CourtListener, Clearinghouse and YouTube) first drop texts that do not look like a person's name. The shared matcher misses common forms: "Sgt. Steve Hall" and "Bob Smith" do not match Steven Hall and Robert Smith. Only CourtListener leaves out officers whose agency_personnel row started after the record's date.

## What Changes

- `resolvePersonnel` takes the record, the agencies to look in, the text that names a person, and the record's date with whether it is a filing date. All matching rules are in the matcher it calls. A source has none of its own.
- It makes the variants of the officer's name and of the person's name in the text. They match when the first, middle and last names each fit: either side, as written, is a variant of the other, with a stricter rule when only one name has a middle name (design decision 6).
- Ranks and standard wording, such as "individually" or "official capacity", are left out. When an officer of the agency could fit (a candidate, design decision 3) and the text is not just a name that matches one (a plain name, decision 4), AI reads the text and returns the name of each person in it, and intake compares them.
- A clear AI answer, a name or not a name, is saved by the text it was asked about, and that source does not ask about it again until the prompt or the effort changes. Anything else is not saved as an answer, and the next run asks again.
- The date is required. A source with no date says so.
- An officer can match a court case filed from the start of the agency_personnel row until the end of the agency_personnel row plus the state's filing period (owner, 2026-12-20).
- When several officers fit a person, the closest name fit is linked, then the longest service, then the first by ID. When a source gives several agencies, an officer is linked only when officers fit at one of them and no other; a CourtListener case found for several agencies gives only the agencies it names as a party; when no officer is linked it is left out with no data annotation, and its names are tried again on each run (owner, 2026-12-24). A match is saved and not made again (owner, 2026-12-20).
- `data transform` can read an older acquisition, so that the links of every acquisition can be shown to the owner before a reset loads them. The option does not change which acquisition is the latest.
- A link the owner does not want can be left out with the source's `excluded.yaml`, which today works only when a licensing authority (the state body that licenses officers, on whose page the exclusion is shown) can hold it.
- The similarity score and its 0.85 limit are removed.
- A submission's officer matching stops on ambiguous data for a person to resolve: two entries at one agency that read as one text (the same `textKey`, which replaced the exact-text compare of ruling 53; owner, 2026-12-22), two entries that link one officer, one entry whose two names link one officer, two entries that link two agency_personnel rows of one person (owner, 2026-12-22), an entry AI is unsure of, AI not reached, and a department that is not found. Each entry's saved match is keyed by the submission ID and the entry's agency ID (`submissionId|agencyId`): the design's choice from the owner's answer that each entry is matched against its own department (2026-12-22).
- Source response shapes are checked with zod; a changed shape never fails silently (owner, 2026-12-22).
- Not changed: the daily news search, which keeps its own matcher.

## Capabilities

### New Capabilities

- `officer-matching`: how the text of any source becomes a link to an officer.

### Modified Capabilities

- `civil-party-names`: retired. `officer-matching` replaces its two requirements.
- `config-driven-source-import`: a transform can ask AI for the names in a text, `data transform` can read an older acquisition, and the same input can be imported again.
- `source-exclusions`: a record can be excluded when no licensing authority can hold the exclusion; it is then only logged.
- `artifacts-database-import`: the rule against importing the same input again is removed, with its check, which refuses nothing today.

## Impact

- Saved matches: `src/cli/transform/personnel-resolver.ts` and `createTransformDataContext`.
- Code: `src/shared/names/`, `src/cli/transform/{personnel-resolver,source-transform,index}.ts`, `src/cli/transform/exclusion-annotations.ts`, `src/cli/service-clients.ts`, `src/cli/data/{index,source-pipeline}.ts` and `src/cli/state/transform-completion.ts` (`data transform --acquisition`), `test/architecture.test.ts`, `src/cli/import/artifacts/{config,existing-import}.ts` (the check for a second import deleted), `src/cli/import/artifacts/name-similarity.ts` (deleted), `sources/lib/civil-defendants.ts`, `sources/org/psvproject/arrest-tracker/read-articles.ts`, and the transform of each source that links officers.
- No migration and no new generated types. The site shows the stored message of a finding (a note about a problem with a record); it does not read the codes. New links reach the site with its next release.
- Data: links of every source can change. Each source's links before and after are compared and shown to the owner before the reset. One exception: when AI could not read a text before, but can during the reset, a link from it is shown to the owner after the reset, before a release. The owner sees the list of those texts before.
- Data: intake does not delete links, so links that no longer match leave the database only with a reset.
- ADR 0041 and `docs/product.md` record the rule, and that the owner can leave a link out. ADRs 0037 and 0041 no longer describe the old score. ADR 0045 gets the workspace's `backup/command/`. ADR 0002 no longer refuses a second import. ADR 0022 no longer calls the matching fuzzy. ADR 0040 notes that only the public record of an exclusion needs a licensing authority. ADR 0023 records the new input, result and matching rule. ADRs 0023, 0030, 0032, 0036, 0037, 0039 and 0044 record that a transform can ask AI (design decision 17).
