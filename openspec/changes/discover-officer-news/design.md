# Discover officer news

## Context

The daily Action (`sources/com/serpapi/landing-page-search`, run by `.github/workflows/discover-news.yml`) finds news about officers and writes it into the pages of the current website release. The website's OpenSpec change `publish-release-news` defines the release files, the release API and the page hooks.

## Officers, agency_personnel rows and news from the pages

The website build writes no data file for Daily. On its first run on a release, Daily downloads every officer page, reads the officer, the agency_personnel rows and the shown news, and saves them in `builds/<release-id>/data/roster.json`. Later runs on that release read the saved file.

On a page the site built, each officer in a news item carries the ID of the agency_personnel row the article concerns (`data-agency-assignment-id`) and the link's own source ID when it has one; the source reads that ID only in memory and keys the row by officer page path, agency key, start date and title (owner, 2026-12-22). On a page the source published, an officer has no row ID; the officer's page path, `data-agency-key` (the agency path, or `name:<agency name>` for an agency with no page), `data-start-date` and `data-title` make the key of their agency_personnel row (owner, 2026-12-22). Every page of a release shows the same copy of an article, so agency news follows from the officers' agency_personnel rows and no agency page is read.

The pages lack one value: the state of an agency that has no page. 304 agency_personnel rows in the build of 2026-12-10 are at such an agency. A search for one of those officers names the agency without a state.

An article that names only officers without a page is on no officer page. Daily stops before updating a page that shows one, because the update would drop it. No such article existed on 2026-12-11.

Reading the 163,338 pages of the build of 2026-12-10 from disk took 75 seconds. Officer names, paths, agency_personnel rows and agencies equalled the roster file that build still wrote (162,242 officers, 216,695 agency_personnel rows), except for the 304 missing states.

A rebuild of the same commit does not refresh the saved file. This is the limit the website design already accepts for Daily's saved news on a rebuilt commit.

## Discovery and evidence

Schedule the daily Action for 7:00 a.m. each day in `America/Chicago`. It writes discovery evidence, structured release data and full updated pages. It writes its results to the selected website release. It does not depend on Intake's database-reset source imports.

The daily Action reads organic Google Search impressions, clicks and average position grouped by query and landing page. For the latest seven finalized Search Console reporting days, advance the Search Analytics request’s startRow through successive pages until a request returns no rows. Finish reading all available rows before ranking any pairs or starting article searches. Keep a pair only when its exact landing path has an original individual personnel profile page in the `current` release. Apply this filter before ordering by impressions or aggregating homepage clicks. The personnel directory (`/personnel/`), state pages such as `/tx/`, and agency pages are outside that input.

Search the eligible pairs in descending order of impressions using the quoted original reported term, at least one quoted roster-name variation, and the quoted agency name and stored state from the profile’s assignments. For multiple distinct agency/state pairs, use one grouped OR query. When the same query appears for two profiles, each pair has its own impression and click counts.

Daily uses Google All results (`engine=google`, `tbs=qdr:w`) under `com/serpapi/landing-page-search`. Walk the ranked pairs and select at most five distinct eligible Search Console terms per America/Chicago day across all runs. The first eligible pair for a term supplies its target profile. Keep its original reported term as the history key across profiles and website releases. Distinct reported spellings remain distinct terms.

Keep the term and the time of its first successful results page in private Intake state, including empty results. A new search for that term becomes eligible after 168 elapsed hours.

Before each search the Action reads the SerpApi account; it searches only on a free plan with searches left this month and below the hourly limit, and otherwise stops searching for the run. A term skipped for cooldown does not use a daily slot; a term not searched because the allowance is exhausted also uses no slot. Resume an interrupted search from its checkpoint. Further result pages use provider allowance but occupy the same daily term slot. Apply these limits only to new discovery. Refresh homepage ranking from all eligible traffic and existing matches.

Limit the daily Action to the search date and the six preceding calendar dates in `America/Chicago`. Request past-week results and check the source publication date before accepting a match, including a cached result. When a story has multiple copies, use its preferred source’s publication date to check its age. A recent update or republication of an older story does not qualify it as current news.

Skip URLs with no readable or saved article body. Read results in ranked order, reusing corrected saved article bodies when available. Count newly checked URLs separately from provider requests. Stop each targeted search at the first qualifying article or ten new URLs, subject to the SerpApi account check above. Link the first qualifying article to that landing page. A known qualifying URL ends that search even when zero new URLs were needed. Finish processing all supported matches in the article and update the URL and paragraph data before moving to the next search. For the daily Action, completion also includes publication to every affected destination as described below.

The source text must name and concern the officer on the profile and an agency where that officer has an assignment. Names can occur in different paragraphs. Daily checks only exact roster-name variations in the extracted paragraphs, case-insensitively and longest first. The search term and agency text cannot establish personnel identity. Inference evaluates the named person’s assignment in context. Keep the roster fields, variations tried, matching paragraph references and publisher evidence privately for replay. Use the whole story to identify other supported pairs. Keep only those pairs.

Each URL record keeps its selector, selected body, paragraph hashes and publication metadata. If extraction is uncertain, save the best selected body and the reason. Later matching uses a corrected selection when supplied. Evidence lives in the production release-data bucket under `com/serpapi/landing-page-search/`, shared across releases. For each normalized paragraph, `<hash>/index.json` stores the normalized text and occurrences. Associate agency and personnel evidence with the particular occurrence. This preserves context when identical text appears in different articles.

Normalize Unicode and whitespace and ignore capitalization and punctuation for hashing. Compare sets of distinct main-body hashes. Two articles are copies when the intersection count divided by the smaller set size is at least 0.30. Three shared distinct paragraphs out of ten qualify. Two out of ten are below the threshold. Keep an undated occurrence as evidence and continue searching for a dated qualifying article. It becomes eligible for discovery when a source publication date places the story within the search window. Show the source title and date, using Open Graph metadata when available. Summarize the full extracted main body. Keep source wording and evidence distinct from the site's own summary.

## One article across preferred URLs

Daily identifies each publisher occurrence with the source namespace `com/serpapi/landing-page-search` and the normalized publisher URL as its source ID. Keep the publisher's actual link for readers. Record each occurrence's source pair in private JSON. References may use any source pair belonging to that story. The displayed article carries the source pair of the displayed occurrence in HTML. Each article-to-assignment relationship retains its own persistent source identity.

Daily writes `builds/<release-id>/data/alias.json` in private release storage. The build never writes it. The outer keys are Intake record kinds. Inside `CoverageLink`, a duplicate’s normalized publisher URL maps to another normalized publisher URL for the same story within the `com/serpapi/landing-page-search` namespace. Daily preserves mappings for other kinds, and resolves article aliases within `CoverageLink`.

```json
{
  "CoverageLink": {
    "https://copy.example/story": "https://publisher.example/story"
  }
}
```

This entry groups the two URL source IDs. When a release has no `alias.json` yet, Daily starts from no aliases. Daily merges confirmed aliases when saving the release, and writes `alias.json` only when it records a new alias.

Daily follows URL aliases when updating saved articles and preserves their source identities across searches.

Intake’s existing coverage resolver uses normalized URL as canonical identity. Prefer explicit original-publisher attribution and then the free Common Crawl domain rank (`domainRank`). Update the preferred URL on the existing record.

## Search position after publication

Record when new coverage first appears on the individual profile. For each matched query and profile, compare the average position reported by Search Console for the seven complete reporting days immediately before and the seven complete reporting days immediately after publication. Exclude the publication day. When either period has no reported position for that pair, leave the comparison unavailable. Retain the period dates alongside the two values so the change can be interpreted. The comparison describes observed movement for that exact pair. It does not establish what caused the movement.

## Homepage ranking

Search Console records organic clicks for each (personnel landing page, search term) pair. For each eligible profile, sum the seven-day clicks from its distinct matched pairs once each. Select each profile’s newest qualifying story by comparing the publication dates of the stories’ preferred sources. Display the selected story with the preferred source’s date, title and link, including when several profiles select it. Changing the displayed story or its preferred URL leaves the measured pairs and their counts intact. If several profiles select the same story, show it once and combine those profiles’ totals for homepage ordering. Show up to 25 distinct stories.

## Alternatives considered

- **Google All versus the News tab.** The News tab returned no links in the pilot (verify.md, "Five daily terms and the seven-day wait").
- **Five terms and 168 hours versus more terms or a shorter wait.** More terms, or repeating a term sooner, would use up the SerpApi free plan's searches sooner and would need a paid plan.
- **A 0.30 overlap versus 0.2 or 0.5.** At 0.2, two shared paragraphs out of ten (for example a shared quote and a stock closing paragraph) would merge two different stories. At 0.5, a copy that trims or rewrites half of the story would become a second article.
- **Common Crawl rank versus a paid domain-authority service.** A paid service costs money and needs an account and a key. Common Crawl rank is free.

## Risks and limits

- **False officer links.** Mitigated by exact roster-name matching plus inference. Corrections are flagged.
- **SerpApi cost.** Searches stop for the run when the free plan's searches are used up. Terms are skipped until the allowance resets, so a day can search fewer than five terms.
- **Writer freshness.** Enforced by conditional writes and the workflow concurrency group.
