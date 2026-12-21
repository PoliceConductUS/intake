# policeactivity

## Overview

The intake source for namespace `com/youtube/policeactivity`: videos on the PoliceActivity YouTube channel, found by searching the channel once per agency and year, and linked to each officer at that agency the video names. `acquire` saves the search results per agency and never fetches captions; `transform` finds officer mentions in the title and description, resolves each name against the agency's personnel, and emits `CoverageLinks` and `CoverageLinkAgencyPersonnel` artifacts. A video with no officer linked is counted and produces nothing.

## Interface

- `intake.source.ts:source` - the `IntakeSource`: `description`, `produces` (`CoverageLinks`, `CoverageLinkAgencyPersonnel`), `acquire`, `transform`.
- `acquire.ts:acquire` - `SourceAcquire`; `({ sourceDir, state, env, data, logger }) => Promise<void>`. Writes one `<agency ID>.videos.json` per agency that has a cached year, with the agency ID encoded by `encodeURIComponent`.
- `transform.ts:transform` - `SourceTransform`; `({ paths, data, logger }) => Promise<{ artifacts, accounting }>`. Reads `*.videos.json` files named in `paths`, or found in the directories in `paths`.
- `video-cache.ts:CACHE_FILE` - `"video-cache.json"`.
- `video-cache.ts:loadVideoCache` - `(stateDir) => Promise<VideoCache>`; a missing file yields an empty cache.
- `video-cache.ts:saveVideoCache` - `(stateDir, cache) => Promise<void>`.
- `video-cache.ts:nextYearToAcquire` - `(entry, floorYear, currentYear) => number | null`; the year to search next, or null.
- `video-cache.ts:mergedVideos` - `(entry) => AcquiredVideo[]`; every cached year's videos, one per `videoId`.
- Types: `video-cache.ts:AcquiredVideo`, `video-cache.ts:AgencyVideoCacheEntry`, `video-cache.ts:VideoCache`.

## Invariants

- `acquire.ts:acquire` - throws when `YOUTUBE_API_KEY` is missing or blank, and when the channel id for `@PoliceActivity` cannot be resolved.
- `acquire.ts:acquire` - the floor year is the current year when `YOUTUBE_MIN_YEAR` is not set. A `YOUTUBE_MIN_YEAR` that is blank or not a whole number throws `com/youtube/policeactivity: YOUTUBE_MIN_YEAR is not a year: "<value>".` before any request is sent.
- `acquire.ts:acquire` - an agency with a blank name throws `agency <agency ID> has a blank name` before any agency is searched.
- `acquire.ts:acquire` - the cache key is the agency's source ID (`agencyId` of `AcquireAgencyRecord`) and the output file is `<encodeURIComponent(agencyId)>.videos.json`, so two agencies with one name have separate cache entries and files. The search query is the agency name plus its place, with no state.
- `acquire.ts:acquire` - each run searches at most one year per agency, the year `video-cache.ts:nextYearToAcquire` returns.
- `video-cache.ts:nextYearToAcquire` - returns the newest year from the current year down to the floor year that the cache does not hold. When the cache holds every year, it returns the year searched longest ago among the years last searched before the year ended; the current year is always one of them. A year searched after it ended is never returned. It returns null when no year qualifies; in `acquire` that happens only when the floor year is after the current year.
- `acquire.ts:acquire` - a search of a cached year replaces that year's cached videos and its `searchedAt`.
- `acquire.ts:acquire` - agencies are searched in this order: an agency with a year never searched first, then the agencies whose next year was searched longest ago. Agencies with the same value keep the order of `data.agencies`.
- `acquire.ts:acquire` - a quota-exhausted response (`YoutubeQuotaError`) during an agency's search is logged and stops every later search in the run; the agencies after it are counted as not searched. The agency-year whose search hit the quota and every agency-year after it are named at the end of the acquire (below). The agency whose search hit the quota is counted neither as failed nor as not searched in the log line, and its file holds `searchFailure` when the agency has a cached year. During the channel id lookup it is not caught and `acquire` throws.
- `acquire.ts:acquire` - in an agency's search only a failed call (`YoutubeCallError`), a search answer of the wrong shape (`YoutubeShapeError`) and the quota stop (`YoutubeQuotaError`) are caught. A failed call is no answer or a body that could not be read, `com/youtube/policeactivity: no answer for <url>: <error>`, or an error status after the retries a 429 or 5xx gets, `com/youtube/policeactivity: <status> for <url>: <body excerpt>` (`sources/lib/body-excerpt.ts:bodyExcerpt`). An OK answer that is not a JSON object, `com/youtube/policeactivity: <status> for <url> is not a JSON object.`, is a failed call too, and so is a search answer that does not fit its zod shape or has a hit with no video ID (`sources/lib/youtube.ts:YoutubeShapeError`; owner, 2026-12-22). A search that reaches the API's 500-video limit stops paging, keeps the videos it read, logs `com/youtube/policeactivity: <agency> (<agency ID>) <year> — reached the YouTube API's 500-video limit; kept the <n> video(s) read.`, and is a successful search (owner, 2026-12-22). Any other error stops the acquire at once, for example a channel answer that does not fit its shape, or a failed write of the call log.
- `acquire.ts:acquire` - a failed call in one agency's search is logged, counted, and left uncached so a later run retries it.
- `acquire.ts:acquire` - after every agency, when a search failed or the quota ran out, `acquire` throws one error with up to two parts joined by a line break. For failed searches: `com/youtube/policeactivity: <n> agency search(es) failed, so those agency-years were not searched. Running the acquire again searches them:` followed by one `<name> (<agency ID>) <year>: <error>` line for each. For the quota stop: `com/youtube/policeactivity: the YouTube quota ran out, so <m> agency-year(s) were not searched. Running the acquire again after the quota resets searches them:` followed by one `<name> (<agency ID>) <year>` line for each.
- `acquire.ts:acquire` - an agency whose search failed or was not run still gets its `.videos.json` file with the videos of its cached years. When the search failed, the file holds `searchFailure: { year, error }`. An agency with no cached year gets no file.
- `acquire.ts:acquire` - never fetches captions: the caption track is served from `https://www.youtube.com/api/timedtext`, a path that host's robots.txt disallows (`Disallow: /api/`). A video a search returns is cached and written with only the `youtube.ts:YoutubeSearchHit` fields.
- `acquire.ts:acquire` - any response that is not OK and whose body reports the quota spent throws `YoutubeQuotaError` and is not retried. Any other response with status 429 or 5xx is retried up to 5 times (`acquire.ts:MAX_RETRIES`, not exported) with a wait capped at 60 seconds (`acquire.ts:MAX_BACKOFF_MS`, not exported); any other failed status throws, and so does an OK response whose body is not JSON or is JSON `null` or a string or number; a JSON array passes this check.
- `video-cache.ts:loadVideoCache` - only a missing file yields an empty cache. Any other read error, a file that is not JSON, and a file with no `agencies` object throw.
- `transform.ts:transform` - throws when `data` is undefined.
- `transform.ts:transform` - throws, naming the file, on a file with no agency ID or name and on a file with no `videos` list.
- `transform.ts:transform` - throws, naming the file and the video, on a video with no `videoId`, `url` or `title`, and on a video whose `publishedAt` is not a real day by `src/shared/names/agency-personnel-on-date.ts:isRealDay` (a `YYYY-MM-DD` day that exists, a time may follow, nothing else): `com/youtube/policeactivity: <file> video <n> ("<videoId>") has a published date that is not a real day: "<publishedAt>".`, where `<n>` counts from 1
- `transform.ts:transform` - each video is checked with zod: `videoId`, `url`, `title`, `description` and `publishedAt` are text, null or missing. A video with a field of another type throws `com/youtube/policeactivity: <file> video <n> does not have the expected shape (<problems>) (invariant broken).`, since the acquire checks the search answer (owner, 2026-12-22: a changed shape never fails silently). A missing or null description reads as empty.
- `transform.ts:transform` - the directories in `paths` are scanned (`transform.ts:collectEnvelopePaths`, not exported) only when no path in `paths` ends with `.videos.json`; a path that cannot be read as a directory throws.
- `transform.ts:transform` - a video is emitted only when `data.resolvePersonnel` links an officer for at least one mention. Any other video is counted as not selected under `no officer linked`, and the log names it and the reasons.
- `transform.ts:transform` - `accounting` has one entry, `videos`: every video is read once, however many agency files hold it, and is either emitted or not selected. `reported` is always 0.
- `transform.ts:transform` - a video that two agency files hold is one record (design decision 20 of `shared-officer-matching`): it yields at most one `CoverageLinks` record, and its log line is written once. The transform throws, naming the video and both files, when two copies would give different `CoverageLinks` values, whether or not they link an officer. The resolver tries its texts against every agency it was found under (ruling B).
- `transform.ts:OFFICER_MENTION` (not exported) - a mention is a role word followed by a two- or three-word capitalized name (`transform.ts:officerMentions`, not exported). Mentions come from the video's `title` and `description` only; a `captions` field in a video file is not read.

## Side Effects

- `acquire.ts:acquire` - calls the YouTube Data API through `createYoutubeApi` (channel id, channel video search) with the key from `env.YOUTUBE_API_KEY`, and sends no other request; reads `env.YOUTUBE_MIN_YEAR`; pauses 250 ms after each agency search that succeeds.
- `acquire.ts:acquire` - appends every YouTube Data API response (time, URL without the key, status, body) to `<sourceDir>/.api-calls.jsonl`; writes `<sourceDir>/channel.json` and `<sourceDir>/<encodeURIComponent(agencyId)>.videos.json`.
- `acquire.ts:acquire` - pages through all agencies with `data.agencies({ selectedOn, cursor, limit: 50 })` (`selectedOn` is today's date as `YYYY-MM-DD`) before the first search.
- `acquire.ts:acquire` - logs each search, each failed search, each retry (`<status>; retrying in <n>s (attempt <n>/5).`), the quota stop (`YouTube quota exhausted (<status>); <hint>. Stopping (resumes next run).`), and a last line with the counts: agency-years searched, agencies with no year to search, failed, and not searched after the quota stop.
- `video-cache.ts:loadVideoCache` / `video-cache.ts:saveVideoCache` - read and write `<state>/video-cache.json`; the cache is saved after each agency-year search.
- `transform.ts:transform` - reads the `*.videos.json` files; calls `data.resolvePersonnel` once with every mention and its video's date, as an `event` date; logs each video with no officer linked and the counts. No files written by the transform itself. `data.resolvePersonnel` writes the source's call cache: each AI answer about a name and each saved officer match (`shared-officer-matching` decisions 9 and 25).

## Verification

- Run: `npx vitest run test/sources/com/youtube/policeactivity`
