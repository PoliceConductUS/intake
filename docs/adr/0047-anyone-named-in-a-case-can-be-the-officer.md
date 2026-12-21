# ADR 0047: Anyone Named in a Case Can Be the Officer

## Status

Proposed (2026-12-19). It writes down how CourtListener cases are linked to
officers today. Owner's rulings it rests on:

- 2026-11-30 (ADR 0041): a state, agency and officer-name match is enough to
  link, without a person checking it.
- 2026-12-19: no link when the officer's agency_personnel row started after the case was filed.
- 2026-12-19: an officer is never looked up by name without the agency.
- 2026-12-19: cases of every type are included.
- 2026-12-19: cases are found by the agency's name in their text, not by its city
  or county, and only officers listed as parties are linked. Built in
  `openspec/changes/courtlistener-agency-search` (decision 5).
- 2026-12-20: a case is kept for an agency only when its complaint names the
  agency.

## Context

A CourtListener search result lists the names of the people in a case. Intake
stores those names with no record of who is suing and who is being sued. The
rule that both sides count was only in a comment in
`sources/com/courtlistener/www/api/acquire.ts` and the source's description.
`docs/product.md` said the opposite: "each defendant officer".

Officers do sue their own agencies. Measured on 2026-12-19, in the database
before its rebuild: 14 stored links with a complaint summary join a case to an
officer who has the name of the person suing. In 13, the complaint is by that
officer, about their own agency_personnel row. In one, _Walker v. FBI_ (6:23-cv-01049), nothing
in the summary says the person suing worked for the FBI.

### How CourtListener was searched before `courtlistener-agency-search`

No search uses an officer's name. Each agency with officers is searched by the
names of the agency and its city or county (`acquire.ts:partyNames`, now removed):

| Agency                                                     | Names searched                                                     |
| ---------------------------------------------------------- | ------------------------------------------------------------------ |
| Name has "County", "Sheriff" or "Parish"                   | The agency name, and its county, such as `Harris County`           |
| Any other agency with a place, such as a police department | The agency name, and `City of` its place, such as `City of Laredo` |
| Any other agency with a county and no place                | The agency name, and its county                                    |

- **State.** Every search is limited to the federal courts of the agency's state
  (`STATE_COURTS`): its district courts and its circuit court of appeals. Texas is
  `txed`, `txnd`, `txsd`, `txwd` and `ca5`. The circuit court also hears cases
  from other states. State courts are not searched.
- **State agencies** follow the same table: Texas Department of Public Safety is
  searched with `City of` the city where it is located.
- **Dates.** An agency is searched back to the earliest start date of its Current
  officers, or to 2022-01-01 when it has none.
- **Shared names.** Agencies of one city or county share one search.

The people in each case that comes back are then compared with the officers of
that agency only.

**CourtListener matches words, not names.** It returns a case when the searched
words appear anywhere among its parties, even in different parties. _Munoz v.
Intercontinental Terminals_ came back for `City of Laredo`, `City of Dallas` and
many other cities, but names none of them: "City" is from "Coal City Cob Company,
Inc." and the rest from the names of other people. In the matching of 2026-12-19,
243 of 4,470 links are to cases where no single party has all the words of a
searched name.

## Decision

1. **Both sides count.** Every person named in a CourtListener case is compared
   with the officers of the agency the case was found for, whether they are
   suing or being sued.
2. **A link needs three things:** the agency, the officer's name under the
   matching rules of `resolvePersonnel`, and an agency_personnel row whose range holds the filing
   date: from the agency_personnel row's start to its end plus the state filing period. An
   officer with no recorded start date can match.
3. **A link says only that the names match.** It does not say the officer was
   sued or did anything wrong.
4. **Clearinghouse compares defendants only.** Its records say who is being
   sued.
5. **A case is found by its complaint.** Each agency is searched by its stored
   name, its alternate names and the short forms of its stored name, in the text
   of complaint documents in the federal district courts of its state. Circuit
   courts are not searched. A case is kept for the agency only when its latest
   complaint with text is among the documents that search returned, and a name
   found only inside another agency's name in the same state does not count. The
   city and county are not searched. The parties of a kept case are every party
   of the docket, not only those in the caption.

## Consequences

- Lawsuits by officers against their own agency are kept.
- A person who shares a name with an officer of the agency is linked to that
  officer. The more people a case names, the more often this happens. In the
  matching of 2026-12-19, _Munoz v. Intercontinental Terminals_ (4:19-cv-01460),
  a case with 2,074 names, matched 83 officers. Those links are not in the
  database that was measured above; the rebuild adds them.

## Alternatives considered

- **Defendants only.** It drops the 13 correct links above, and needs each
  person's side of the case, which intake does not store.
- **Leave out cases with very many names.** _Jackson v. City of San Antonio_
  (5:03-cv-00049) matched 112 officers, all of one department, and is an overtime
  claim. The number of names does not show which links are wrong.
