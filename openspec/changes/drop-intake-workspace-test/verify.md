# Verification

## The `rg` check of "After the merge" (2026-12-23)

The owner ruled on 2026-12-23 that a task that disagrees with the implementation is corrected to match it. The `rg` check listed three files; the README task beside it makes two more files name the variable.

`rg -a -l INTAKE_WORKSPACE_TEST src sources scripts test .env.example`, run on `owner-list-fixes` at `7a7e010`, finds five files:

- `src/cli/command-directory.ts`
- `test/cli/command-directory.test.ts`
- `test/architecture.test.ts`
- `src/README.md` (lines 84 and 85)
- `src/cli/README.md` (lines 152 and 153)

Both READMEs quote the error `INTAKE_WORKSPACE_TEST is no longer read; unset it and set INTAKE_WORKSPACE.`, as the README task asks. The architecture test "no file names INTAKE_WORKSPACE_TEST" checks `.ts`, `.cts`, `.mts` and `.mjs` files only, so it does not read a README. The task now lists the five files and is ticked.
