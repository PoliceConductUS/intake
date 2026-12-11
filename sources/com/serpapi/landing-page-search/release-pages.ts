import { parse } from "node-html-parser";
import { normalizeCoverageUrl } from "../../../../src/cli/import/artifacts/facades/coverage-resolvers.js";
import type { ReleaseArticle } from "../../../lib/news.js";
import { publisherRef } from "./aliases.js";
import type { NewsStorage } from "./storage.js";

export type Person = {
  id: string;
  name: string;
  path: string | null;
  firstName?: string | null;
  lastName?: string | null;
  middleName?: string | null;
  suffix?: string | null;
  displayName?: string;
};
/** What the built pages of a release say about officers, jobs and news. */
export type Roster = {
  personnel: Person[];
  /** `state` is null for an agency that has no page. */
  agencies: {
    id: string;
    name: string;
    path: string | null;
    state: string | null;
  }[];
  assignments: { id: string; agencyId: string; personnelId: string }[];
  /** The articles each page shows, by page path. */
  news: Record<string, ReleaseArticle[]>;
};

type NewsItem = {
  article: Pick<
    ReleaseArticle,
    "canonicalId" | "namespace" | "sourceId" | "notes"
  >;
  occurrence: ReleaseArticle["occurrences"][string];
  officerPaths: string[];
};

export function parseNews(html: string): NewsItem[] {
  const start = html.indexOf('data-page-part="news"');
  if (start < 0) throw new Error("Missing the news section");
  const list = html.slice(start, html.indexOf("<template", start));
  return parse(list)
    .querySelectorAll("[data-news-list] > li")
    .map((item) => {
      const link = item.querySelector("[data-news-title]");
      const url = link?.getAttribute("href");
      if (!link || !url) throw new Error("News item without a title link");
      const text = (selector: string) =>
        item.querySelector(selector)?.text.trim() || null;
      const namespace = item.getAttribute("data-source-namespace");
      const sourceId = item.getAttribute("data-source-id");
      return {
        article: {
          // Coverage without a source record has its normalized URL as its ID.
          ...(namespace && sourceId
            ? { namespace, sourceId }
            : { canonicalId: normalizeCoverageUrl(url) }),
          notes: text("[data-news-notes]"),
        },
        occurrence: {
          ...(namespace && sourceId && publisherRef(url)),
          url,
          title: link.text.trim(),
          sourceName: text("[data-news-publisher]"),
          publishedAt:
            item.querySelector("time")?.getAttribute("datetime") ?? null,
          summary: text("[data-news-summary]"),
        },
        officerPaths: item
          .querySelectorAll("[data-news-officers] a")
          .map((officer) => officer.getAttribute("href")!),
      };
    });
}

function linkedData(html: string, type: string) {
  for (const [, json] of html.matchAll(
    /<script type="application\/ld\+json">(.*?)<\/script>/gs,
  )) {
    const data = JSON.parse(json!) as Record<string, unknown> & {
      "@graph"?: Record<string, unknown>[];
    };
    const found = (data["@graph"] ?? [data]).find((d) => d["@type"] === type);
    if (found) return found;
  }
  return undefined;
}

/** Null when the page is not an officer profile, such as a list of officers. */
export function parseProfile(html: string, path: string) {
  const identifier = linkedData(html, "WebPage")?.identifier as
    { propertyID: string; value: string } | undefined;
  if (!identifier?.propertyID.endsWith("/Personnel/")) return null;
  // An attribute value may hold ">", so match its quotes, not the whole tag.
  const attribute = html.match(
    /data-prefill-to="\/personnel\/new\/"[^>]*? (data-prefill-payload="[^"]*")/,
  )?.[1];
  const name = linkedData(html, "Person")?.name;
  const payload =
    attribute &&
    parse(`<a ${attribute}></a>`)
      .querySelector("a")!
      .getAttribute("data-prefill-payload");
  if (typeof name !== "string" || !payload)
    throw new Error("Missing officer name on " + path);
  const { firstName, lastName, suffix } = JSON.parse(payload) as Record<
    "firstName" | "lastName" | "suffix",
    string
  >;
  const ending = [lastName, suffix].filter(Boolean).join(" ");
  if (!name.startsWith(firstName) || !name.endsWith(ending))
    throw new Error("Officer name parts do not match the name on " + path);
  const person: Person = {
    id: identifier.value,
    name,
    path,
    firstName,
    middleName:
      name.slice(firstName.length, name.length - ending.length).trim() || null,
    lastName: lastName || null,
    suffix: suffix || null,
    displayName: [firstName, lastName].filter(Boolean).join(" "),
  };
  const jobs = [
    ...html.matchAll(
      /<tr data-agency-assignment-id="([^"]+)"[^>]*>\s*<th[^>]*>(.*?)<\/th>/gs,
    ),
  ].map(([, id, heading]) => {
    const agency = parse(heading!);
    const link = agency.querySelector("a")?.getAttribute("href") ?? null;
    return { id: id!, agencyName: agency.text.trim(), agencyPath: link };
  });
  // Text cut from a page keeps the whole page in memory. Copy it, because a
  // release has more officer pages than memory can hold.
  return structuredClone({ person, jobs, news: parseNews(html) });
}

async function readReleasePages(
  store: NewsStorage,
  releaseId: string,
): Promise<Roster> {
  const roster: Roster = {
    personnel: [],
    agencies: [],
    assignments: [],
    news: {},
  };
  const agencies = new Map<string, Roster["agencies"][number]>();
  const shown: { path: string; items: NewsItem[] }[] = [];
  await store.eachPage(releaseId, "/personnel/", (path, html) => {
    const profile = parseProfile(html, path);
    if (!profile) return;
    roster.personnel.push(profile.person);
    for (const { id, agencyName, agencyPath } of profile.jobs) {
      const agencyId = agencyPath ?? "name:" + agencyName;
      agencies.set(agencyId, {
        id: agencyId,
        name: agencyName,
        path: agencyPath,
        state: agencyPath?.split("/")[1]?.toUpperCase() ?? null,
      });
      roster.assignments.push({
        id,
        agencyId,
        personnelId: profile.person.id,
      });
    }
    if (profile.news.length) shown.push({ path, items: profile.news });
  });
  if (!roster.personnel.length)
    throw new Error("No officer pages in release " + releaseId);
  roster.agencies = [...agencies.values()];

  const jobsOf = new Map<string, Roster["assignments"]>();
  for (const job of roster.assignments) {
    const jobs = jobsOf.get(job.personnelId);
    if (jobs) jobs.push(job);
    else jobsOf.set(job.personnelId, [job]);
  }
  const people = new Map(roster.personnel.map((p) => [p.path!, p]));
  const agencyNews = new Map<string, NewsItem[]>();
  async function newsAt(path: string) {
    let items = agencyNews.get(path);
    if (!items) {
      items = parseNews((await store.readPage(releaseId, path)).value);
      agencyNews.set(path, items);
    }
    return items;
  }
  const keyOf = (item: NewsItem) => normalizeCoverageUrl(item.occurrence.url);
  const articles = new Map<string, ReleaseArticle>();
  function add(item: NewsItem) {
    const key = keyOf(item);
    const { url } = item.occurrence;
    const article = articles.get(key) ?? {
      ...item.article,
      preferredUrl: url,
      normalizedUrl: key,
      occurrences: { [url]: item.occurrence },
      relationships: [],
    };
    articles.set(key, article);
    return article;
  }
  function show(path: string, article: ReleaseArticle) {
    const list = (roster.news[path] ??= []);
    if (!list.includes(article)) list.push(article);
  }
  for (const { path, items } of shown)
    for (const item of items) {
      const article = add(item);
      show(path, article);
      // The profile names the officer. The agency page that shows the same
      // article for that officer names the agency, and so the job.
      const jobs = jobsOf.get(people.get(path)!.id) ?? [];
      const linked: typeof jobs = [];
      for (const job of jobs) {
        const agencyPath = agencies.get(job.agencyId)!.path;
        if (!agencyPath) continue;
        const match = (await newsAt(agencyPath)).some(
          (other) =>
            keyOf(other) === keyOf(item) && other.officerPaths.includes(path),
        );
        if (!match) continue;
        linked.push(job);
        show(agencyPath, article);
      }
      const found = linked.length
        ? linked
        : jobs.filter((job) => !agencies.get(job.agencyId)!.path);
      if (
        !found.length ||
        new Set(found.map((job) => job.agencyId)).size !== found.length ||
        (!linked.length && found.length > 1)
      )
        throw new Error(
          `The pages do not say which job of ${path} the article ${item.occurrence.url} concerns`,
        );
      for (const job of found)
        article.relationships.push({
          agencyPersonnelId: job.id,
          occurrenceUrl: item.occurrence.url,
          notes: null,
        });
    }
  roster.news["/"] = parseNews(
    (await store.readPage(releaseId, "/")).value,
  ).map(add);
  return roster;
}

/**
 * The roster of a release. The first call reads every officer page and saves
 * the result with the daily job's own records; later calls read that record.
 */
export async function releaseRoster(
  store: NewsStorage,
  releaseId: string,
): Promise<Roster> {
  const key = `builds/${releaseId}/data/roster.json`;
  const saved = await store.readJson<Roster>(key);
  if (saved) return saved.value;
  const roster = await readReleasePages(store, releaseId);
  if (await store.writeJson(key, roster, null)) return roster;
  return (await store.readJson<Roster>(key))!.value;
}
