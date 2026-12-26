# Verification

## Closed by ADR 0045 (marked 2026-12-23)

The owner ruled on 2026-12-23 that a design that disagrees with the architecture is corrected to match it.

- `docs/adr/0045-workspace-layout.md`, Consequences: "`keep-state-under-one-root` is closed; the two moves above replace it." `AGENTS.md`, "Envelopes And Workspace State", names ADR 0045 as the one layout.
- The records-request move is the archived change `openspec/changes/archive/2026-12-17-one-workspace-layout/`.
- Read on `owner-list-fixes` at `7a7e010`, none of this change's tasks is built: `src/cli/workspace/migrate-state.ts` and the `publish:import-schemas` script in `package.json` exist, and `state/<namespace>/acquire.yaml` holds `latest` (`src/cli/acquire/index.ts`).

The proposal, the design and the tasks now say the change is closed. Its 22 tasks are marked "Closed, not built" and keep their text. The folder is not archived.

## Open

`cache-call-results-and-files` (proposal, design section 8, and two tasks under "Move what exists") and `type-annotation-envelopes` (design and tasks) still name this change's one-time move and its `data reset --no-acquire` as a step of their own plans. Which step removes `assets/` now is the owner's decision; those documents are not changed here.
