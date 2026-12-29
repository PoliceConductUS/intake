import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type {
  SourceTransform,
  EmittedRecords,
  PersonnelQuery,
  PersonnelResult,
} from "../../../../src/cli/transform/source-transform.js";
import {
  checkAnswerCount,
  linkedPersonnel,
  NO_OFFICER_LINKED,
  resultsOf,
  whyNoLink,
} from "../../../lib/officer-results.js";
import { stateAuthorityRecords } from "../../../lib/state-authority-findings.js";
import type { Finding } from "../../../../src/shared/data-annotations.js";
import { articleText, digest, FACTS_FILE, type Article } from "./acquire.js";
import {
  accusedOfficers,
  ArticleFacts,
  publishedOn,
  type AccusedOfficer,
} from "./read-articles.js";
import type { SourceRow } from "./spreadsheet.js";
import { zodProblems } from "../../../../src/shared/zod-problems.js";

// The saved acquisition files, checked with zod against the types the
// acquire writes: a field that is missing, or of another type, is a changed
// shape that stops the transform (owner, 2026-12-22).
const nullableText = z.string().nullable();
const articlesShape: z.ZodType<Article[]> = z.array(
  z.object({
    url: z.string(),
    retrievedAt: z.string(),
    status: z.number().int().nullable(),
    finalUrl: nullableText,
    bodyFile: nullableText,
    sha256: nullableText,
    textFile: nullableText,
    title: nullableText,
    error: nullableText,
  }),
);
const spreadsheetShape: z.ZodType<{ url: string; rows: SourceRow[] }> =
  z.object({
    url: z.string(),
    rows: z.array(
      z.object({
        row: z.number().int(),
        name: z.string(),
        title: z.string(),
        state: z.string(),
        category: z.string(),
        outcome: z.string(),
        linkText: z.string(),
        url: nullableText,
      }),
    ),
  });

function savedFile<T extends z.ZodType>(
  schema: T,
  file: string,
  raw: string,
): z.infer<T> {
  const fits = schema.safeParse(JSON.parse(raw));
  if (!fits.success)
    throw new Error(
      `${SOURCE}: ${path.basename(file)} does not have the expected shape (${zodProblems(fits.error)}).`,
    );
  return fits.data;
}

const SOURCE = "org/psvproject/arrest-tracker";
const EMITTED = "emitted";
const ARTICLE_UNAVAILABLE = "article could not be retrieved";
const ARTICLE_NOT_READ = "article not read";
const NO_OFFICER_IDENTITY = "article supports no officer identity";
const TOTAL_ROW = "total row";
const HEADING_ROW = "heading row";
const LINK_ONLY_ROW = "row with only a link";
type Reason =
  | typeof ARTICLE_UNAVAILABLE
  | typeof ARTICLE_NOT_READ
  | typeof NO_OFFICER_IDENTITY
  | typeof NO_OFFICER_LINKED
  | typeof TOTAL_ROW
  | typeof HEADING_ROW
  | typeof LINK_ONLY_ROW;

// A row that holds a link and nothing else: it is counted and builds no
// record (owner, 2026-11-19).
const linkOnly = (row: SourceRow): boolean =>
  row.url !== null &&
  [row.name, row.title, row.state, row.category, row.outcome].every(
    (cell) => !cell,
  );

// A row with only a name that ends in ":": a total row when a number follows
// ("Year to Date: 414", "Year End: 388"), else a heading row ("Investigation
// Without Outcome:") (owner, 2026-12-21).
const sheetRow = (
  row: SourceRow,
): typeof TOTAL_ROW | typeof HEADING_ROW | undefined => {
  if (
    ![row.title, row.state, row.category, row.outcome, row.linkText].every(
      (cell) => !cell,
    )
  )
    return undefined;
  if (/:\s*\d+$/.test(row.name)) return TOTAL_ROW;
  if (/:$/.test(row.name)) return HEADING_ROW;
  return undefined;
};

export const transform: SourceTransform = async ({
  paths,
  state,
  data,
  logger,
}) => {
  if (!data?.resolveAgency)
    throw new Error("Article mapping requires agency and personnel resolvers");
  const sheets = paths.filter(
    (file) => path.basename(file) === "spreadsheet.json",
  );
  if (!sheets.length) throw new Error("Missing acquired spreadsheet.json");
  const articleFile = paths.find(
    (file) => path.basename(file) === "articles.json",
  );
  if (!articleFile) throw new Error("Missing acquired articles.json");
  const root = path.dirname(articleFile);
  const articles = savedFile(
    articlesShape,
    articleFile,
    await readFile(articleFile, "utf8"),
  );
  const workbooks = await Promise.all(
    sheets.sort().map(async (file) => {
      const sheet = savedFile(
        spreadsheetShape,
        file,
        await readFile(file, "utf8"),
      );
      if (!sheet.url) throw new Error("Missing spreadsheet URL");
      return {
        ...sheet,
        file: path.relative(root, file).split(path.sep).join("/"),
      };
    }),
  );
  const articleFacts = z
    .array(ArticleFacts)
    .parse(JSON.parse(await readFile(path.join(root, FACTS_FILE), "utf8")));
  const byUrl = new Map(articleFacts.map((facts) => [facts.url, facts]));
  if (byUrl.size !== articleFacts.length)
    throw new Error(`${SOURCE}: ${FACTS_FILE} repeats an article URL`);
  const acquired = new Set(articles.map((article) => article.url));
  if (acquired.size !== articles.length)
    throw new Error(`${SOURCE}: articles.json repeats an article URL`);
  for (const { url } of articleFacts)
    if (!acquired.has(url))
      throw new Error(
        `${SOURCE}: ${FACTS_FILE} entry is not in articles.json: ${url}`,
      );
  const outcomeOf = new Map<string, typeof EMITTED | Reason>();
  const links: EmittedRecords = {};
  const associations: EmittedRecords = {};
  // The entries of each article, in the order of the articles.
  const reports: unknown[][] = [];
  // An officer's query, or why the name does not go to the matcher.
  type Named = { officer: AccusedOfficer } & (
    | {
        query: number;
        // The person's agencies, each with its state and source ID, when the
        // article gives more than one job held during the conduct.
        agencies: { agency: string; state: string; agencyId: string }[];
      }
    | { status: "agency-state-unknown" | "agency-unresolved" | "name-blank" }
  );
  const queries: PersonnelQuery[] = [];
  const read: {
    article: Article;
    references: { url: string; rows: number[] }[];
    named: Named[];
    report: unknown[];
  }[] = [];
  for (const article of articles) {
    const report: unknown[] = [];
    reports.push(report);
    const citing = workbooks.map(({ url, rows }) => ({
      url,
      rows: rows.filter((row) => row.url === article.url),
    }));
    if (!citing.some(({ rows }) => rows.length))
      throw new Error(
        `${SOURCE}: no workbook row cites the article ${article.url}`,
      );
    const references = citing
      .map(({ url, rows }) => ({
        url,
        rows: rows.filter((row) => !linkOnly(row)).map((row) => row.row),
      }))
      .filter((reference) => reference.rows.length);
    // An article cited only by rows that hold only a link builds no record.
    if (!references.length) continue;
    const facts = byUrl.get(article.url);
    if (article.error || !article.textFile || !article.bodyFile) {
      report.push({
        url: article.url,
        spreadsheets: references,
        status: "article-unavailable",
        error: article.error,
      });
      outcomeOf.set(article.url, ARTICLE_UNAVAILABLE);
      continue;
    }
    if (!facts) {
      report.push({
        url: article.url,
        spreadsheets: references,
        status: "article-not-read",
      });
      outcomeOf.set(article.url, ARTICLE_NOT_READ);
      continue;
    }
    const body = await readFile(path.join(root, article.bodyFile));
    if (digest(body) !== article.sha256 || facts.sha256 !== article.sha256)
      throw new Error(`Article digest changed: ${article.url}`);
    const { text } = articleText(body);
    const officers = accusedOfficers(facts);
    outcomeOf.set(
      article.url,
      officers.length === 0 ? NO_OFFICER_IDENTITY : NO_OFFICER_LINKED,
    );
    for (const date of new Set(
      officers.flatMap((officer) => officer.skippedDates),
    ))
      logger?.info(
        `${SOURCE}: ${article.url} gives a date of the conduct that is not a date: ${JSON.stringify(date)}.`,
      );
    if (facts.publishedOn !== null && publishedOn(facts) === null)
      logger?.info(
        `${SOURCE}: ${article.url} gives a publication date that is not a date: ${JSON.stringify(facts.publishedOn)}.`,
      );
    // Each officer whose query uses the publication date, logged once.
    const onPublished = new Set<string>();
    const named: Named[] = [];
    // One query for each person (article and text), with all the person's
    // agencies, so the person's results are handled once.
    const queryOf = new Map<string, Extract<Named, { query: number }>>();
    for (const officer of officers) {
      if (officer.passages.some((passage) => !text.includes(passage)))
        throw new Error(`Unsupported article passage: ${article.url}`);
      // A name of only spaces is not sent to the matcher (owner, 2026-12-22).
      if (officer.name.trim() === "") {
        named.push({ officer, status: "name-blank" });
        continue;
      }
      if (officer.state === null) {
        named.push({ officer, status: "agency-state-unknown" });
        continue;
      }
      const agency = await data.resolveAgency({
        agencyName: officer.agency,
        state: officer.state,
      });
      if (agency === null) {
        named.push({ officer, status: "agency-unresolved" });
        continue;
      }
      if (
        officer.conductDate === null &&
        officer.recordDate !== null &&
        !onPublished.has(officer.name)
      ) {
        onPublished.add(officer.name);
        logger?.info(
          `${SOURCE}: ${article.url} gives no date of the conduct by ${officer.name} that can be read, so the article's publication date ${officer.recordDate} is used for officer matching.`,
        );
      }
      const earlier = queryOf.get(officer.name);
      if (earlier !== undefined) {
        const query = queries[earlier.query]!;
        if (!query.agencyIds.includes(agency.agencyId))
          queries[earlier.query] = {
            ...query,
            agencyIds: [...query.agencyIds, agency.agencyId],
          };
        if (
          !earlier.agencies.some(
            (listed) =>
              listed.agency === officer.agency &&
              listed.state === officer.state,
          )
        )
          earlier.agencies.push({
            agency: officer.agency,
            state: officer.state,
            agencyId: agency.agencyId,
          });
        earlier.officer = {
          ...earlier.officer,
          passages: [
            ...new Set([...earlier.officer.passages, ...officer.passages]),
          ],
        };
        continue;
      }
      const entry: Extract<Named, { query: number }> = {
        officer,
        query: queries.length,
        agencies: [
          {
            agency: officer.agency,
            state: officer.state,
            agencyId: agency.agencyId,
          },
        ],
      };
      queryOf.set(officer.name, entry);
      named.push(entry);
      queries.push({
        record: article.url,
        agencyIds: [agency.agencyId],
        text: officer.name,
        recordDate:
          officer.recordDate === null
            ? null
            : { value: officer.recordDate, kind: "event" },
      });
    }
    if (officers.length === 0)
      report.push({
        url: article.url,
        spreadsheets: references,
        status: "no-supported-officer-identity",
      });
    else read.push({ article, references, named, report });
  }

  const matched = await data.resolvePersonnel(queries);
  checkAnswerCount(matched, queries.length, SOURCE);
  for (const { article, references, named, report } of read) {
    const all: PersonnelResult[] = [];
    const notAsked: string[] = [];
    for (const entry of named) {
      const {
        recordDate: _date,
        skippedDates: _skipped,
        conductDate: _conduct,
        ...officer
      } = entry.officer;
      // A linked entry names the linked row's own agency (ruling P, owner,
      // 2026-12-22); an entry with no link lists all the person's agencies
      // when there are several (the design's choice).
      const { agency: _agency, state: _state, ...unplaced } = officer;
      const several =
        "agencies" in entry && entry.agencies.length > 1
          ? entry.agencies
          : undefined;
      const reported = {
        url: article.url,
        spreadsheets: references,
        ...(several === undefined
          ? officer
          : {
              ...unplaced,
              agencies: several.map(({ agency, state }) => ({
                agency,
                state,
              })),
            }),
      };
      const placed = async (agencyPersonnelId: string) => {
        if (several === undefined) return reported;
        if (data.agencyOfPersonnel === undefined)
          throw new Error(
            `${SOURCE}: the transform data context has no agencyOfPersonnel.`,
          );
        const agencyId = await data.agencyOfPersonnel(agencyPersonnelId);
        const own = several.find((listed) => listed.agencyId === agencyId);
        if (own === undefined)
          throw new Error(
            `${SOURCE}: ${article.url}: agency_personnel row ${agencyPersonnelId} is at agency ${agencyId}, which is not one of ${officer.name}'s agencies (invariant broken).`,
          );
        return {
          url: article.url,
          spreadsheets: references,
          ...unplaced,
          agency: own.agency,
          state: own.state,
        };
      };
      if ("status" in entry) {
        report.push({
          ...reported,
          status: entry.status,
          agencyPersonnelId: null,
        });
        // A blank name is not counted: an article with only blank names
        // logs "no name found" (decision 20).
        if (entry.status !== "name-blank")
          notAsked.push(
            entry.status === "agency-unresolved"
              ? "agency not found"
              : "state unknown",
          );
        continue;
      }
      const results = resultsOf(matched, entry.query, SOURCE);
      all.push(...results);
      for (const result of results)
        report.push(
          "agencyPersonnelId" in result
            ? {
                ...(await placed(result.agencyPersonnelId)),
                status: "mapped",
                agencyPersonnelId: result.agencyPersonnelId,
              }
            : {
                ...reported,
                status: "officer-unresolved",
                reason: result.reason,
                agencyPersonnelId: null,
              },
        );
      for (const agencyPersonnelId of linkedPersonnel(results)) {
        if (!article.title?.trim())
          throw new Error(`Article title unavailable: ${article.url}`);
        outcomeOf.set(article.url, EMITTED);
        const key = digest(article.url);
        const provenance = [
          ...references.map(
            (ref) => `${ref.url}; GENERAL rows ${ref.rows.join(", ")}`,
          ),
          `article SHA-256 ${article.sha256}`,
        ].join("; ");
        links[key] = {
          spec: {
            url: article.url,
            normalized_url: article.url
              .trim()
              .replace(/\/+$/, "")
              .toLowerCase(),
            title: article.title,
            source_name: new URL(article.url).hostname,
            notes: provenance,
          },
        };
        associations[`${key}|${agencyPersonnelId}`] = {
          spec: {
            coverage_link_id: key,
            agency_personnel_id: agencyPersonnelId,
            confidence: "named-in-article",
            notes: `${officer.passages.join("\n")}\n${provenance}`,
          },
        };
      }
    }
    if (outcomeOf.get(article.url) === NO_OFFICER_LINKED)
      logger?.info(
        `${SOURCE}: ${article.url} left out: ${NO_OFFICER_LINKED}: ${whyNoLink(all, notAsked)}.`,
      );
  }
  const states = new Set<string>();
  const leftOut = new Map<string, Finding[]>();
  let rowsRead = 0;
  let emitted = 0;
  let reported = 0;
  const notSelected: Record<Reason, number> = {
    [ARTICLE_UNAVAILABLE]: 0,
    [ARTICLE_NOT_READ]: 0,
    [NO_OFFICER_IDENTITY]: 0,
    [NO_OFFICER_LINKED]: 0,
    [TOTAL_ROW]: 0,
    [HEADING_ROW]: 0,
    [LINK_ONLY_ROW]: 0,
  };
  for (const { file, url, rows } of workbooks) {
    for (const row of rows) {
      rowsRead += 1;
      if (row.state !== "") states.add(row.state);
      const place = `${file} GENERAL row ${row.row}`;
      if (row.url === null) {
        const kind = sheetRow(row);
        if (kind !== undefined) {
          notSelected[kind] += 1;
          continue;
        }
        if (row.state === "")
          throw new Error(
            `${SOURCE}: ${place} has an empty link cell and names no state: ${JSON.stringify(row.name)}`,
          );
        leftOut.set(row.state, [
          ...(leftOut.get(row.state) ?? []),
          {
            code: "tracker-entry-without-link",
            type: "warning",
            field: "coverage_links",
            value: {
              name: row.name,
              title: row.title,
              state: row.state,
              category: row.category,
              outcome: row.outcome,
            },
            message: `The Police Sexual Violence Project arrest tracker lists ${row.name === "" ? "an officer" : row.name} in ${row.state} with no link to a news report, so the entry is not listed here.`,
            evidence: [{ workbook: url, sheet: "GENERAL", row: row.row }],
            source_namespace: SOURCE,
            source_record_id: `${file}#${row.row}`,
          },
        ]);
        reported += 1;
        continue;
      }
      if (!acquired.has(row.url))
        throw new Error(
          `${SOURCE}: ${place} cites an article that is not in articles.json: ${row.url}`,
        );
      if (linkOnly(row)) {
        notSelected[LINK_ONLY_ROW] += 1;
        continue;
      }
      const outcome = outcomeOf.get(row.url);
      if (outcome === undefined)
        throw new Error(
          `${SOURCE}: ${place} has no outcome for its article ${row.url} (invariant broken).`,
        );
      if (outcome === EMITTED) emitted += 1;
      else notSelected[outcome] += 1;
    }
  }
  await mkdir(state, { recursive: true });
  await writeFile(
    path.join(state, "mapping-report.json"),
    JSON.stringify(reports.flat(), null, 2),
  );
  logger?.info(
    `${articles.length} articles; ${Object.keys(links).length} mapped articles; ${Object.keys(associations).length} officer associations; details: ${path.join(state, "mapping-report.json")}`,
  );
  return {
    artifacts: [
      { kind: "CoverageLinks", records: links },
      { kind: "CoverageLinkAgencyPersonnel", records: associations },
      {
        kind: "LicensingAuthorities",
        records: stateAuthorityRecords(states, leftOut),
      },
    ],
    accounting: [
      { input: "GENERAL rows", read: rowsRead, emitted, reported, notSelected },
    ],
  };
};
