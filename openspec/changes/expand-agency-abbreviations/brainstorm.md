## Design Summary

Intake writes agency names with their abbreviations spelled out, so a reader sees "Harris County Constable Precinct 4" instead of "Harris Co. Const. PCT. 4". The rule lives in the one function every agency import and personnel match already uses, `case-normalization.ts:expandAgencyAbbreviations`. Slugs never change: an existing agency keeps its established slug when its name changes.

The problem surfaced through Johnson v. Ferguson (S.D. Tex. 4:26-cv-05638). The CourtListener acquire picks an agency's second search name from its name: the county when the name contains "county", "sheriff" or "parish", else "City of <place>". "Harris Co. Const. PCT. 4" has no "county", so it was searched as "City of Spring", which returned 13 unrelated dockets and not Johnson. The docket was found only through other agencies' searches, and its two officers, who work for the constable's office, matched none of those agencies' personnel.

## Alternatives Considered

### Option A: Treat "Co." as "county" only in the CourtListener acquire

- **Approach**: change `acquire.ts:partyNames` to look for "Co." as well as "county".
- **Pros**: smallest code change; only CourtListener searches change.
- **Cons**: the stored names stay abbreviated on every page; every other consumer of the name (YouTube and Clearinghouse acquires, personnel matching, the site) keeps its own guesswork.
- **Why not**: the owner's rule is that intake standardizes agency names; this patches one consumer.

### Option B: Correct each abbreviated name with a property correction

- **Approach**: one `PropertyCorrection` per agency.
- **Pros**: no code change; each name is reviewed.
- **Cons**: about 1,300 hand-written records; new agencies from the next TCOLE workbook arrive abbreviated again.
- **Why not**: a fixed set of abbreviations has one rule; per-record corrections drift.

### Option C: Expand abbreviations in intake's agency-name rule

- **Approach**: extend `expandAgencyAbbreviations` with a word table and context rules; every agency name intake resolves goes through it.
- **Pros**: one rule for every source, page and consumer; new agencies arrive expanded.
- **Cons**: about 1,295 names change at once; the word table needs review.

## Agreed Approach

Option C: extend `expandAgencyAbbreviations` with a word table and three context rules, applied to every agency name intake resolves. Owner approval to write this proposal: 2026-12-19 ("yes, one of the invariants is that the slug cannot change even if the name changes").

## Key Decisions

- The established slug is kept. `agency-personnel-resolvers.ts:slugResolver` already returns the database or cached slug for an existing agency; the change adds a test and a spec scenario for a name that changes only by expansion.
- Ambiguous abbreviations expand only in a context that settles them ("Comm.", "Tech."); "St." and "No." stay, because they are how those names are spelled ("St. Paul", "Water District No. 1").
- Acronyms (I.S.D., S.D., U.S., DPS) stay, except CSCD, which is spelled out (owner, 2026-12-19).

## Open Questions

- The owner approves or changes the word table in `design.md`.
- `design.md` "Open Questions" lists what was found while checking for shared names: two Bulverde records (no change needed), federal agencies from Oregon without a parent, and two misplaced TCOLE agencies.
