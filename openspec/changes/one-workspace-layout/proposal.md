## Why

ADR 0045 sets one workspace layout: root intake state lives in `$INTAKE_WORKSPACE/state/intake/`, and nothing is written under `$INTAKE_WORKSPACE/intake/`. The records-request commands still write there, and the `artifacts-database-import` spec still names the old folders, although the code reads the new ones.

## What Changes

- **Breaking:** records requests are kept in the requesting source's state, `$INTAKE_WORKSPACE/state/<source>/RecordsRequest/`, and email matched to a request in `RecordsRequest/responses/<email id>/` there. The `requests` command passes the source's state folder to `RequestStore`; the request code builds no workspace path. The old folders are not read.
- `InitialAgencyRoots` is read from `$INTAKE_WORKSPACE/state/intake/namespaces/<namespace>/InitialAgencyRoots/`, not `intake/state/namespaces/`.
- Every workspace path is built by `src/shared/workspace-layout.ts`; an architecture test fails on a path built anywhere else in `src/` or `sources/`.
- An email that matches no request is reported and not saved; it stays in the Resend inbox for the next sync.
- The `artifacts-database-import` spec names the folders the code uses: `state/intake/namespaces/` for the source-name mapping and `command/` for command folders.

No workspace has files under the old records-request or `InitialAgencyRoots` folders (`dev`, `preview` and `prod` checked on 2026-12-02), so nothing is moved.

## Capabilities

### Modified Capabilities

- `artifacts-database-import`: four requirements name `state/intake/namespaces/` and `command/` in place of `intake/state/namespaces/` and `intake/commands/`.

## Impact

Affected code: `src/cli/requests/lifecycle.ts`, `src/cli/requests/responses.ts`, `src/cli/requests/index.ts`, `src/cli/transform/state.ts` (`sourceStatePath`), their README and `docs/records-requests.md`. Tests: `test/requests/cli.test.ts`.

No migration, generated type, loaded data or downstream app contract changes.
