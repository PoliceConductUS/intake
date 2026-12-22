import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type {
  EmittedRecords,
  PersonnelQuery,
  TransformDeps,
  SourceTransform,
} from "../../../../src/cli/transform/source-transform.js";
import {
  checkAnswerCount,
  linkedPersonnel,
  resultsOf,
  NO_OFFICER_LINKED,
  whyNoLink,
} from "../../../lib/officer-results.js";
import { isRealDay } from "../../../../src/shared/names/agency-personnel-on-date.js";
import { z } from "zod";
import { zodProblems } from "../../../../src/shared/zod-problems.js";

const SOURCE = "com/youtube/policeactivity";

// The file envelope, checked with zod: a missing field is reported below, and
// a field of another type is a changed shape that stops the transform (owner,
// 2026-12-22). Each video is checked against videoShape in the loop.
const envelopeShape = z.object({
  agency: z
    .object({
      id: z.string().nullish(),
      name: z.string().nullish(),
      state: z.string().nullish(),
    })
    .nullish(),
  videos: z.array(z.unknown()).nullish(),
});

// Every field of a video read here. The acquire checks the search answer with
// zod (sources/lib/youtube.ts), so a video of another shape means that check
// was bypassed (owner, 2026-12-22: a changed shape never fails silently).
const videoShape = z
  .object({
    videoId: z.string().nullish(),
    url: z.string().nullish(),
    title: z.string().nullish(),
    description: z.string().nullish(),
    publishedAt: z.string().nullish(),
  })
  .passthrough();

// A named officer the publisher asserts, and the passage asserting it. Names are
// only ever CANDIDATES — the intake-owned resolver matches every person a text
// names with the agency's officers (owner, 2026-12-21), and for each person
// links the first officer that fits (design decision 23 of
// shared-officer-matching).
// The role prefix is case-insensitive (`(?i:…)`) so "Officer"/"OFFICER"/"officer"
// all match; the name stays Title-case so only capitalized name words are
// captured (it stops at the next lowercase word, e.g. "responds").
const OFFICER_MENTION =
  /\b(?i:officers?|deputies|deputy|sergeants?|sgt|detectives?|det|lieutenants?|lt|corporals?|cpl|troopers?|chiefs?|captains?|capt|sheriffs?|marshals?|patrol(?:man|woman|men)?)\.?\s+([A-Z][a-z]+(?:\s+[A-Z][a-z'.-]+){1,2})/g;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

// The distinct officer mentions in a video, each with its first supporting
// passage across the title and description.
function officerMentions(
  title: string,
  description: string,
): Array<{ name: string; passage: string }> {
  const found = new Map<string, string>();
  for (const field of [title, description]) {
    for (const match of field.matchAll(OFFICER_MENTION)) {
      const name = match[1].trim();
      if (found.has(name)) continue;
      found.set(name, match[0].trim());
    }
  }
  return [...found].map(([name, passage]) => ({ name, passage }));
}

function normalizedUrl(url: string): string {
  return url.trim().replace(/\/+$/, "").toLowerCase();
}

export const transform: SourceTransform = async ({
  paths,
  data,
  logger,
}: TransformDeps) => {
  const log = logger ?? { info() {} };
  if (data === undefined) {
    throw new Error(
      `${SOURCE}: transform requires a data context (DATABASE_URL) to resolve officers (ADR 0023).`,
    );
  }
  const envelopePaths = paths.filter((p) => p.endsWith(".videos.json"));
  const files =
    envelopePaths.length > 0
      ? envelopePaths
      : await collectEnvelopePaths(paths);

  const coverageLinks: EmittedRecords = {};
  const coverageLinkAgencyPersonnel: EmittedRecords = {};
  const fileOfVideo = new Map<string, string>();
  let read = 0;
  let emitted = 0;
  let noOfficerLinked = 0;
  const queries: PersonnelQuery[] = [];
  const found: {
    videoId: string;
    url: string;
    spec: Record<string, unknown>;
    mentions: { passage: string; query: number }[];
  }[] = [];

  for (const file of files) {
    const fitsEnvelope = envelopeShape.safeParse(
      JSON.parse(await readFile(file, "utf8")),
    );
    if (!fitsEnvelope.success)
      throw new Error(
        `${SOURCE}: ${file} does not have the expected shape (${zodProblems(fitsEnvelope.error)}).`,
      );
    const envelope = fitsEnvelope.data;
    const agencyId = text(envelope.agency?.id);
    const agencyName = text(envelope.agency?.name);
    if (agencyId === "" || agencyName === "") {
      throw new Error(`${SOURCE}: ${file} has no agency ID or name.`);
    }
    if (!Array.isArray(envelope.videos)) {
      throw new Error(`${SOURCE}: ${file} has no videos list.`);
    }

    for (const [index, rawVideo] of envelope.videos.entries()) {
      const fits = videoShape.safeParse(rawVideo);
      if (!fits.success)
        throw new Error(
          `${SOURCE}: ${file} video ${index + 1} does not have the expected shape (${zodProblems(fits.error)}) (invariant broken).`,
        );
      const video = fits.data;
      const videoId = text(video.videoId);
      const url = text(video.url);
      const title = text(video.title);
      const row = `${file} video ${index + 1} (${JSON.stringify(videoId)})`;
      if (videoId === "" || url === "" || title === "") {
        throw new Error(`${SOURCE}: ${row} has no video ID, URL or title.`);
      }
      // A missing description is an empty one.
      const description = video.description ?? "";
      // The whole value must be a real day; a year or a month alone is not,
      // since a video is published on one day.
      const published = text(video.publishedAt);
      if (!isRealDay(published)) {
        throw new Error(
          `${SOURCE}: ${row} has a published date that is not a real day: ${JSON.stringify(video.publishedAt)}.`,
        );
      }
      const publishedAt = published.slice(0, 10);

      // Every officer the video names is looked for at the agency of this file
      // (fixed by acquire); the resolver merges the agencies of one video's
      // queries for the same text (design decisions 1 and 24; ruling B,
      // owner, 2026-12-22).
      const mentions = officerMentions(title, description).map(
        ({ name, passage }) => {
          queries.push({
            record: videoId,
            agencyIds: [agencyId],
            text: name,
            recordDate: { value: publishedAt, kind: "event" },
          });
          return { passage, query: queries.length - 1 };
        },
      );
      const spec = {
        url,
        normalized_url: normalizedUrl(url),
        title,
        source_name: "PoliceActivity",
        published_at: publishedAt,
        // The publisher's framing, kept as an attributed claim (#52).
        notes: description.trim() || null,
      };
      // A video in several agency files is one record: its copies must
      // match, and it is counted, logged and linked once (decision 20). The
      // resolver already tried its texts against every agency it was found
      // under (ruling B).
      const earlier = fileOfVideo.get(videoId);
      if (earlier !== undefined) {
        const first = found.find((entry) => entry.videoId === videoId)!;
        if (!isDeepStrictEqual(first.spec, spec))
          throw new Error(
            `${SOURCE}: video ${videoId} in ${file} differs from the same video in ${earlier}.`,
          );
        continue;
      }
      fileOfVideo.set(videoId, file);
      found.push({ videoId, url, spec, mentions });
    }
  }
  // Each video once, however many agency files hold it.
  read = found.length;

  const matched = await data.resolvePersonnel(queries);
  checkAnswerCount(matched, queries.length, SOURCE);
  for (const { videoId, url, spec, mentions } of found) {
    const resolved = new Map<string, string>();
    const answers = mentions.map(({ passage, query }) => ({
      passage,
      results: resultsOf(matched, query, SOURCE),
    }));
    for (const { passage, results } of answers)
      for (const agencyPersonnelId of linkedPersonnel(results))
        if (!resolved.has(agencyPersonnelId))
          resolved.set(agencyPersonnelId, passage);
    if (resolved.size === 0) {
      noOfficerLinked += 1;
      log.info(
        `${SOURCE}: video ${videoId} (${url}) left out: ${NO_OFFICER_LINKED}: ${whyNoLink(answers.flatMap(({ results }) => results))}.`,
      );
      continue;
    }
    coverageLinks[videoId] = { spec };
    for (const [agencyPersonnelId, passage] of resolved) {
      coverageLinkAgencyPersonnel[`${videoId}|${agencyPersonnelId}`] = {
        spec: {
          coverage_link_id: videoId,
          agency_personnel_id: agencyPersonnelId,
          confidence: "named-in-video",
          notes: passage,
        },
      };
    }
    emitted += 1;
  }

  log.info(
    `${SOURCE}: ${Object.keys(coverageLinks).length} videos with a resolved officer, ` +
      `${Object.keys(coverageLinkAgencyPersonnel).length} video-officer links`,
  );

  return {
    artifacts: [
      { kind: "CoverageLinks", records: coverageLinks },
      {
        kind: "CoverageLinkAgencyPersonnel",
        records: coverageLinkAgencyPersonnel,
      },
    ],
    accounting: [
      {
        input: "videos",
        read,
        emitted,
        reported: 0,
        notSelected: { [NO_OFFICER_LINKED]: noOfficerLinked },
      },
    ],
  };
};

async function collectEnvelopePaths(paths: string[]): Promise<string[]> {
  const files: string[] = [];
  for (const base of paths) {
    for (const entry of await readdir(base)) {
      if (entry.endsWith(".videos.json")) files.push(path.join(base, entry));
    }
  }
  return files;
}
