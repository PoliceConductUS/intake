## Design Summary

The approved design is in the website repository
`PoliceConductUS/policeconduct.org`, branch `ddl-openspec`, commit `97f2195`,
file `openspec/changes/publish-from-selected-agencies/brainstorm.md`. The
product owner approved it on 2026-12-05. This change carries its **[intake]**
parts; the website carries the rest in its own change of the same name.

## Alternatives Considered

Recorded in the approved design, section "Approaches": select at import
(today), select in the website, and select at refresh in intake (chosen); and
five ways to decide edge direction, of which distance to the roots with table
roles in `meta.catalog` and an approved graph in the database was chosen.

## Agreed Approach

Intake imports every valid record. Each refresh selects agencies by
`selected_agency(as_of)` and publishes the rows reached from them along the
approved foreign-key graph; `page_path` lists every page URL as `published`
or `aged_out`.

## Key Decisions

See the approved design, sections "Decided by the product owner" and "Calls
made in writing this up", both approved 2026-12-05.

## Open Questions

None.
