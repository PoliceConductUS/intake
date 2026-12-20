## Context

CourtListener can search the text only of documents that someone has bought and shared. On 2026-12-19, 70 cases matched by the present search were looked for by agency name and officer last name: 31 were found with the exact agency name, 13 more with variants, 19 were not found although they have free documents, and 7 have none.

Cases that name the agency: Texas Department of Public Safety 2,318, Houston Police Department 1,732, Irving Police Department 107, Selma Police Department 3. A page holds 20 cases.

## Decisions

1. **Agency name only.** Officer names are not in the search, so an unusual spelling cannot hide a case.
2. **Variants.** The stored name, its alternate names, and usual forms: "Irving Police", "Irving PD"; "Harris County Sheriff", "Harris County Sheriff's Department", "Harris County Deputies".
3. **State.** The search is limited to the federal district courts and circuit court of the agency's state (`STATE_COURTS`). The state's name and the county are not searched.
4. **Any document.** The agency can be named in any free document of the case, not only the complaint.
5. **Dates.** As in `courtlistener-look-back`.
6. **Parties.** Each case comes with its parties. Both sides count (ADR 0047). An officer who is only mentioned in a document is not linked.

## Risks / Trade-offs

- A case with no free documents is not found: 7 of the 70 in the sample. It is found by a later search when someone shares a document.
- Agencies of the same name in one state return the same cases.
- The search has not been run for every agency; the number of requests is not known.
