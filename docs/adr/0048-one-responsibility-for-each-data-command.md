# ADR 0048: One Responsibility for Each Data Command

## Status

Accepted (owner, 2026-12-22). Proposed 2026-12-20. The owner asked for one written responsibility for each
data command, so that every value is worked out and saved in one place.

## Context

ADR 0035 made `data` the one command group, and ADR 0036 named its phases.
ADR 0014 and ADR 0019 say how a command is built and how values for database
fields are cached. No ADR says which command owns which work. When a new value
is needed, such as a saved officer match (`shared-officer-matching` decision
25), nothing decides which command works it out and saves it.

## Decision

Each data command has one responsibility. A value is worked out, and saved
when it is saved, in the command whose responsibility includes it, in one
stage (AGENTS.md, Command Pipelines).

- `data acquire`: download a source's data and choose what of it to keep. It
  reads the database only to choose what to download and which downloaded
  records to keep for each agency (ADR 0022). It keeps, for each agency, the
  records the source's rules select, such as the CourtListener cases whose
  latest complaint with text names the agency. It saves one acquisition.
- `data transform`: turn acquisitions into records (Artifacts). This includes
  linking what the source names to rows the database already has: a person named
  in the source text to an officer's agency_personnel row. It makes the outside calls this needs,
  such as asking AI which people a text names. It saves the Artifacts, the AI
  answers and the officer matches.
- `data generate`: turn the records into database changes. It works out the
  values of database fields the source does not give, such as slugs,
  coordinates and `location_path_id`, and caches them (ADR 0019); finds the
  rows the records refer to; and compares with the database. It saves resolved
  properties and one entry of the change chain (ADR 0033).
- `data up`: apply the entries of the change chain, in order. It changes the
  database and its ledger.

`data update` runs transform, generate and up; `data reset` empties the database
and runs acquire (unless `--no-acquire`), transform, generate and up.
`data exclude` records a source record for the next `data transform` to leave
out (`excluded.yaml`).
`data restore-identity` appends an entry to the change chain, which `data up`
applies.

A command does not do another command's work. When a new kind of value fits
none of these, an ADR places it before it is built.

A saved officer match is not a resolved property of AGENTS.md and ADR 0019: the
transform writes the link into the Artifacts, which are source data for `data
generate`, and the match is a call result of the transform, like an AI answer.

## Consequences

- A saved officer match is made and saved in `data transform`, beside the AI
  answers it depends on. A transform run for testing saves its matches too.
- `data generate` keeps working out database fields; it does not match names.
- Each command saves the results of the outside calls it makes for its own
  work in the call cache (`CallResult`): `data acquire` its downloads' calls,
  `data transform` its AI answers and officer matches, `data generate` its
  complaint summary calls. ADR 0019's cache stays the cache of `data generate`.
