## Design Summary

The CourtListener acquire searched every agency for cases filed since 2022-01-01. The owner's rule (2026-12-19): "CL searches go back as far as the earliest start date of any active officer". Each agency now has its own start date.

## Alternatives Considered

### Option A: One earlier year for every agency

- **Why not**: it searches young agencies for years before any of their active officers worked there, and no single year fits agencies whose earliest active officer started in 1969 or 2024.

### Option B: The agency's own start date

- **Why not**: most agencies have none. TCOLE's `DATE_OFFICIAL` is when the current status became official, and 3,066 of 4,318 agencies have no such date.

### Option C: The earliest start date of the agency's active officers

- **Pros**: every searched agency with an active officer has the date; a case filed earlier cannot name an active officer for work at that agency.
- **Cons**: many more dockets for agencies with long-serving officers, and a later start than 2022 for agencies whose active officers all joined after it.

## Agreed Approach

Option C, the owner's rule.
