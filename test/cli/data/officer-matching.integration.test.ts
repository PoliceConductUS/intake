import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { createCommandDirectory } from "../../../src/cli/command-directory.js";
import { writeCommandPointer } from "../../../src/cli/state/command-pointer.js";
import { recordCompletedAcquisition } from "../../../src/cli/acquire/acquisition-completion.js";
import { runIntake } from "../../../src/cli/index.js";
import { createSourceNameToCanonicalIdLedger } from "../../../src/cli/state/source-name-to-canonical-id/index.js";
import {
  completeTransform,
  requireTransformCompletion,
} from "../../../src/cli/state/transform-completion.js";
import {
  buildArtifactsEnvelope,
  type SourceManifest,
} from "../../../src/cli/transform/source-transform.js";
import { Artifacts } from "../../../src/shared/io/Artifacts.js";
import {
  startIntakeDatabase,
  type IntakeDatabase,
} from "../database/intake-postgres.js";

const roster = "org/policeconduct/manual";
const videos = "com/youtube/policeactivity";

// Stands in for the `claude` program, so no test asks the real one. Each
// question (every call but `auth`) appends its input, as one JSON line, to
// `asked`. Each line of the question gets an answer: a line with "Street" is
// not a name, and any other is John Smith.
const claude = (loggedIn: boolean, asked: string) => `#!/usr/bin/env node
const fs = require("node:fs");
if (process.argv[2] === "auth") {
  console.log(${JSON.stringify(JSON.stringify({ loggedIn, authMethod: "claude.ai" }))});
  process.exit(0);
}
const input = fs.readFileSync(0, "utf8");
fs.appendFileSync(${JSON.stringify(asked)}, JSON.stringify(input) + "\\n");
const answers = [...input.matchAll(/^(\\d+): (.*)$/gm)].map(([, line, text]) =>
  text.includes("Street")
    ? { line: Number(line), type: "not-name" }
    : { line: Number(line), type: "name", names: ["John Smith"] },
);
console.log(JSON.stringify({
  subtype: "success",
  is_error: false,
  structured_output: { answers },
  modelUsage: { "test-model": {} },
}));
`;

describe("officer matching through the data CLI", () => {
  let db: IntakeDatabase;
  let workspace: string;

  beforeAll(async () => {
    db = await startIntakeDatabase();
    workspace = await mkdtemp(path.join(tmpdir(), "officer-matching-"));
    vi.stubEnv("INTAKE_WORKSPACE", workspace);
    vi.stubEnv("DATABASE_URL", db.connectionString);
    const bin = path.join(workspace, "bin");
    await mkdir(bin);
    vi.stubEnv("PATH", `${bin}${path.delimiter}${process.env.PATH}`);
  }, 180_000);
  afterAll(async () => {
    vi.unstubAllEnvs();
    await db?.stop();
    if (workspace) await rm(workspace, { recursive: true, force: true });
  });

  const askedFile = () => path.join(workspace, "bin", "asked");
  async function questions(): Promise<number> {
    try {
      return (await readFile(askedFile(), "utf8")).split("\n").filter(Boolean)
        .length;
    } catch {
      return 0;
    }
  }
  async function setClaude(loggedIn: boolean) {
    const file = path.join(workspace, "bin", "claude");
    await writeFile(file, claude(loggedIn, askedFile()));
    await chmod(file, 0o755);
  }
  async function command(...args: string[]) {
    const result = await runIntake(["data", ...args]);
    expect(result, result.stderr).toMatchObject({ exitCode: 0 });
  }
  async function importRoster(artifacts: SourceManifest["artifacts"]) {
    const transform = await createCommandDirectory(process.env, {
      namespace: roster,
      args: ["data", "transform", roster],
    });
    const written = await Artifacts.write(
      transform.outputDirectory,
      buildArtifactsEnvelope(roster, transform.commandName, {
        accounting: [],
        artifacts,
      }),
    );
    await completeTransform(
      path.join(workspace, "state", roster),
      written.path,
      null,
    );
    await command("generate", roster);
    await command("up");
  }
  // The records of the latest transform of the videos source, by kind.
  async function manifestRecords() {
    const artifacts = await Artifacts.read(
      await requireTransformCompletion(workspace, videos),
    );
    return artifacts.spec.artifacts.map(({ kind, spec }) => ({ kind, spec }));
  }

  async function importVideos() {
    await command("transform", videos);
    await command("generate", videos);
    await command("up");
    return (
      await db.query(
        `select link.url, coalesce(person.last_name, '') as officer
           from public.coverage_links as link
           left join public.coverage_link_agency_personnel as named
             on named.coverage_link_id = link.id
           left join public.agency_personnel as agency_personnel_row
             on agency_personnel_row.id = named.agency_personnel_id
           left join public.personnel as person on person.id = agency_personnel_row.personnel_id
          order by link.url`,
      )
    ).rows;
  }

  test("a link AI could not settle is added when the same acquisition is imported again", async () => {
    const location = (id: string, level: string, parent: string | null) => ({
      spec: {
        location_path_id: id,
        path: id,
        level,
        state_code: level === "state" ? "ZZ" : null,
        display_name: "Test City",
        parent_location_path_id: parent,
      },
    });
    const person = (first_name: string, last_name: string) => ({
      spec: { first_name, last_name },
    });
    const agencyPersonnelRow = (personnel_id: string) => ({
      spec: {
        agency_id: "agency",
        personnel_id,
        start_date: "2020-01-01",
        end_date: null,
        title: "Officer",
        labels: [],
      },
    });
    await importRoster([
      {
        kind: "LocationPaths",
        records: {
          "/aa/": location("/aa/", "state", null),
          "/aa/bb/": location("/aa/bb/", "place", "/aa/"),
        },
      },
    ]);
    await importRoster([
      {
        kind: "Agencies",
        records: {
          agency: {
            spec: {
              id: "agency",
              name: "Test Police Department",
              state: "TX",
              city: "Test City",
              address: "1 Main St",
              zip_code: "75001",
              location_path_id: (
                await db.query(
                  "select location_path_id from public.location_path where level = 'place'",
                )
              ).rows[0]!.location_path_id,
              latitude: 32.8,
              longitude: -96.8,
            },
          },
        },
      },
      {
        kind: "Personnel",
        records: {
          smith: person("John", "Smith"),
          jones: person("Ann", "Jones"),
        },
      },
      {
        kind: "AgencyPersonnel",
        records: {
          "agency-personnel-smith": agencyPersonnelRow("smith"),
          "agency-personnel-jones": agencyPersonnelRow("jones"),
        },
      },
    ]);

    const agencyId = await createSourceNameToCanonicalIdLedger({
      rootDir: workspace,
    }).sourceIdFor(
      videos,
      "Agency",
      (await db.query("select id from public.agency")).rows[0]!.id as string,
    );
    const video = (videoId: string, title: string) => ({
      videoId,
      title,
      description: "",
      publishedAt: "2024-03-05T00:00:00Z",
      channelId: "channel",
      url: `https://www.youtube.com/watch?v=${videoId}`,
    });
    const acquired = await createCommandDirectory(process.env, {
      namespace: videos,
      args: ["data", "acquire", videos],
    });
    await writeFile(
      path.join(acquired.outputDirectory, "agency.videos.json"),
      JSON.stringify({
        agency: { id: agencyId, name: "Test Police Department", state: "TX" },
        videos: [
          video("a", "Officer Ann Jones on patrol"),
          video("b", "Officer John Smith Shoots"),
          // Read by AI with Smith as a candidate, and linked to nobody, so no
          // match is saved for it (decision 25): only AI's saved answer
          // keeps the third run from asking again.
          video("c", "Officer Smith John Street"),
        ],
      }),
    );
    await writeCommandPointer(
      path.join(workspace, "state", videos),
      "acquire",
      { latest: path.relative(workspace, acquired.outputDirectory) },
    );
    await recordCompletedAcquisition(acquired.outputDirectory);

    await setClaude(false);
    const jones = { url: video("a", "").url, officer: "Jones" };
    expect(await importVideos()).toEqual([jones]);

    await setClaude(true);
    const both = [jones, { url: video("b", "").url, officer: "Smith" }];
    expect(await importVideos()).toEqual(both);
    const withAi = await manifestRecords();

    // Claude is logged in but not asked again. Video b repeats through its
    // saved match (decision 25); video c, which links nobody and has no saved
    // match, repeats through AI's saved answer (spec "Names read by AI").
    const asked = await questions();
    expect(await readFile(askedFile(), "utf8")).toContain("Smith John Street");
    expect(await importVideos()).toEqual(both);
    expect(await manifestRecords()).toEqual(withAi);
    expect(await questions()).toBe(asked);
  }, 180_000);
});
