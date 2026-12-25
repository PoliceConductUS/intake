# ADR 0041: Every Record Resolves to an Officer at an Agency

## Status

Proposed (2026-11-30). Owner's rulings of 2026-11-30: "officer or nothing will
always be the case", and a state, agency and officer-name match is enough to
link without a person checking it.

## Context

The rule "every record points to a specific officer at an agency, or it is not
added" was cited by ADRs 0029, 0030 and 0037 as the project rule, but no ADR
recorded it. Without a written rule, work kept adding records with no officer:

- The `agency_arrest_profile` table (migration `20261006000000`) holds Irving
  arrest totals for each agency, including bookings that match no officer.
- The Fatal Force branch (`feat/ins-81-wapo-fatal-force-source`, PR #82) adds
  fatal-shooting records with no officer link and a null `agency_id`
  (`transform.ts:95` on that branch). The Post's data names no officers.

Officer links are made two ways today:

- `resolvePersonnel`, a method of the transform data context
  (`src/cli/transform/personnel-resolver.ts`), scopes by the agency's source ID
  and matches the name by decision 3. CourtListener, Clearinghouse, submissions,
  PSV, YouTube and Irving arrests use it. `resolveAgency`, in the same file,
  matches the agency name, and the state when the caller gives one, and returns
  null when more than one agency matches.
- `com/serpapi/landing-page-search` matches names in article text with its own
  matcher: `bodyNameMatcher` in `sources/lib/news.ts`, used directly and through
  `sources/lib/personnel-names.ts`.

## Decision

**1. Officer or nothing.** Intake keeps a record only when it resolves to one
`agency_personnel` row (officer@agency). The only records not attached to an
officer are the roster itself (agencies, federal agencies, licensing
authorities, license types, agency phone numbers, personnel, assignments,
licenses), the place hierarchy (location paths, their aliases and geometry),
and annotations. These exist so officer records have somewhere to attach; an
agency is never the subject of a record of its own.

**2. A record that does not resolve is left out with a reason.** It is
accounted for under ADR 0042 and is never stored at agency level instead.

**3. One matching rule.** A name in a source becomes an officer link when the
state, the agency and the officer's name match an officer by the rules below.
Every source except the daily news search resolves officers through
`resolvePersonnel`. A source that has only an agency's name resolves it through
`resolveAgency`, scoped by state when the source gives one. The daily news
search has its own matcher, for now. No person checks a link before it is made.
The owner can leave one out afterwards with `data exclude`. The matcher is
`src/shared/names`:

- The first, middle and last names must each fit. Two names fit when one of them,
  as written, is a variant of the other: a short form (Bob for Robert), an
  initial, or a middle name left out. Spaces in a last name do not count
  ("McCann" fits "Mc Cann"). Two different suffixes (Jr, Sr, I to V) do
  not fit.
- An officer whose agency_personnel row at the agency started after the record's date cannot
  match. An agency_personnel row with no start date can. For the date a case was filed, an agency_personnel row that
  ended more than the state's filing period before it cannot match either. With
  several agency_personnel rows, the link goes to the agency_personnel row in range that started last by that date;
  among agency_personnel rows that started the same day, the Peace Officer agency_personnel row, then a title other
  than Jailer or Telecommunications Operator, then the first by ID.
- When a record gives more than one agency, each is tried, and the person is
  matched only when officers fit at one agency and no other. A CourtListener
  case found in the searches of several agencies gives only the agencies it
  names as a party (owner, 2026-12-24).
- AI is asked who a text names when the text is more than a plain name. It sees
  only the text. The names it returns are matched by the same rules. A name or
  no-person answer is saved, so the text is not asked about again. When AI is
  unsure, or cannot be reached, nothing is linked and the next `data transform`
  asks again, unless another person in the same text matched: then the result
  list, reasons included, is saved and final. For `org/policeconduct/submissions`, either case stops the
  transform: either names the submission (owner, 2026-12-22); the "AI answers unknown" stop also names the entry's position (owner, 2026-12-22), and the "AI cannot be reached" stop names it too (the design's choice). An answer that does not
  fit the schema stops the run for every source (owner, 2026-12-22).
- Each match is saved, under the record and the text, as each person's
  result: a link, or the reason (owner, 2026-12-22) and, when known, the name (the design's choice). A later `data transform`, a reset too, looks
  it up first and links the same officers, even when the officers in the
  database have changed: once a text is matched, the saved match is used as is
  and never checked again, with no officer lookup and no AI call (key and
  reuse: owner, 2026-12-20). Only a text with no saved match is read and
  matched. A text where nobody matched saves nothing (owner, 2026-12-21).

**4. Several officers fit: the first in a set order is linked.** When the name
matches more than one officer at the agency, the officer with the closest name
fit is linked; among equal fits, the longest service at the agency by the
record's date (the earliest start at the agency; no start date sorts last), then
the first agency_personnel row by ID (order: owner, 2026-12-20; how service is
measured: owner accepted, 2026-12-21). When the agency name matches no agency,
or more than one in the state, nothing is linked and the row is left out as an
agency that does not resolve; the Irving arrests transform and the
submissions transform throw instead (submissions: owner, 2026-12-22). For
submissions this covers both a department that matches no agency and one that
matches more than one, since officer matching on a submission stops on
ambiguous data (owner, 2026-12-22).

**5. The officer link is the only fact.** Article, video and submitter text
stays an attributed claim. The website shows the passage that names the
officer.

## Consequences

- The `agency_arrest_profile` table and the code that fills it are removed. The
  arrest records for each officer (ADR 0032) stay. This changes published data and
  needs an OpenSpec change.
- PR #82 (Fatal Force) has no records to keep and should be closed.
- A report whose named officer does not resolve is not published. ADR 0029 §5
  already holds it.
- `resolveAgency` takes the state, but `sources/gov/irvingtx/arrests/transform.ts`
  and `sources/org/policeconduct/submissions/transform.ts` do not pass it. For
  those two sources, a name shared by agencies in two states resolves to nothing.
- The daily news search (`com/serpapi/landing-page-search`) keeps its own
  matcher, `bodyNameMatcher` (used directly and through
  `sources/lib/personnel-names.ts`), for now. Moving it to the shared one is a later
  change (owner, 2026-12-20).
- `emit` for a kind that names an officer takes the agency personnel reference
  that only `resolvePersonnel` returns (ADR 0044).

## Alternatives Considered

- **Agency-level records when no officer is named.** Rejected by the owner: a
  record that does not name an officer does not tell a resident anything about
  that officer.
- **A person approves machine-made links.** Rejected: intake runs with no staff.
  The matching rule is the approval.
