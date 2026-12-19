## Context

`public.agency` holds one `name`. `data_source_values.name.value` keeps the source's spelling of it, as provenance for that column only. Places already have alternate identities: `public.location_path_alias` holds one row per other path, with its own `data_source_values`. The CourtListener acquire (`sources/com/courtlistener/www/api/acquire.ts:partyNames`) searches court records for the agency's stored name plus its county or "City of <place>". Agency matching for other sources (`src/cli/transform/personnel-resolver.ts:resolveAgency`) compares a source's agency name, expanded, with stored names.

## Goals / Non-Goals

**Goals:**

- Store any number of alternate names per agency, each with the source record that gave it.
- Record a source's own spelling when it differs from the stored name.
- Use alternate names in the CourtListener acquire and in agency matching.

**Non-Goals:**

- Personnel alternate names (owner, 2026-12-19).
- Showing alternate names on policeconduct.org: a separate site change.
- Changing which name is the stored `agency.name`.
- Deriving alternate names from rules (acronyms, word swaps). An alternate name is a name a source or a person gave.

## Decisions

### 1. Table

```sql
create table public.agency_alternate_name (
  agency_id text not null references public.agency (id) on delete cascade,
  name text not null check (btrim(name) <> ''),
  data_source_values jsonb not null default '{}'::jsonb,
  primary key (agency_id, name)
);
create index agency_alternate_name_name_idx
  on public.agency_alternate_name (lower(name));
```

The key is the agency and the name, so the table needs no generated ID. Two agencies may share an alternate name ("Dallas Police Department" in Oregon and Texas); matching handles that (decision 5).

### 2. A source's own spelling

When intake imports an agency, it compares the source's name with the stored name after lowercasing and turning every run of characters other than letters and digits into one space. If they differ, it records the source's name, title-cased with the same `titleCase` the name uses, as an alternate name, with the source namespace and record ID in `data_source_values`. "HARRIS CO. CONST. PCT. 4" becomes "Harris Co. Const. Pct. 4"; "BULVERDE POLICE DEPARTMENT" adds nothing, because it differs only in spacing.

### 3. Names a person adds

`org/policeconduct/manual` gets an `AgencyAlternateName` record: the agency, the name, and the person's note in `data_source_values`. That is how a name no source spells ("Hidalgo County CSCD", a former name) is added.

### 4. CourtListener acquire

`partyNames` searches the stored name, then each alternate name, then the county or "City of <place>" as today, without repeats. Each name is one more search per agency. About 1,300 agencies have a source spelling that differs from the stored name, so the next acquire makes about 1,300 more searches; their results are cached per query, so later acquires search only names that are new.

### 5. Agency matching

`resolveAgency` matches the source's name, normalized as today, against stored names and alternate names in the same state. A name that fits more than one agency, through either table, gives no match, as two agencies sharing a stored name does today.

### 6. Never deleted

Intake never deletes an alternate name. A source that corrects its spelling adds the new spelling if it still differs; the old one stays, because sources and people have used it.

## Risks / Trade-offs

- More CourtListener searches on the next acquire (decision 4), and more dockets that the transform then checks against the agency's officers. Dockets with no matching officer are left out with a count, as today.
- A short or common alternate name ("DPS") fits several agencies; matching then gives no match instead of a wrong one.
- Source spellings in TCOLE's style ("Co. Const. Pct.") rarely appear in court captions, so many of the extra searches find nothing. Their cost is one cached search each.
