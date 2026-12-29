# ADR 0045: Workspace Layout

## Status

Proposed (2026-11-30). One layout for the whole workspace: the one most of the
code already uses. Supersedes ADR 0010.

## Context

ADR 0010 describes `intake/commands/` and `intake/state/...`; `AGENTS.md`
described `intake/state/...`. ADRs 0013 and 0039 describe a different layout,
`command/` and `state/`, and most of the code uses that one. Two parts do not:

- Records requests and their email move to the requesting source's
  `state/<namespace>/RecordsRequest/`; the command passes that folder in
  (OpenSpec change `one-workspace-layout`). No workspace had files in the old
  folders.
- Irving arrests reads hand-placed input from `<workspace>/<namespace>/source/`
  (`sources/gov/irvingtx/arrests/acquire.ts`).

So the code uses three layouts, and agents that follow ADR 0010 write to the
wrong place. The open change `keep-state-under-one-root` moves the code to the
`state/` layout below, but it also changes which acquires each command reads,
and its EGM review (2026-11-27) found blockers in that part.

## Decision

**The workspace has one layout.** The workspace is the folder named by
`INTAKE_WORKSPACE`, read only through `intakeWorkspace`. It holds:

| Path                                           | Holds                                                                                               | Written by                        |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------- |
| `command/<timestamp>-<id>/`                    | One folder per command: its `Command` envelope, its log, and any `ArtifactMutation` for it.         | Every command.                    |
| `command/<timestamp>-<id>/<namespace>/output/` | What that command produced for that source, such as acquired files.                                 | `data acquire`, `data transform`. |
| `backup/command/`                              | Command folders moved out of `command/`, so that a reset does not load them. No command reads it.   | A person, by hand.                |
| `state/<namespace>/`                           | A source's state that must survive across commands, including its records requests and their email. | The CLI for that source.          |
| `state/intake/namespaces/<namespace>/<Kind>/`  | Root intake state: the source-name mapping, resolved properties, call results and binary files.     | Root intake only.                 |
| `data/mutations/`                              | The mutation chain (ADR 0033).                                                                      | `data generate`.                  |

Nothing else is written or read at the top of the workspace, and no code uses
`intake/`. Hand-placed input enters through `data acquire --from-local`.

`<namespace>` is a path-derived source namespace (ADR 0044), so it contains
`/`. No source namespace starts with `intake`, so `state/intake/` cannot clash
with a source.

A source never builds a workspace path itself. It gets the folders it may use
as arguments (ADR 0044).

## Consequences

- `AGENTS.md` "Envelopes And Workspace State" points to this table.
- `openspec/specs/artifacts-database-import/spec.md` is corrected where it
  names `intake/state/namespaces`, `intake/state/shared-mutations` and
  `intake/commands`.
- The records-request commands, their README and `docs/records-requests.md`
  move to the `state/intake/` folders, and `workspace migrate-state` moves
  existing request files and inbox email. This is an OpenSpec change, because
  request evidence must survive the move.
- Irving arrests takes its input through `data acquire --from-local`.
- `keep-state-under-one-root` is closed; the two moves above replace it.

## Alternatives Considered

- **Move everything to ADR 0010's `intake/` layout.** Rejected: it moves almost
  every workspace file for no change in behavior. The two parts that differ
  move instead.
