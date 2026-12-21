# Design

Mirrors the clearinghouse-api / courtlistener pattern: acquire searches **per
agency** and stamps each result with the agency's source id; transform resolves
officers **within that known agency**. There is no agency-from-free-text
resolution and no agency guessing — the agency is the search key (ADR 0023).

## Acquire (network, non-deterministic — YouTube Data API v3)

1. Resolve the channel once from its handle `@PoliceActivity` to its immutable
   channel id (`channels?forHandle`) and store it.
2. Page agencies via `data.agencies({ states, cursor, limit })` — the
   same read-only facade CH/CL use to decide what to search.
3. For each agency, search **within the channel** (`search?channelId=…&q=…&
type=video`) using the agency name and its place/state as the query, and for
   each hit store `videoId`, `title`, `description`, `publishedAt`, channel,
   canonical `url`, and retrieval time — **stamped with
   the agency's namespace-local source id** (like CL's `{ agency: { id, name,
state }, videos: [...] }`).
4. **Not built.** Built instead: a search of a year replaces that year's cached
   videos, so a video that is gone drops out with no record.
   **Source-state, not silent success**: a deleted / private / unavailable /
   changed video is written as an explicit source-state record, never dropped.
   Re-running is idempotent (evidence keyed by agency source id + videoId).

All access to YouTube is here.

## Transform (resolve officers at the known agency, emit cited links)

Per acquired `{ agency, videos }` group, the agency source id is already known,
so for each video over `title + description`:

1. **Officer** — extract candidate officer names and resolve via
   `data.resolvePersonnel([{ record, agencyIds, text, recordDate }])` (the agency is fixed by
   acquire). Each match emits a `CoverageLinkAgencyPersonnel`.
2. A video with **≥1** verified officer link emits one `CoverageLink` (url, title,
   `published_at`, `source_name` = channel, description as attributed framing). A
   video with no verified officer link emits no durable coverage record — a
   visible unmatched result, not silent success. (The agency search alone is only
   a candidate filter; the officer resolution is the verification.)

**Not built.** Built instead: the transform emits only `CoverageLinks` and
`CoverageLinkAgencyPersonnel`; there is no `resolveCivilCase` and no case link.
**Case links (officer-gated).** A video already tied to ≥1 officer also links to a
civil case it cites: docket tokens are matched against existing cases via the
match-only `resolveCivilCase` transform capability (unique match only), and a hit emits
a `CoverageLinkCivilCase`. A video with no resolved officer emits no case link.

### Evidence, never guessing (#52)

Every emitted link carries the supporting passage in the link's `notes`.
Captions are never fetched: the timedtext track is served from
`www.youtube.com/api/timedtext`, a path that host's robots.txt disallows. An officer name must appear as a
contiguous full-name mention and resolve to an existing officer at the acquired
agency; appearance, geography, title fragments, and comments are never evidence.
When several officers fit, one is linked: the first in the order of decision 23
of `shared-officer-matching` (ADR 0041).

## Identity / idempotency

- CoverageLink key: normalized `url` (the video URL) — stable across runs; the
  same video found under two agencies is one CoverageLink with links to each.
- CoverageLinkAgencyPersonnel / CoverageLinkCivilCase keys (CoverageLinkCivilCase
  is not built): composed
  `coverageLinkKey|targetKey`, so re-runs never duplicate.

## Out of scope (first cut)

Only PoliceActivity (#64); the other channels (#65–#70) are separate sources.
Sentiment/grade extraction and comment mining are not used for linking. No new
`resolveAgency` capability is needed — the CH/CL per-agency-search pattern makes
the agency known before transform.
