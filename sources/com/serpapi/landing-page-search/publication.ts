import { normalizeCoverageUrl } from "../../../../src/cli/import/artifacts/facades/coverage-resolvers.js";
import { HTMLElement, parse } from "node-html-parser";
import {
  selectPreferredOccurrence,
  selectSupportedOccurrence,
  type ReleaseArticle,
  type ReleaseIdentity,
  type ReleaseRelationship,
} from "../../../lib/news.js";
import { z } from "zod";
import { zodProblems } from "../../../../src/shared/zod-problems.js";
import { pageKey, type NewsStorage, type Stored } from "./storage.js";

import {
  articleKeys,
  recordKey,
  saveNewsAliases,
  type NewsAliases,
} from "./aliases.js";

import {
  articleShape,
  parseNews,
  releaseRoster,
  type Person,
  type Roster,
} from "./release-pages.js";

export type { ReleaseArticle } from "../../../lib/news.js";
export type { Roster } from "./release-pages.js";
export type Ranking = {
  windowEnd: string;
  placements: (ReleaseIdentity & { position: number; clicks: number })[];
};
type Part = {
  appliedPublications?: string[];
  target: string;
  template: { fromOriginal: string } | { html: string };
  data: Record<string, unknown>;
};
export type PageObject = Record<string, Part>;
type NewsData = { articles: ReleaseArticle[]; ranking?: Ranking };
export type PageUpdate = {
  articles?: ReleaseArticle[];
  ranking?: Ranking;
  parts?: PageObject;
};
export type PublicationBatch = {
  releaseId: string;
  destinations: { path: string; update: PageUpdate }[];
};
type Checkpoint = PublicationBatch & {
  visible: Record<string, string>;
  complete: boolean;
};
const text = z.string();
const placementShape = z
  .object({
    namespace: text.optional(),
    sourceId: text.optional(),
    canonicalId: text.optional(),
    position: z.number(),
    clicks: z.number(),
  })
  .strict();
const rankingShape = z
  .object({ windowEnd: text, placements: z.array(placementShape) })
  .strict();
const partShape = z
  .object({
    appliedPublications: z.array(text).optional(),
    target: text,
    template: z.union([
      z.object({ fromOriginal: text }).strict(),
      z.object({ html: text }).strict(),
    ]),
    data: z.record(text, z.unknown()),
  })
  .strict();
const newsDataShape = z
  .object({ articles: z.array(articleShape), ranking: rankingShape.optional() })
  .strict();
export const updateShape = z
  .object({
    articles: z.array(articleShape).optional(),
    ranking: rankingShape.optional(),
    parts: z.record(text, partShape).optional(),
  })
  .strict();
const pageShape = z.record(text, partShape).superRefine((page, ctx) => {
  if (!page.news) return;
  const news = newsDataShape.safeParse(page.news.data);
  for (const issue of news.error?.issues ?? [])
    ctx.addIssue({ ...issue, path: ["news", "data", ...issue.path] } as never);
});
const checkpointShape = z
  .object({
    releaseId: text,
    destinations: z.array(
      z.object({ path: text, update: updateShape }).strict(),
    ),
    visible: z.record(text, text),
    complete: z.boolean(),
  })
  .strict();
const RECOVERY =
  '"Recovery after the 2026-12-22 key change" in sources/com/serpapi/landing-page-search/README.md';
const CHECKPOINT_RECOVERY = `Delete it in the order of ${RECOVERY}.`;
async function readSaved<T>(
  storage: NewsStorage,
  key: string,
  shape: z.ZodType,
  recovery: string,
): Promise<Stored<T> | null> {
  const saved = await storage.readJson<unknown>(key);
  if (!saved) return null;
  const fits = shape.safeParse(saved.value);
  if (!fits.success)
    throw new Error(
      `com/serpapi/landing-page-search: ${key} does not have the expected shape (${zodProblems(fits.error)}). ${recovery}`,
    );
  return { value: fits.data as T, etag: saved.etag };
}
function mergeArticle(current: ReleaseArticle, incoming: ReleaseArticle) {
  const occurrences = { ...current.occurrences };
  for (const [url, copy] of Object.entries(incoming.occurrences)) {
    const existing = occurrences[url];
    const latest =
      !existing || (copy.observedAt ?? "") >= (existing.observedAt ?? "");
    occurrences[url] = latest
      ? { ...existing, ...copy }
      : { ...copy, ...existing };
  }
  const relationships = new Map(
    current.relationships.map((r) => [r.agencyPersonnelId, r]),
  );
  for (const r of incoming.relationships) {
    const old = relationships.get(r.agencyPersonnelId);
    if (old?.canonicalId && r.canonicalId && old.canonicalId !== r.canonicalId)
      throw Error(
        "Conflicting coverage relationship IDs for " + r.agencyPersonnelId,
      );
    relationships.set(r.agencyPersonnelId, {
      ...old,
      ...r,
      ...(old?.namespace &&
        old.sourceId && { namespace: old.namespace, sourceId: old.sourceId }),
    });
  }
  for (const [key, relation] of relationships) {
    const supported = selectSupportedOccurrence(relation, occurrences);
    if (supported) {
      const updated = { ...relation, occurrenceUrl: supported.url };
      delete updated.needsCorrection;
      relationships.set(key, updated);
    } else if (
      relation.occurrenceUrl &&
      occurrences[relation.occurrenceUrl]?.support
    ) {
      relationships.set(key, { ...relation, needsCorrection: true });
    }
  }
  const preferred = selectPreferredOccurrence(Object.values(occurrences));
  const existingOrigin =
    !current.canonicalId && incoming.canonicalId && incoming.sourceId
      ? incoming
      : current;
  return {
    ...current,
    ...incoming,
    ...(existingOrigin.namespace &&
      existingOrigin.sourceId && {
        namespace: existingOrigin.namespace,
        sourceId: existingOrigin.sourceId,
      }),
    occurrences,
    preferredUrl: preferred.url,
    normalizedUrl: normalizeCoverageUrl(preferred.url),
    relationships: [...relationships.values()],
  };
}
export function addReleaseArticle(
  articles: ReleaseArticle[],
  incoming: ReleaseArticle,
  aliases: NewsAliases,
) {
  const keys = articleKeys(incoming, aliases);
  const matches = articles.filter((article) =>
    [...articleKeys(article, aliases)].some((key) => keys.has(key)),
  );
  if (
    new Set([...matches, incoming].map((a) => a.canonicalId).filter(Boolean))
      .size > 1
  )
    throw Error(
      "Conflicting canonical coverage IDs for " + recordKey(incoming),
    );
  const merged = matches.length
    ? [...matches.slice(1), incoming].reduce(mergeArticle, matches[0])
    : incoming;
  for (const old of matches) articles.splice(articles.indexOf(old), 1);
  articles.push(merged);
  return merged;
}
function mergePage(
  page: PageObject,
  update: PageUpdate,
  aliases: NewsAliases,
): PageObject {
  const parts = { ...page, ...update.parts };
  if (!update.articles && !update.ranking) return parts;
  const news = parts.news;
  if (!news || !Array.isArray(news.data.articles))
    throw new Error("Missing release news baseline");
  const data = news.data as NewsData;
  const articles: ReleaseArticle[] = [];
  for (const article of [...data.articles, ...(update.articles ?? [])])
    addReleaseArticle(articles, article, aliases);
  const ranking =
    update.ranking &&
    (!data.ranking || update.ranking.windowEnd >= data.ranking.windowEnd)
      ? update.ranking
      : data.ranking;
  return {
    ...parts,
    news: {
      ...news,
      data: {
        ...data,
        articles,
        ...(ranking && { ranking }),
      },
    },
  };
}
function escapeText(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
function required(root: HTMLElement, selector: string) {
  const el = root.querySelector(selector);
  if (!el) throw new Error("Missing page element " + selector);
  return el;
}
function tag(el: HTMLElement, ref: ReleaseIdentity) {
  if (ref.namespace && ref.sourceId) {
    el.setAttribute("data-source-namespace", escapeText(ref.namespace));
    el.setAttribute("data-source-id", escapeText(ref.sourceId));
  }
}
function optionalText(
  item: HTMLElement,
  selector: string,
  text: string | null | undefined,
) {
  const el = required(item, selector);
  if (text) el.textContent = text;
  else el.remove();
}
function indexRoster(roster: Roster) {
  return {
    people: new Map(roster.personnel.map((p) => [p.path, p])),
    agencies: new Map(roster.agencies.map((a) => [a.id, a])),
    assignments: new Map(roster.assignments.map((r) => [r.id, r])),
  };
}
type Index = ReturnType<typeof indexRoster>;
const indexed = new WeakMap<Roster, Index>();
function storyAt(article: ReleaseArticle, path: string, index: Index) {
  const relationships: Array<{
    rel: ReleaseRelationship;
    person: Person;
    assignment: Roster["assignments"][number];
  }> = [];
  if (path !== "/")
    for (const rel of article.relationships) {
      const assignment = index.assignments.get(rel.agencyPersonnelId);
      if (!assignment)
        throw new Error("Unknown assignment " + rel.agencyPersonnelId);
      const person = index.people.get(assignment.personnelPath),
        agency = index.agencies.get(assignment.agencyId);
      if (!person || !agency)
        throw new Error("Roster entry missing for " + assignment.id);
      if (person.path === path || agency.path === path)
        relationships.push({ rel, person, assignment });
    }
  if (path !== "/" && !relationships.length)
    throw new Error("No supporting assignment for " + path);
  const supported = relationships.map(
    ({ rel }) => article.occurrences[rel.occurrenceUrl ?? article.preferredUrl],
  );
  if (supported.some((o) => !o))
    throw new Error("Missing supporting source on " + path);
  const occurrence =
    !supported.length || supported.some((o) => o.url === article.preferredUrl)
      ? article.occurrences[article.preferredUrl]
      : selectPreferredOccurrence(supported);
  if (!occurrence)
    throw new Error("Missing preferred source " + article.preferredUrl);
  relationships.sort(
    (a, b) =>
      (a.person.lastName ?? "").localeCompare(b.person.lastName ?? "") ||
      (a.person.firstName ?? a.person.name).localeCompare(
        b.person.firstName ?? b.person.name,
      ) ||
      a.rel.agencyPersonnelId.localeCompare(b.rel.agencyPersonnelId),
  );
  return { article, occurrence, relationships };
}
function renderNews(
  target: HTMLElement,
  template: string,
  data: NewsData,
  path: string,
  index: Index,
  aliases: NewsAliases,
) {
  const articles = new Map(
    data.articles.flatMap((a) =>
      [...articleKeys(a, aliases)].map((key) => [key, a] as const),
    ),
  );
  const selected =
    path === "/" && data.ranking
      ? [...data.ranking.placements]
          .sort((a, b) => a.position - b.position)
          .map((ref) => {
            const article = articles.get(recordKey(ref, aliases));
            if (!article)
              throw new Error(
                "Ranked article missing: " + recordKey(ref, aliases),
              );
            return article;
          })
      : data.articles;
  const stories = selected.map((a) => storyAt(a, path, index));
  if (path !== "/")
    stories.sort(
      (a, b) =>
        (b.occurrence.publishedAt ?? "").localeCompare(
          a.occurrence.publishedAt ?? "",
        ) ||
        a.occurrence.title.localeCompare(b.occurrence.title) ||
        recordKey(
          a.occurrence.sourceId ? a.occurrence : a.article,
        ).localeCompare(
          recordKey(b.occurrence.sourceId ? b.occurrence : b.article),
        ),
    );
  const list = required(target, "[data-news-list]");
  list.innerHTML = "";
  if (stories.length) target.removeAttribute("hidden");
  else target.setAttribute("hidden", "");
  for (const { article, occurrence, relationships } of stories) {
    const item = parse(template).firstElementChild;
    if (!item) throw new Error("Missing coverage item template");
    tag(item, occurrence.sourceId ? occurrence : article);
    const anchor = required(item, "[data-news-title]");
    const url = new URL(occurrence.url);
    if (url.protocol !== "https:" && url.protocol !== "http:")
      throw new Error("Invalid news article URL");
    anchor.setAttribute("href", occurrence.url.replaceAll("&", "&amp;"));
    anchor.textContent = occurrence.title;
    optionalText(item, "[data-news-publisher]", occurrence.sourceName);
    optionalText(item, "[data-news-summary]", occurrence.summary);
    optionalText(item, "[data-news-notes]", article.notes);
    const wrapper = required(item, "[data-news-date]");
    if (occurrence.publishedAt) {
      const time = required(wrapper, "time"),
        date = new Date(occurrence.publishedAt);
      time.setAttribute("datetime", date.toISOString());
      time.textContent = new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      }).format(date);
    } else wrapper.remove();
    const officers = required(item, "[data-news-officers]");
    if (!relationships.length) officers.remove();
    for (const [n, { rel, person, assignment }] of relationships.entries()) {
      const name = person.displayName ?? person.name;
      if (n) officers.append(", ");
      const link = parse(
        person.path ? "<a></a>" : "<span></span>",
      ).firstElementChild!;
      tag(link, rel);
      if (person.path) link.setAttribute("href", person.path);
      // The agency key is the roster agency ID that release-pages.ts
      // releaseRoster builds (`agencyPath ?? "name:" + agencyName`): the agency
      // path, or "name:<agency name>" for an agency with no page. It joins a
      // republished officer to their agency_personnel row at that agency.
      link.setAttribute("data-agency-key", escapeText(assignment.agencyId));
      // With the start date and title the page shows for the row, they make
      // the row's assignmentKey (owner, 2026-12-22).
      link.setAttribute("data-start-date", escapeText(assignment.startDate));
      link.setAttribute("data-title", escapeText(assignment.title));
      link.textContent = name;
      officers.appendChild(link);
    }
    list.appendChild(item);
  }
}
export function renderPage(
  html: string,
  page: PageObject,
  path: string,
  roster: Roster,
  aliases: NewsAliases = {},
) {
  const doc = parse(html, { comment: true });
  let index = indexed.get(roster);
  if (!index) {
    index = indexRoster(roster);
    indexed.set(roster, index);
  }
  const instructions = Object.entries(page).map(([key, part]) => ({
    key,
    part,
    target: required(doc, part.target),
    template:
      "html" in part.template
        ? part.template.html
        : required(doc, part.template.fromOriginal).innerHTML,
  }));
  for (const { key, part, target, template } of instructions) {
    if (key === "news") {
      renderNews(target, template, part.data as NewsData, path, index, aliases);
      continue;
    }
    const fragment = parse(template);
    for (const slot of fragment.querySelectorAll("[data-part-text]")) {
      const name = slot.getAttribute("data-part-text")!,
        value = part.data[name];
      if (typeof value !== "string")
        throw new Error("Missing page text " + name);
      slot.textContent = value;
    }
    target.innerHTML = fragment.toString();
  }
  return doc.toString();
}
export async function publishPage(
  storage: NewsStorage,
  releaseId: string,
  path: string,
  roster: Roster,
  update: PageUpdate,
  publicationKey?: string,
  aliases: NewsAliases = {},
) {
  const key = pageKey(releaseId, "data", path);
  async function readPage(): Promise<{
    value: PageObject;
    etag: string | null;
  }> {
    const saved = await readSaved<PageObject>(
      storage,
      key,
      pageShape,
      `Delete it together with builds/${releaseId}/data/roster.json, in the order of ${RECOVERY}.`,
    );
    if (!saved) {
      // The first update of a page starts from the news the page already shows.
      const known = new Set(
        (roster.news[path] ?? []).map((article) => article.normalizedUrl),
      );
      const page = await storage.readPage(releaseId, path);
      for (const { occurrence } of parseNews(page.value))
        if (!known.has(normalizeCoverageUrl(occurrence.url)))
          throw new Error(
            `News on ${path} names only officers without a page: ${occurrence.url}`,
          );
    }
    return (
      saved ?? {
        etag: null,
        value: {
          news: {
            target: "[data-page-part='news']",
            template: {
              fromOriginal: "template[data-template='coverage-item']",
            },
            data: { articles: roster.news[path] ?? [] },
          },
        } satisfies PageObject,
      }
    );
  }
  const changedParts = new Set(Object.keys(update.parts ?? {}));
  if (update.articles || update.ranking) changedParts.add("news");
  for (;;) {
    const saved = await readPage();
    const applied = (part: string) =>
      saved.value[part]?.appliedPublications ?? [];
    // The receipt and its changes commit in one conditional page write. A
    // restarted batch must still render, but must not apply stale inputs twice.
    if (
      publicationKey &&
      [...changedParts].every((part) => applied(part).includes(publicationKey))
    )
      break;
    const next = mergePage(saved.value, update, aliases);
    if (publicationKey) {
      for (const part of changedParts) {
        next[part] = {
          ...next[part],
          appliedPublications: [...new Set([...applied(part), publicationKey])],
        };
      }
    } else {
      for (const part of changedParts) {
        if (applied(part).length)
          next[part] = { ...next[part], appliedPublications: applied(part) };
      }
    }
    if (
      (saved.etag !== null &&
        JSON.stringify(saved.value) === JSON.stringify(next)) ||
      (await storage.writeJson(key, next, saved.etag))
    )
      break;
  }
  // Capture the output version before reading the input. A concurrent publication
  // either blocks this write or follows it using data at least as recent.
  for (;;) {
    const current = await storage.readPage(releaseId, path);
    const saved = await readPage();
    const html = renderPage(current.value, saved.value, path, roster, aliases);
    if (!(await storage.writePage(releaseId, path, html, current.etag)))
      continue;
    if ((await readPage()).etag !== saved.etag) continue;
    await storage.makeVisible(releaseId, path);
    return;
  }
}
export async function publishDestinations(
  storage: NewsStorage,
  key: string,
  initial: PublicationBatch,
  roster: Roster,
): Promise<Record<string, string>> {
  async function checkpoint(): Promise<Stored<Checkpoint>> {
    const record = await readSaved<Checkpoint>(
      storage,
      key,
      checkpointShape,
      CHECKPOINT_RECOVERY,
    );
    if (!record) throw new Error("Missing publication checkpoint: " + key);
    return record;
  }
  let entry = await readSaved<Checkpoint>(
    storage,
    key,
    checkpointShape,
    CHECKPOINT_RECOVERY,
  );
  if (!entry) {
    await storage.writeJson(
      key,
      { ...initial, visible: {}, complete: false },
      null,
    );
    entry = await checkpoint();
  }
  const batch = entry.value;
  if (batch.complete) return batch.visible;
  const pinnedRoster =
    batch.releaseId === initial.releaseId
      ? roster
      : await releaseRoster(storage, batch.releaseId);
  const aliases = await saveNewsAliases(storage, batch.releaseId, [
    ...new Set(batch.destinations.flatMap((d) => d.update.articles ?? [])),
  ]);
  for (const { path, update } of batch.destinations) {
    await publishPage(
      storage,
      batch.releaseId,
      path,
      pinnedRoster,
      update,
      key,
      aliases,
    );
    const firstVisible = new Date().toISOString();
    for (;;) {
      const current = await checkpoint();
      if (
        current.value.visible[path] ||
        (await storage.writeJson(
          key,
          {
            ...current.value,
            visible: { ...current.value.visible, [path]: firstVisible },
          },
          current.etag,
        ))
      )
        break;
    }
  }
  for (;;) {
    const current = await checkpoint();
    if (
      current.value.complete ||
      (await storage.writeJson(
        key,
        { ...current.value, complete: true },
        current.etag,
      ))
    )
      return current.value.visible;
  }
}
