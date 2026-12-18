# Brainstorm

## Outcome

A reader sees, on the record itself, a short label that the record's source put there: "Adverse Action" on a Texas licensing Administrative Hold, and "Started 214 days before license granted" on an assignment that began well before the person's license. The source decides which records get which labels. The website shows the stored labels and decides nothing.

## What the owner found

On the `pr-58` preview, John Wolter's Texas licensing timeline shows "Administrative Hold" with no emphasis. Website commit `84c5cec` (2026-11-22) removed the site's own word list that marked actions as adverse, because the website must not decide content. The replacement in `supply-site-display-data` (tasks 3.1-3.3: central `license_action_type` and `license_action_text` tables) was never built.

The owner also asked whether an officer can work before being licensed. The data has 38,162 assignments that start before the linked license was granted. By entry-level license and a gap of more than 30 days:

| Authority    | License                          | Assignments                                                                                                            |
| ------------ | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Oregon DPSST | Corrections Officer Basic        | 3,818                                                                                                                  |
| Oregon DPSST | Police Officer Basic             | 3,058                                                                                                                  |
| Oregon DPSST | Telecommunicator Basic           | 944                                                                                                                    |
| Oregon DPSST | Parole & Probation Officer Basic | 333                                                                                                                    |
| TCOLE        | Peace Officer                    | 7,618 (the share drops from about 30% of assignments starting before 2010 to 0.02% of those starting in 2015 or later) |
| TCOLE        | Jailer                           | 2,702                                                                                                                  |
| TCOLE        | Telecommunications Operator      | 22                                                                                                                     |

## Decision (owner, 2026-12-13)

- Labels are set by each source, not by a central type table. The central design was rejected as over-engineered and not source-specific.
- A record can carry any number of labels.
- Start with TCOLE: "Administrative Hold" gets a yellow warning label, "Adverse Action".
- Show assignments that started more than 30 days before the license was granted. The label states the dates only.
- The licensing authority page explains what is counterintuitive about that authority, such as officers working before being licensed, with links to the statutes. Expected rules are not listed (owner, 2026-12-13: most people do not know these gaps are allowed).
- A label can link to the explanation behind it, so a reader looking at the officer who wrote their ticket can follow the label to the reason.
- The source that writes the licensing authority record writes its explanations. Explanations attach to licensing authorities only for now.
- Labels show on the officer (personnel) page for now. An agency box plot of hire-to-license days was considered and dropped for now (owner, 2026-12-13).

## Rejected

- Central `license_action_type` / `license_action_text` tables mapping every source text (the `supply-site-display-data` tasks 3.1-3.3 design).
- Recording labels as `data_annotation` rows: annotations are findings about data problems and are listed in the `/data-annotations/` index; an Administrative Hold is not a data problem.
- A `rules` column on `licensing_authority` listing the authority's rules: too tightly coupled to one purpose, and expected rules need no call-out.
- Arbitrary markdown or HTML attached to any page: HTML carries its own styling and breaks the design system; free text gives a label nothing stable to link to and loses the citations as data.
- Storing the days from hire to license as a column: a calculated value (owner: do not store calculated values).
- Labeling every assignment that starts before its license: about 1 in 5 linked assignments, most of them short, legal gaps.
