## Context

CourtListener can search the text only of documents that someone has bought and shared. On 2026-12-19, 70 cases matched by the present search were looked for by agency name and officer last name: 31 were found with the exact agency name, 13 more with other forms of the agency name, 19 were not found although they have free documents, and 7 have none.

Cases that a text search for the agency's stored name returned in the state's federal courts, on 2026-12-19: Texas Department of Public Safety 2,318, Houston Police Department 1,732, Irving Police Department 107, Selma Police Department 3. A page holds 20 cases, so these need from 1 to 116 requests each.

ADR 0047, "How CourtListener is searched until that change is built", shows which city or county name the present search uses for each kind of agency.

## Decisions

1. **Agency name only.** Officer names are not in the search, so an unusual spelling of an officer's name cannot hide a case.
2. **Names searched.** The stored name, its alternate names, and these forms:

   | Stored name                        | Also searched                                             |
   | ---------------------------------- | --------------------------------------------------------- |
   | Irving Police Department           | Irving Police, Irving PD                                  |
   | Harris County Sheriff's Office     | Harris County Sheriff, Harris County Sheriff's Department |
   | Harris County Constable Precinct 4 | Harris County Precinct 4 Constable                        |
   | Any other name                     | Nothing more                                              |
   - Each is an exact phrase, in quotation marks. The names of one agency go in one search, joined by `OR`: one search of the text (`q`) and one of the parties (`party_name`).
   - A slash or backslash in a name is sent as a space, as today, because CourtListener fails on it.
   - The rows for "X Sheriff's Office" are for "X Sheriffs Office" too, and for a curly apostrophe. 11 stored names have no apostrophe.
   - A name with "Sheriff's" or "Sheriffs", or another word with an apostrophe, is sent in three spellings: "Sheriff's", "Sheriff’s" and "Sheriffs". All such places in a name change together, so such a name gives three phrases, however many such words it has. CourtListener treats them as different. On 2026-12-19, for Harris County Sheriff's Office in one court, the text search found 164, 378 and 142 cases, and the party search 150, 1 and 24.
   - The names are sorted, each once, so that the same search is never sent twice. Agencies with the same list of names and the same courts share a search, which goes back as far as the earliest of their dates; each agency keeps only the cases since its own date and cases with no filing date.

3. **State.** The search is limited to the federal district courts and circuit court of the agency's state (`STATE_COURTS`). The state's name and the county are not searched.
4. **Any document.** The agency can be named in any document of the case that CourtListener has, not only the complaint.
5. **Dates.** As in `courtlistener-look-back`: from the earliest start date of the agency's current officers, or 2022-01-01 when there is none.
6. **Parties.** Each case comes with its parties. Checked on 2026-12-19: for 57 cases, in the first page of a text search for three agencies, the number of parties was the same as in the saved party search (the largest had 14 parties). The comment in `acquire.ts` that only `party_name` returns every party is about a `q=party:(...)` search; task 1.3 corrects it. Plaintiffs and defendants both count (ADR 0047). An officer who is only mentioned in a document is not linked.

7. **Agency as a party.** The parties are searched for the same names too, with the `party_name` filter, in the same form and courts. Checked on 2026-12-19: the filter takes quoted names joined by `OR`. Names are compared with `nameWords` and `hasWords` of `src/shared/names/`: capitals, accents, punctuation and repeated spaces do not count, a slash is a space, and "Sheriff's" is the same as "Sheriffs". "Sheriff" and "Sheriffs" are the same too, for every agency; `acquire.ts` adds that step, because the officer matcher also uses `nameWords`. Any one of the names is enough. The `party_name` filter also returns cases whose words are in different parties, so a case is kept only when one party has the whole name, as whole words. This finds cases with no shared document.
8. **Saved once.** A case found by both searches is saved once. The saved file lists the names searched in `agency.names`, in place of the county and city, so that the links from cases where no party names the agency can be shown on their own (task 2.2).

## Alternatives

- Keep the city and county party searches, with the check that one party has the whole name: dropped by the owner, who wants no link from a case that never names the agency. Task 2.2 counts the lost links.

- Search the parties only, and keep a case when one party has the whole name: misses cases that name only the city or the officer as a party.
- Search the text only: misses cases with no shared document.

## Replaces

Decision 4 of `agency-alternate-names`, which left alternate names out of the search: on 2026-12-19, for 90 agencies, the party search found no more cases by the sources' own spellings of the names. Abbreviated spellings ("Dept.", "Co.") added 3 cases that name an agency's officers to the 186 found by the stored name. That test is not about the short forms in decision 2. The text search was measured for all forms together (13 more of 70 cases), not for each; task 2.1 records each.

## Risks / Trade-offs

- The measured search, which also asked for the officer's last name, did not find 26 of the 70 cases in the sample: 7 have no free document, and 19 have one. The new search leaves the officer's name out and can find more of them. The party search should find those where the agency is a party by one of its names. The rest lose their links at the reset. Task 2.2 shows them to the owner before that.
- More cases also means more parties who are not officers but have an officer's name, such as a prisoner whose papers name the agency. Their number is not known. Task 2.2 shows the owner, on their own, the links from cases where no party names the agency.
- A very short alternate name, such as "DPS", can return many cases of other agencies. Task 2.1 counts the cases each form adds and shows them to the owner before the full acquire.
- Agencies of the same name in one state return the same cases. A short form can be part of another agency's name: "Houston Police" is in "South Houston Police Department".
- Each new case with a linked officer needs at least one more CourtListener request in `data generate`, and one Claude call to summarize its complaint when CourtListener has it free, on the same subscription that reads the names. Task 2.2 counts these cases.
- The search has not been run for every agency; the number of requests is not known.
