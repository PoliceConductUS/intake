# ADR 0049: Two Recorded Exceptions to AGENTS.md

## Status

Proposed (2026-12-23). Records two exceptions the owner ruled on 2026-11-19
in the OpenSpec change `report-every-left-out-source-record`. Each was in
that change's `design.md` and in no ADR.

## Context

`AGENTS.md` has two rules these exceptions touch:

- **Cache Changes.** Every cache change goes through the intake CLI, so that
  command provenance and correction history are kept. No cache file is edited
  and no cache writer is called from an ad hoc script.
- **Stable IDs.** Every ID is explicit before the write and identical across
  runs. A changed or newly minted ID for an existing record is a defect to
  fix, never an acceptable difference to report.

The change `report-every-left-out-source-record` met one case of each.

1. The acquire of `com/youtube/policeactivity` keyed its cache entries by the
   slug of the agency's name, so two agencies with one name in different
   states shared one entry. The acquire now keys each entry by the agency's
   source ID. The entries already saved in the workspace had the old key.
2. A finding about an Oregon DPSST employment row is named
   `officer-<DPSST number>-employment#<row>`, the row counted from the oldest
   event, because the row has no ID of its own in the source. The annotation's
   ID comes from that name. When DPSST removes or corrects an older row, each
   newer row gets another number, and so another annotation ID.

## Decision

**1. The YouTube cache was re-keyed once by a script, outside the CLI.** The
owner ruled that no migration code is added to intake: a workspace move is a
one-time script run against a clone of the workspace. The script
`migration-2026-11-17/migrate.mts`, kept in the workspace and not in this
repository, moved 224 of the 225 cache entries to the agency's source ID. One
entry could not be told apart between two agencies of one name and was left
out, so both agencies are searched again. The script renamed no acquired file
and changed no digest in `transform-completion.json`.

This is one exception for one move. The rule in `AGENTS.md` stands for every
other cache change, and intake's code has no path that reads a cache entry
keyed by a name slug.

**2. An Oregon employment finding's ID may move when DPSST changes an older
row.** The owner accepted this: the row number need not be perfect; it must
be stable and predictable (owner, 2026-11-17). Counting from the oldest event keeps the number
when a new event is added on top, which is the normal change. When an older
row is removed or corrected, `data generate` resolves the annotation with the
old ID and writes one with the new ID.

This exception covers only the annotation of a finding about a source row
that has no ID of its own. The ID of a record (an officer, an employment, a
license) never moves.

## Consequences

- A reader who follows the YouTube cache history finds no CLI command for
  the re-key; this ADR and the design of `report-every-left-out-source-record`
  (decision 6) are its record.
- An annotation on the Oregon licensing authority can be resolved and written
  again with another ID for the same employment row. Nothing links to an
  annotation by its ID across such a change.
- A new exception to `AGENTS.md` needs the owner's ruling and an ADR of its
  own, or an amendment of this one.

## Alternatives Considered

- **Migration code in intake for the cache re-key.** Rejected by the owner:
  it would run once and stay in the code.
- **Name an Oregon employment row by its content (date, action, agency,
  rank).** Not chosen: two identical rows can occur, so content needs an
  occurrence count, which moves the same way a row number does when an older
  row is removed.
