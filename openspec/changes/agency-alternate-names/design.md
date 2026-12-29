## Context

`public.agency` holds one `name`. `data_source_values.name.value` keeps the source's spelling of it, as provenance for that column only. Places already have alternate identities: `public.location_path_alias` holds one row per other path, with its own `data_source_values`. Agency matching for other sources (`src/cli/transform/personnel-resolver.ts:resolveAgency`) compares a source's agency name, expanded, with stored names.

## Goals / Non-Goals

**Goals:**

- Store any number of alternate names per agency, each with the source record that gave it.
- Record a source's own spelling when it differs from the stored name.
- Use alternate names in agency matching.

**Non-Goals:**

- Names a person enters by hand (owner, 2026-12-19).
- Personnel alternate names (owner, 2026-12-19).
- Showing alternate names on policeconduct.org: a separate site change.
- Changing which name is the stored `agency.name`.
- (Replaced by `courtlistener-agency-search`: the acquire searches the stored name, the alternate names and the short forms of the stored name in complaint text, and `partyNames` is removed.) History: searching alternate names in the CourtListener acquire was out of scope (decision 4).
- Deriving alternate names from rules (acronyms, word swaps). An alternate name is a name a source gave.

## Decisions

### 1. Table

```sql
create table public.agency_alternate_name (
    id text primary key,
    agency_id text not null references public.agency (id) on delete cascade,
    name text not null check (char_length(btrim(name)) > 0),
    data_source_values jsonb not null default '{}'::jsonb,
    unique (agency_id, name)
);
```

Intake's import addresses every row by one identity column, so the table has an `id`, found or minted from the agency and the name as `AgencyArrestProfile` and `License` do. A name two sources give is one row. Two agencies may share an alternate name ("Dallas Police Department" in Oregon and Texas); matching handles that (decision 5). `resolveAgency` normalizes names inside its query, as it does for `agency.name`, so a plain index on `name` would not be used and there is none. The table's role in `meta.catalog` is `operational`: no site page shows it.

### 2. A source's own spelling

When intake imports an agency, it compares the source's name with the stored name after lowercasing and turning every run of characters other than letters and digits into one space. If they differ, it records the source's name, title-cased with the same `titleCase` the name uses, as an alternate name, with the source namespace and record ID in `data_source_values`. "HARRIS CO. CONST. PCT. 4" becomes "Harris Co. Const. PCT. 4"; "BULVERDE POLICE DEPARTMENT" adds nothing, because it differs only in spacing.

### 3. Names a person adds

Delayed (owner, 2026-12-19).

### 4. CourtListener acquire

(Replaced by `courtlistener-agency-search`: the acquire searches the stored name, the alternate names and the short forms of the stored name in complaint text, and `partyNames` is removed.) History: the acquire did not search alternate names; `partyNames` was unchanged. On 2026-12-19 the CourtListener search was measured on the 50 agencies with the most staff and a random 40 that changed name: searching the original spelling found 0 dockets, and the short form (Dept., Co. and so on) added 3 dockets that name an agency's personnel to the 186 the stored name finds. A later change can add searches when a measurement shows they find cases.

### 5. Agency matching

`resolveAgency` matches the source's name, normalized as today, against stored names and alternate names in the caller's state, when the caller gives one. A name that fits more than one agency, through either table, gives no match, as two agencies sharing a stored name does today.

### 6. Never deleted

Intake never deletes an alternate name. A source that corrects its spelling adds the new spelling if it still differs; the old one stays, because the source has used it.

## Risks / Trade-offs

- A short or common alternate name ("DPS") fits several agencies; matching then gives no match instead of a wrong one.
