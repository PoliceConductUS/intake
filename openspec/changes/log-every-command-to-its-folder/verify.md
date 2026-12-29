# Verification

## `acquireSource` service-skip lines (2026-12-23)

The owner ruled on 2026-12-23 that a task that disagrees with the implementation is corrected to match it. The task asked for the service-skip lines as progress lines in the command's log. Commit `eb156bf` ("fix: fail an acquire that missed calls, and let one bad call fail alone") replaced that behavior. Read on `owner-list-fixes` at `7a7e010`:

- `src/cli/acquire/index.ts` and `src/cli/acquire/acquire-from-local.ts` call `requireNoSkips(sourceId, clients.skips())` after the source's acquire.
- `src/shared/services/client-base.ts:requireNoSkips` throws `incompleteAcquire`, whose message is `<source>: the acquire is not complete. Run it again to make the skipped calls.` followed by one line for each service that skipped calls.
- Both commands catch the error, write it with `recordCommandError` as the log's last record, and return it as the final stderr message with exit code 1.
- `test/cli/acquire/acquire-command.test.ts`, "fails when calls were skipped because a service went down, and is not recorded as completed", asserts that message.

This change's proposal and spec do not name the service-skip lines. The task now states this behavior and is ticked.

## Open

The last Validate task, one acquire on the dev workspace with `LOG_LEVEL` unset, has not been run.
