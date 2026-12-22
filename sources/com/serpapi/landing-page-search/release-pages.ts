import { parse, type HTMLElement } from "node-html-parser";
import { normalizeCoverageUrl } from "../../../../src/cli/import/artifacts/facades/coverage-resolvers.js";
import type { ReleaseArticle, ReleaseIdentity } from "../../../lib/news.js";
import type { NewsStorage } from "./storage.js";
import { z } from "zod";
import { zodProblems } from "../../../../src/shared/zod-problems.js";

/** An officer, keyed by the path of their page. */
export type Person = {
  name: string;
  path: string;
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
  /**
   * Each agency_personnel row a page lists, keyed by `assignmentKey`: the
   * officer's page path, the agency key (the agency's path, or
   * `name:<agency name>` for an agency with no page), and the start date and
   * title the page shows for the row; no database ID is kept (owner,
   * 2026-12-22).
   */
  assignments: {
    id: string;
    agencyId: string;
    personnelPath: string;
    startDate: string;
    title: string;
  }[];
  /** The articles each page shows, by page path. */
  news: Record<string, ReleaseArticle[]>;
};

type NewsItem = {
  article: Pick<
    ReleaseArticle,
    "canonicalId" | "namespace" | "sourceId" | "notes"
  >;
  occurrence: ReleaseArticle["occurrences"][string];
  /**
   * The officers the item names, each with its own source record if it has
   * one: the page's row ID when the site built the page, and the officer's
   * page path when the officer has a page. News this source published
   * carries no row ID; its agency key names the officer's agency.
   */
  agencyPersonnel: (ReleaseIdentity & {
    pageId: string | null;
    personnelPath: string | null;
    agencyKey: string | null;
    startDate: string | null;
    title: string | null;
  })[];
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
            // Only a page the site built carries the row ID; news this
            // source published carries the agency key instead.
            const pageId =
              officer.getAttribute("data-agency-assignment-id") ?? null;
            const personnelPath = officer.getAttribute("href") ?? null;
            if (!pageId && !personnelPath)
              throw new Error(
                "News officer without an agency_personnel row ID or a page link: " +
                  url,
              );
            // An empty key names no agency.
            const agencyKey = officer.getAttribute("data-agency-key") || null;
            const startDate = officer.getAttribute("data-start-date") ?? null;
            const title = officer.getAttribute("data-title") ?? null;
            return {
              ...sourceOf(officer),
              pageId,
              personnelPath,
              agencyKey,
              startDate,
              title,
            };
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
      /<tr data-agency-assignment-id="([^"]+)"[^>]*>(.*?)<\/tr>/gs,
    ),
  ].map(([, pageId, row]) => {
    const cells = parse(row!);
    const agency = cells.querySelector("th");
    if (!agency)
      throw new Error(`Missing agency of an agency_personnel row on ${path}`);
    const link = agency.querySelector("a")?.getAttribute("href") ?? null;
    // The cells after the agency: role (title), license, start date, end date
    // (policeconduct.org PersonnelAssignments.astro). The start date cell
    // also holds record labels and annotations; its date is its own text.
    const [titleCell, , startCell] = cells.querySelectorAll("td");
    if (!titleCell || !startCell)
      throw new Error(
        `Missing title or start date of an agency_personnel row on ${path}`,
      );
    const startDate = startCell.childNodes
      .filter((node) => node.nodeType === 3)
      .map((node) => node.text)
      .join("")
      .trim();
    // The page's own row ID is read only to join the page's news to the row;
    // it is never saved.
    return {
      pageId: pageId!,
      agencyName: agency.text.trim(),
      agencyPath: link,
      title: titleCell.text.trim(),
      startDate,
    };
  });
  // Text cut from a page keeps the whole page in memory. Copy it, because a
  // release has more officer pages than memory can hold.
  return structuredClone({ person, agencyPersonnel, news: parseNews(html) });
}

/**
 * The key of an agency_personnel row: the officer's page path, the agency key
 * (the agency's path, or `name:<agency name>` for an agency with no page), and
 * the row's start date and title as the page shows them (owner, 2026-12-22).
 * The start date is empty when the page shows none.
 */
export function assignmentKey(
  personnelPath: string,
  agencyKey: string,
  startDate: string,
  title: string,
) {
  return JSON.stringify([personnelPath, agencyKey, startDate, title]);
}

/**
 * Whether a value is an `assignmentKey`: four texts, the first a page path,
 * the first two not empty.
 */
function isAssignmentKey(value: string): boolean {
  try {
    const parts: unknown = JSON.parse(value);
    return (
      Array.isArray(parts) &&
      parts.length === 4 &&
      parts.every((part) => typeof part === "string") &&
      parts[1] !== "" &&
      (parts[0] as string).startsWith("/")
    );
  } catch {
    return false;
  }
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
  // The page's row ID of each agency_personnel row, read in memory only.
  const keyOfPageId = new Map<string, string>();
  await store.eachPage(releaseId, "/personnel/", (path, html) => {
    const profile = parseProfile(html, path);
    if (!profile) return;
    roster.personnel.push(profile.person);
    for (const {
      pageId,
      agencyName,
      agencyPath,
      startDate,
      title,
    } of profile.agencyPersonnel) {
      const agencyId = agencyPath ?? "name:" + agencyName;
      agencies.set(agencyId, {
        id: agencyId,
        name: agencyName,
        path: agencyPath,
        state: agencyPath?.split("/")[1]?.toUpperCase() ?? null,
      });
      const id = assignmentKey(profile.person.path, agencyId, startDate, title);
      if (roster.assignments.some((row) => row.id === id))
        throw new Error(
          `${path} lists two agency_personnel rows with one agency, start date and title: ${agencyName}, ${startDate || "no start date"}, ${title}`,
        );
      keyOfPageId.set(pageId, id);
      roster.assignments.push({
        id,
        agencyId,
        personnelPath: profile.person.path,
        startDate,
        title,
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
      for (const {
        pageId,
        personnelPath,
        agencyKey,
        startDate,
        title,
        ...named
      } of item.agencyPersonnel) {
        let agencyPersonnelRow;
        if (pageId) {
          // Only a page the site built carries the row ID; it joins the
          // officer to the row.
          const key = keyOfPageId.get(pageId);
          agencyPersonnelRow = key && agencyPersonnel.get(key);
          if (!agencyPersonnelRow)
            throw new Error(
              `News on ${path} names an agency_personnel row that no page of the release lists: ${pageId}`,
            );
        } else {
          // A page this source published: it carries no row ID. The officer's
          // page path, agency key, start date and title make the row's key.
          // parseNews already stopped on an officer with neither a row ID
          // nor a page link.
          if (agencyKey === null || startDate === null || title === null)
            throw new Error(
              `News on ${path} names ${personnelPath} with no agency_personnel row ID and no agency key, start date and title: ${item.occurrence.url}`,
            );
          agencyPersonnelRow = agencyPersonnel.get(
            assignmentKey(personnelPath!, agencyKey, startDate, title),
          );
          if (!agencyPersonnelRow)
            throw new Error(
              `News on ${path} names ${personnelPath} at ${agencyKey} (start date ${startDate || "none"}, title ${title}), and the release has no agency_personnel row for that officer there.`,
            );
        }
        article.relationships.push({
          ...named,
          agencyPersonnelId: agencyPersonnelRow.id,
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
// An agency_personnel key, never a database ID: an older record that holds a
// database ID stops the command (owner, 2026-12-22).
const assignmentKeyText = text.refine(isAssignmentKey, {
  message:
    "not an agency_personnel key (officer page path, agency key, start date and title)",
});
const identity = {
  namespace: text.optional(),
  sourceId: text.optional(),
  canonicalId: text.optional(),
};
const occurrence = z
  .object({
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
      .array(
        z
          .object({
            assignmentId: assignmentKeyText,
            paragraphHashes: z.array(text),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();
/** A saved article, as the roster and the daily state hold it. */
export const articleShape = z
  .object({
    ...identity,
    preferredUrl: text,
    normalizedUrl: text,
    notes: nullableText.optional(),
    occurrences: z.record(text, occurrence),
    relationships: z.array(
      z
        .object({
          ...identity,
          agencyPersonnelId: assignmentKeyText,
          occurrenceUrl: nullableText,
          confidence: text.optional(),
          notes: nullableText,
          needsCorrection: z.boolean().optional(),
        })
        .strict(),
    ),
  })
  .strict();
// The saved roster record, checked with zod: a record of a changed shape
// stops the command, never read as a roster (owner, 2026-12-22).
const rosterShape: z.ZodType<Roster> = z
  .object({
    personnel: z.array(
      z
        .object({
          name: text,
          path: text,
          firstName: nullableText.optional(),
          lastName: nullableText.optional(),
          middleName: nullableText.optional(),
          suffix: nullableText.optional(),
          displayName: text.optional(),
        })
        .strict(),
    ),
    agencies: z.array(
      z
        .object({
          id: text,
          name: text,
          path: nullableText,
          state: nullableText,
        })
        .strict(),
    ),
    assignments: z.array(
      z
        .object({
          id: assignmentKeyText,
          agencyId: text,
          personnelPath: text,
          startDate: text,
          title: text,
        })
        .strict(),
    ),
    news: z.record(text, z.array(articleShape)),
  })
  .strict();

async function savedRoster(
  store: NewsStorage,
  key: string,
): Promise<Roster | undefined> {
  const saved = await store.readJson<unknown>(key);
  if (!saved) return undefined;
  const fits = rosterShape.safeParse(saved.value);
  if (!fits.success)
    throw new Error(
      `com/serpapi/landing-page-search: ${key} does not have the expected shape (${zodProblems(fits.error)}). Delete it to read the release's pages again.`,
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
