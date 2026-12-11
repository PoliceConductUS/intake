import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "node-html-parser";
import { z } from "zod";
import type { SourceAcquire } from "../../../../src/cli/transform/source-transform.js";
import { ArticleFacts, readArticles } from "./read-articles.js";
import {
  readSpreadsheet,
  spreadsheets,
  type SourceRow,
} from "./spreadsheet.js";

export const digest = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
export type Article = {
  url: string;
  retrievedAt: string;
  status: number | null;
  finalUrl: string | null;
  bodyFile: string | null;
  sha256: string | null;
  textFile: string | null;
  title: string | null;
  error: string | null;
};

export function articleText(body: Buffer): {
  title: string | null;
  text: string;
} {
  const root = parse(body.toString("utf8"));
  const title = root.querySelector("title")?.textContent.trim() || null;
  root
    .querySelectorAll("script,style,noscript,nav,footer,header")
    .forEach((node) => node.remove());
  const text = root.structuredText.replace(/\s+/g, " ").trim();
  return { title, text };
}

export async function acquireArticles(
  urls: string[],
  dir: string,
  request: (url: string) => Promise<Response> = (url) =>
    fetch(url, { signal: AbortSignal.timeout(20_000) }),
  log: (message: string) => void = () => {},
): Promise<Article[]> {
  await mkdir(path.join(dir, "articles"), { recursive: true });
  const results: Article[] = [];
  // Bound simultaneous requests; persist each result before the next batch.
  for (let offset = 0; offset < urls.length; offset += 6) {
    const batch = await Promise.all(
      urls.slice(offset, offset + 6).map(async (url): Promise<Article> => {
        const id = digest(url);
        const result: Article = {
          url,
          retrievedAt: new Date().toISOString(),
          status: null,
          finalUrl: null,
          bodyFile: null,
          sha256: null,
          textFile: null,
          title: null,
          error: null,
        };
        let response: Response;
        let body: Buffer;
        try {
          response = await request(url);
          body = Buffer.from(await response.arrayBuffer());
        } catch (error) {
          result.error = String(error);
          await writeFile(
            path.join(dir, "articles", `${id}.json`),
            JSON.stringify(result, null, 2),
          );
          return result;
        }
        result.status = response.status;
        result.finalUrl = response.url || url;
        result.bodyFile = `articles/${id}.html`;
        result.sha256 = digest(body);
        await writeFile(path.join(dir, result.bodyFile), body);
        if (!response.ok) result.error = `HTTP ${response.status}`;
        else {
          const { title, text } = articleText(body);
          result.title = title;
          result.textFile = `articles/${id}.txt`;
          await writeFile(path.join(dir, result.textFile), text);
        }
        await writeFile(
          path.join(dir, "articles", `${id}.json`),
          JSON.stringify(result, null, 2),
        );
        return result;
      }),
    );
    results.push(...batch);
    log(
      `Retrieved ${results.length}/${urls.length} articles; ${results.filter((r) => r.error !== null).length} unavailable`,
    );
  }
  return results;
}

export const FACTS_FILE = "article-facts.json";

/**
 * The facts in earlier downloads; a later directory's entry wins. Facts whose
 * shape is no longer the current one are left out, so their articles are read
 * again.
 */
async function previousFacts(
  dirs: readonly string[],
  log: (message: string) => void,
): Promise<ArticleFacts[]> {
  const byUrl = new Map<string, ArticleFacts>();
  for (const dir of dirs) {
    let contents: string;
    try {
      contents = await readFile(path.join(dir, FACTS_FILE), "utf8");
    } catch (error) {
      // An acquisition that stopped early has no facts file.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    const entries = z.array(z.unknown()).parse(JSON.parse(contents));
    const current = entries.flatMap(
      (entry) => ArticleFacts.safeParse(entry).data ?? [],
    );
    if (current.length < entries.length)
      log(
        `Reading again the articles of ${entries.length - current.length} records with another shape in ${dir}`,
      );
    for (const facts of current) byUrl.set(facts.url, facts);
  }
  return [...byUrl.values()];
}

export const acquire: SourceAcquire = async ({
  sourceDir,
  previousSourceDirs = [],
  clients,
  logger,
}) => {
  await mkdir(sourceDir, { recursive: true });
  const rowsRead: SourceRow[] = [];
  for (const { year, url, exportUrl } of spreadsheets) {
    const response = await fetch(exportUrl, {
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok)
      throw new Error(`Spreadsheet download: ${year}: HTTP ${response.status}`);
    const download = await response.arrayBuffer();
    const rows = await readSpreadsheet(download);
    const bytes = Buffer.from(download);
    const yearDir = path.join(sourceDir, String(year));
    await mkdir(yearDir, { recursive: true });
    const file = path.join(yearDir, "source.xlsx");
    await writeFile(file, bytes);
    await writeFile(
      path.join(yearDir, "spreadsheet.json"),
      JSON.stringify(
        {
          year,
          url,
          exportUrl,
          retrievedAt: new Date().toISOString(),
          sha256: digest(bytes),
          rows,
        },
        null,
        2,
      ),
    );
    rowsRead.push(...rows);
  }
  const log = (message: string) => logger?.info(message);
  const articles = await acquireArticles(
    [...new Set(rowsRead.flatMap((row) => row.url ?? []))],
    sourceDir,
    undefined,
    log,
  );
  await writeFile(
    path.join(sourceDir, "articles.json"),
    JSON.stringify(articles, null, 2),
  );
  await writeFile(
    path.join(sourceDir, FACTS_FILE),
    JSON.stringify(
      await readArticles(
        articles,
        rowsRead,
        sourceDir,
        clients.claudeCode,
        await previousFacts(previousSourceDirs, log),
        log,
      ),
      null,
      2,
    ),
  );
};
