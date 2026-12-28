# ADR 0051: Arrest Records Are Imported as Rows

## Status

Proposed (2026-12-25), with the OpenSpec change `import-arrest-records`.
Supersedes [ADR 0032](0032-per-officer-arrest-profiles.md) when it is
accepted. Until then ADR 0032 describes what intake does.

## Context

ADR 0032 and its amendment store Irving arrests as two aggregate tables:
`arrest_profile`, one row for each resolved `agency_personnel` row, and
`agency_arrest_profile`, one row for each agency. Each holds `coverage` and
`breakdowns` JSON that the source computes. The bookings, charge rows and
offense rows stay in private files.

The owner asked on 2026-11-22 for a complete import: "why not a complete import
of the arrest data? it is by definition public data - having the raw data means
analysis, summaries, etc are all easier - an arrest can involve many charges."
The owner also said that tables must be named for what they hold, and that an
arrest with no identified officer is a data defect.

A second owner decision the same day: "arrests - import everything". Arrest
records that an agency releases under the Texas Public Information Act are
public by law. The database is not on the internet, and the website build does
not read the record fields.

With aggregates, every new question needs a new breakdown in the source, and
JSON hides the data from SQL.

## Decision

**1. Arrest records are rows.** Intake stores one `arrest` row for each
booking, one `arrest_incident` row for each source arrest row of a booking
(its incident number, home address and arrest location), one `arrest_charge`
row for each source charge row, one `arrest_offense` row for each source
offense row, and one
`arrest_agency_personnel` row for each linked officer of a booking in each
role. `role` is `arresting`, `assisting`, `transporting` or `booking`, and the
row is unique by arrest, `agency_personnel` row and role, so an officer with
three roles on one arrest has three rows (OpenSpec change
`link-arrests-by-badge`). Each row holds every field the source supplies. No
charge is chosen as primary.

**2. Every publicly released field is imported.** That includes the arrestee's
name, home address and booking number. A field the agency redacted is stored as
the release shows it and is never filled from another file, a guess or a join.
Source files and record values stay out of the repository.

**3. An arrest always records its agency.** A booking whose officer is not
linked is still that agency's arrest. An officer link is a recorded row, as
in `civil_case_personnel` and `review_personnel`. An officer is linked by the
TCOLE ID (`PUBLIC_GUID`) on the arrest record, and by nothing else: each
officer of a booking has its own optional TCOLE ID, and the link is the
`agency_personnel` row at the arresting agency of the person with that
`PUBLIC_GUID`, the row that started last. No badge, name or employee number
links an arrest, and the arrest source does not call the name matching. Intake
fills a TCOLE ID when the badge or the name of the officer names one officer of
the agency, and saves that match (`link-arrests-by-badge` decisions 1 and 3).
The arrest views count an officer's `arresting` links only.

**4. Reference data are rows.** Beat polygons are in `police_beat`, ACS tract
income in `census_tract_household_income`, and income band labels and limits in
the manual-records table `household_income_band`.

**5. Aggregates are views.** Every count the two aggregate tables held is a
column of a `site_*` materialized view over the reached rows
([ADR 0050](0050-the-site-reads-database-views.md)): `site_arrest_coverage`
and `site_arrest_breakdown`. `arrest_profile` and `agency_arrest_profile` are dropped.
Agency figures come from all the agency's bookings and are never sums of
officer figures.

**6. Findings are annotations.** They replace the JSON `dataQualityFindings`.

**7. The website build reads only the counts and breakdowns.** It reads the
views, the reference tables and the arrest annotations, to show what the site
already shows. Publishing any other arrest-record field needs a new OpenSpec
change.

**8. Officers can be named by number.** `agency_personnel.employee_number`,
unique within an agency, holds the agency's internal employee number.
`agency_personnel.badge_number` holds the current badge only.
`employee_number` is filled only from a roster the agency supplies.
`badge_number` is also set by an arrest source for a plain-case badge, on a row
whose `badge_number` is empty, and by the owner with `cache set`
(`link-arrests-by-badge` decision 2). It links nothing.

## Consequences

- A new count is a `group by` over the rows, with no change to the source.
- The database holds arrestee names and home addresses. The website boundary
  (decision 7) is what keeps them off the site, so a website change that reads
  another field must come with its own OpenSpec change.
- The database grows by about 41,000 bookings, 180,000 charge rows and 62,000
  offense rows for Irving.
- Charge and offense rows have no source identifier, so a row's ID comes from
  its position among its booking's rows. A re-export that reorders rows is
  found by the comparison of a re-import and reported.
- Website arrest sections have nothing to read between the drop of the
  aggregate tables and the website follow-up. The owner accepted this.
- The change needs a data reset; the rows are produced by regenerating the
  source.

## Open

The open questions of `openspec/changes/import-arrest-records/design.md` stay
with the owner. They include the rows of `site_arrest_breakdown` that the
design does not define. How an arrest whose incidents are in different beats
is counted is answered (owner, 2026-12-27: "Once in each beat"): it counts
once in each beat and once in the total, so the rows of one dimension can sum
to more than the total.

## Alternatives Considered

- **Keep the aggregate tables and rename them.** Rejected: it does not meet the
  owner's request for a complete import.
- **One wide row for each charge, with booking fields repeated.** Rejected: a
  booking with no linked charge row would have no row, and booking facts would
  be stored many times.
