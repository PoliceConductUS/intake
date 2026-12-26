# What intake is for

Intake loads public records about police officers into the database that
[policeconduct.org](https://policeconduct.org) is built from. The Institute for
Police Conduct, Inc. runs it as a zero-human company: no person reviews or
approves records before they are loaded, except submissions: a submission is
published only with a status a person set, and ambiguous submission officer
matching stops for a person to resolve (owner, 2026-12-22). Every decision a person would make is a
rule in code. Every correction, and every record the owner leaves out with
`data exclude`, is workspace data written through the CLI.

## The one purpose

**Connect conduct to the officer responsible for it, so no officer has anywhere
to hide.** A record that does not name an officer at an agency does not help a
resident judge that officer, so intake does not keep it (ADR 0041).

Intake serves that purpose by:

1. Building the roster: agencies, officers, assignments (officer@agency) and
   licenses, from state licensing authorities.
2. Attaching conduct to roster entries: discipline and license actions, civil
   cases, reports from the public, arrest profiles and coverage links (news,
   video).
3. Keeping every record traceable to the source row it came from, and every
   problem with a record visible as an annotation.

The website's other goals are not intake's concern unless they need a record
that resolves to an officer.

## Who reads the result

- **Residents** who dealt with an officer and want to know that officer's
  record, or want to add their own account.
- **Partner organizations** (academic, legal, media, nonprofit) who use the
  same pages.

Nobody reads intake's output directly. The website reads the published
database.

## What intake produces

| Record                                                | Ties to an officer through                                                                                                                  |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Agency, location path                                 | The roster and the place hierarchy that every officer record hangs from.                                                                    |
| Personnel, agency personnel (officer@agency), license | The roster itself.                                                                                                                          |
| Discipline                                            | `discipline_agency_personnel`: the officer@agency disciplined.                                                                              |
| License action                                        | The license of the officer.                                                                                                                 |
| Civil case                                            | `civil_case_personnel`: each officer named in the case, on either side (ADR 0047).                                                          |
| Report                                                | `review_personnel`: the officer the submitter named, resolved to agency personnel.                                                          |
| Coverage link                                         | `coverage_link_agency_personnel`: the officer the article or video names.                                                                   |
| Arrest profile                                        | The arresting officer. The Irving source's arrest total for each agency includes bookings with no officer; ADR 0041 decides to remove them. |
| Annotation                                            | The record it describes, or the licensing authority for a source row that could not be built.                                               |

Supporting records (roster details such as phone numbers and license types,
place aliases and geometry, coverage homepage placements, case and report
links) attach to one of the records above.

## Rules

Each rule names the document that records it. ADRs explain why. `AGENTS.md` states
the working rules for agents.

1. Every record resolves to a specific officer at an agency, or intake does not
   keep it. The roster itself, location paths and annotations are the only
   records not attached to an officer. (ADR 0041)
2. A name becomes an officer link when the state, agency and officer name match
   an officer. When several fit, the first in a set order is linked. No person
   checks the link before it is made; the owner can leave one out afterwards
   with `data exclude`. (ADR 0041)
3. Discipline is never a filter. Disciplined officers are the most important
   records intake holds.
4. Every source row is accounted for: built, reported as an annotation, or left
   out with a stated reason. Nothing is skipped silently. (ADR 0042)
5. A problem with an optional field imports the record with an annotation. Only
   a record that cannot be built is left out, and its annotation goes on the
   licensing authority. (ADR 0042)
6. Fail loudly. No fallbacks, no guessing, no backward compatibility. (ADR 0042)
7. Every ID is a cuid2 that only root intake assigns, and it never changes
   after a one-time move off today's natural-key IDs. An ID that arrives with a
   source record is a source ID, never the record's ID. (ADR 0043)
8. One write path: every record reaches the database as an envelope in the
   mutation chain, and the website gets data only from the published database.
   (ADR 0046)
9. Migrations and intake code use only plain PostgreSQL, with no
   Supabase-specific schema, role, function or extension. (ADR 0046)
10. A source is a module that follows one contract; it gets no special case.
    (ADR 0044)
11. Submitter prose is stored verbatim. The AI gate decides publish or hold and
    never rewrites; a submission is published only with a status a person set.
    (ADR 0030)
12. Personal data of submitters and arrestees never persists. (ADR 0029,
    ADR 0030, ADR 0032)
13. Third-party content (news, video, a submitter's account) is an attributed
    claim. Only the officer link is stated as fact.
14. Intake writes the wording of every annotation. The website shows it and
    does not interpret data.
15. Public titles are for readers, with no workflow or provenance prefix.
16. An agency's coordinates are the point of its own address, never a place
    centroid.
17. API keys come only from Parameter Store, `/policeconduct/secrets/<NAME>`.
18. Publishing the database to the website is one deliberate step: an
    immutable dump and a `latest.yaml` pointer. It is decided but not built.
    (ADR 0046)

## Where to look

- Accepted behavior: `openspec/specs/*/spec.md`.
- Decisions and their reasons: `docs/adr/`.
- How to add a source: `docs/source-producer-guide.md`.
