import { parse, type HTMLElement } from "node-html-parser";
import { normalizeCoverageUrl } from "../../../../src/cli/import/artifacts/facades/coverage-resolvers.js";
import type { ReleaseArticle, ReleaseIdentity } from "../../../lib/news.js";
import type { NewsStorage } from "./storage.js";
import { z } from "zod";
import { zodProblems } from "../../../../src/shared/zod-problems.js";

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
/** What the built pages of a release say about officers, agency_personnel rows and news. */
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
  /** The agency_personnel rows the item names, each with its own source record if it has one. */
  agencyPersonnel: (ReleaseIdentity & { agencyPersonnelId: string })[];
};

function sourceOf(el: HTMLElement) {
  const namespace = el.getAttribute("data-source-namespace");
  const sourceId = el.getAttribute("data-source-id");
  return namespace && sourceId ? { namespace, sourceId } : undefined;
}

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
      const source = sourceOf(item);
      return {
        article: {
          // Coverage without a source record has its normalized URL as its ID.
          ...(source ?? { canonicalId: normalizeCoverageUrl(url) }),
          notes: text("[data-news-notes]"),
        },
        occurrence: {
          ...source,
          url,
          title: link.text.trim(),
          sourceName: text("[data-news-publisher]"),
          publishedAt:
            item.querySelector("time")?.getAttribute("datetime") ?? null,
          summary: text("[data-news-summary]"),
        },
        agencyPersonnel: item
          .querySelectorAll("[data-news-officers] > *")
          .map((officer) => {
            const id = officer.getAttribute("data-agency-assignment-id");
            if (!id)
              throw new Error(
                "News officer without an agency_personnel row ID: " + url,
              );
            return { ...sourceOf(officer), agencyPersonnelId: id };
          }),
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
  const agencyPersonnel = [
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
  return structuredClone({ person, agencyPersonnel, news: parseNews(html) });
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
    for (const { id, agencyName, agencyPath } of profile.agencyPersonnel) {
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

  const agencyPersonnel = new Map(
    roster.assignments.map((agencyPersonnelRow) => [
      agencyPersonnelRow.id,
      agencyPersonnelRow,
    ]),
  );
  const articles = new Map<string, ReleaseArticle>();
  // Every page of a release shows the same copy of an article.
  function add(item: NewsItem) {
    const { url } = item.occurrence;
    const key = normalizeCoverageUrl(url);
    const article = articles.get(key) ?? {
      ...item.article,
      preferredUrl: url,
      normalizedUrl: key,
      occurrences: {},
      relationships: [],
    };
    article.occurrences[url] ??= item.occurrence;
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
      for (const named of item.agencyPersonnel) {
        const agencyPersonnelRow = agencyPersonnel.get(named.agencyPersonnelId);
        if (!agencyPersonnelRow)
          throw new Error(
            `News on ${path} names an agency_personnel row that no page of the release lists: ${named.agencyPersonnelId}`,
          );
        article.relationships.push({
          ...named,
          occurrenceUrl: item.occurrence.url,
          notes: null,
        });
        const agencyPath = agencies.get(agencyPersonnelRow.agencyId)!.path;
        if (agencyPath) show(agencyPath, article);
      }
    }
  roster.news["/"] = parseNews(
    (await store.readPage(releaseId, "/")).value,
  ).map(add);
  return roster;
}

const text = z.string();
const nullableText = z.string().nullable();
const identity = {
  namespace: text.optional(),
  sourceId: text.optional(),
  canonicalId: text.optional(),
};
const occurrence = z.object({
  namespace: text.optional(),
  sourceId: text.optional(),
  observedAt: text.optional(),
  url: text,
  title: text,
  sourceName: nullableText,
  publishedAt: nullableText,
  summary: nullableText,
  selector: text.optional(),
  body: text.optional(),
  paragraphs: z.array(z.object({ hash: text, text })).optional(),
  publisherAttribution: nullableText.optional(),
  domainRank: z.number().nullable().optional(),
  uncertainty: text.optional(),
  support: z
    .array(z.object({ assignmentId: text, paragraphHashes: z.array(text) }))
    .optional(),
});
// The saved roster record, checked with zod: a record of a changed shape
// stops the command, never read as a roster (owner, 2026-12-22).
const rosterShape: z.ZodType<Roster> = z.object({
  personnel: z.array(
    z.object({
      id: text,
      name: text,
      path: nullableText,
      firstName: nullableText.optional(),
      lastName: nullableText.optional(),
      middleName: nullableText.optional(),
      suffix: nullableText.optional(),
      displayName: text.optional(),
    }),
  ),
  agencies: z.array(
    z.object({ id: text, name: text, path: nullableText, state: nullableText }),
  ),
  assignments: z.array(
    z.object({ id: text, agencyId: text, personnelId: text }),
  ),
  news: z.record(
    text,
    z.array(
      z.object({
        ...identity,
        preferredUrl: text,
        normalizedUrl: text,
        notes: nullableText.optional(),
        occurrences: z.record(text, occurrence),
        relationships: z.array(
          z.object({
            ...identity,
            agencyPersonnelId: text,
            occurrenceUrl: nullableText,
            confidence: text.optional(),
            notes: nullableText,
            needsCorrection: z.boolean().optional(),
          }),
        ),
      }),
    ),
  ),
});

async function savedRoster(
  store: NewsStorage,
  key: string,
): Promise<Roster | undefined> {
  const saved = await store.readJson<unknown>(key);
  if (!saved) return undefined;
  const fits = rosterShape.safeParse(saved.value);
  if (!fits.success)
    throw new Error(
      `com/serpapi/landing-page-search: ${key} does not have the expected shape (${zodProblems(fits.error)}).`,
    );
  return fits.data;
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
  const saved = await savedRoster(store, key);
  if (saved) return saved;
  const roster = await readReleasePages(store, releaseId);
  if (await store.writeJson(key, roster, null)) return roster;
  const written = await savedRoster(store, key);
  if (written === undefined)
    throw new Error(
      `com/serpapi/landing-page-search: ${key} was not saved and cannot be read (invariant broken).`,
    );
  return written;
}
