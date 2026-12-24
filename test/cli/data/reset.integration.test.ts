import { completeTransform } from "../../../src/cli/state/transform-completion.js";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { parse as parseYaml } from "yaml";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import { resetData } from "../../../src/cli/data/reset.js";
import { runIntake } from "../../../src/cli/index.js";
import { createCommandDirectory } from "../../../src/cli/command-directory.js";
import { buildArtifactsEnvelope } from "../../../src/cli/transform/source-transform.js";
import { sourceStateDir } from "../../../src/cli/transform/state.js";
import { Artifacts } from "../../../src/shared/io/Artifacts.js";
import { persistSourceNameToCanonicalIds } from "../../../src/cli/state/source-name-to-canonical-id/index.js";
import { appendEntry } from "../../../sources/org/policeconduct/manual/chain.js";
import {
  startIntakeDatabase,
  type IntakeDatabase,
} from "../database/intake-postgres.js";

describe("data reset against disposable Postgres", () => {
  let db: IntakeDatabase;
  const workspaces: string[] = [];
  beforeAll(async () => {
    db = await startIntakeDatabase();
    // Match Supabase's extension layout for its remote reset implementation.
    await db.query(
      "create schema if not exists extensions; alter extension pgcrypto set schema extensions",
    );
    await db.query("alter role test set search_path to public, extensions");
  }, 180000);
  afterAll(async () => {
    await db?.stop();
    await Promise.all(
      workspaces.map((dir) => rm(dir, { recursive: true, force: true })),
    );
  });
  afterEach(() => vi.unstubAllEnvs());

  async function fixture() {
    const workspace = await mkdtemp(path.join(tmpdir(), "reset-integration-"));
    workspaces.push(workspace);
    vi.stubEnv("INTAKE_WORKSPACE", workspace);
    vi.stubEnv("DATABASE_URL", db.connectionString);
    const env = {
      INTAKE_WORKSPACE: workspace,
      DATABASE_URL: db.connectionString,
    };
    await persistSourceNameToCanonicalIds(
      "gov/census/www2/gazetteer",
      {
        locationPaths: { "/zz/": { canonicalId: "/zz/" } },
        agencies: {},
        personnel: {},
        agencyPersonnel: {},
      },
      { rootDir: workspace },
    );
    await mkdir(path.join(workspace, "data", "mutations"), { recursive: true });
    // Deliberately unusable as a mutation: a reset must retire it, never replay it.
    await writeFile(
      path.join(workspace, "data", "mutations", "old.DatabaseMutations.yaml"),
      "old data",
    );
    const commands: string[] = [];
    let personnelRecords: Record<
      string,
      { spec: { first_name: string; last_name: string } }
    > = {
      "person-one": { spec: { first_name: "Chris", last_name: "True" } },
    };
    const runDataCommand = async (
      args: readonly string[],
      context?: { keepCachedCallResults: boolean },
    ) => {
      commands.push(args.join(" "));
      if (args[1] === "acquire") throw new Error("Unexpected acquisition");
      if (
        args[1] === "transform" &&
        ["gov/census/www2/gazetteer", "fixture-agencies"].includes(args[2])
      ) {
        const command = await createCommandDirectory(env, {
          namespace: args[2],
          args,
        });
        const selectArtifacts = (
          items: Parameters<typeof buildArtifactsEnvelope>[2]["artifacts"],
        ) =>
          items.filter((item) =>
            args[2] === "gov/census/www2/gazetteer"
              ? item.kind === "LocationPaths"
              : item.kind !== "LocationPaths",
          );
        const written = await Artifacts.write(
          command.outputDirectory,
          buildArtifactsEnvelope(args[2], command.commandName, {
            accounting: [],
            artifacts: selectArtifacts([
              {
                kind: "LocationPaths",
                records: {
                  "/root/": {
                    spec: {
                      location_path_id: "/root/",
                      path: "/root/",
                      level: "state",
                      state_code: "ZZ",
                      display_name: "Test State",
                      parent_location_path_id: null,
                    },
                  },
                  "/zz/": {
                    spec: {
                      location_path_id: "/zz/",
                      path: "/root/zz/",
                      level: "place",
                      display_name: "Test State",
                      parent_location_path_id: "/root/",
                    },
                  },
                },
              },
              {
                kind: "Personnel",
                records: personnelRecords,
              },
              {
                kind: "Agencies",
                records: {
                  "agency-one": {
                    spec: {
                      name: "Test Agency",
                      state: "TX",
                      city: "Test City",
                      address: "1 Main St",
                      zip_code: "75001",
                      location_path_id: "/zz/",
                      latitude: 32.8,
                      longitude: -96.8,
                    },
                  },
                },
              },
              {
                kind: "AgencyPersonnel",
                records: {
                  ...("old-only" in personnelRecords
                    ? {
                        "old-assignment": {
                          spec: {
                            agency_id: "agency-one",
                            personnel_id: "old-only",
                            start_date: "2019-01-01",
                            labels: [],
                            end_date: null,
                            title: "Officer",
                          },
                        },
                      }
                    : {}),
                  "assignment-one": {
                    spec: {
                      agency_id: "agency-one",
                      personnel_id: "person-one",
                      start_date: "2020-01-01",
                      labels: [],
                      end_date: null,
                      title: "Officer",
                    },
                  },
                },
              },
            ]),
          }),
        );
        await completeTransform(
          await sourceStateDir(env, args[2]),
          written.path,
          null,
        );
        return { exitCode: 0 };
      }
      return runIntake(args, context);
    };
    return {
      env,
      commands,
      setPersonnelRecords: (records: typeof personnelRecords) => {
        personnelRecords = records;
      },
      runDataCommand,
      terminal: false as const,
      orderedSourceIds: async () => [
        "gov/census/www2/gazetteer",
        "fixture-agencies",
      ],
      acquiredInputs: async (): Promise<string[] | null> => null,
      sourceProduces: async (source: string): Promise<"LocationPaths"[]> =>
        source === "gov/census/www2/gazetteer" ? ["LocationPaths"] : [],
    };
  }

  async function commandLogs(
    workspace: string,
  ): Promise<{ args: string[]; hasLog: boolean }[]> {
    const root = path.join(workspace, "command");
    return Promise.all(
      (await readdir(root)).map(async (folder) => {
        const name = folder.split("-").at(-1)!;
        const command = parseYaml(
          await readFile(
            path.join(root, folder, `${name}.Command.yaml`),
            "utf8",
          ),
        ) as { spec: { args: string[] } };
        const hasLog = await stat(path.join(root, folder, `${name}.log`)).then(
          () => true,
          () => false,
        );
        return { args: command.spec.args, hasLog };
      }),
    );
  }

  test("runs actual schema reset, regenerates source and manual data, and preserves IDs and slugs on repetition", async () => {
    const deps = await fixture();
    await appendEntry(
      await sourceStateDir(deps.env, "org/policeconduct/manual"),
      {
        kind: "LocationPathAlias",
        record: { alias_path: "/zz/alias/", location_path_id: "/root/zz/" },
      },
      "alias_path",
    );
    await db.query(
      "insert into public.location_path (location_path_id,path,level,display_name,segment,state_code) values ('old-only','/old/','state','Old','old','ZZ')",
    );
    expect(await resetData({ acquire: false }, deps)).toMatchObject({
      exitCode: 0,
    });
    const first = (
      await db.query(
        "select id,slug,first_name,last_name from public.personnel",
      )
    ).rows;
    expect(first).toEqual([
      {
        id: expect.any(String),
        slug: expect.stringContaining("chris-true"),
        first_name: "Chris",
        last_name: "True",
      },
    ]);
    expect(
      (
        await db.query(
          "select path from public.location_path where level = 'place'",
        )
      ).rows,
    ).toEqual([{ path: "/root/zz/" }]);
    expect(
      (await db.query("select alias_path from public.location_path_alias"))
        .rows,
    ).toEqual([{ alias_path: "/zz/alias/" }]);
    expect(
      (
        await db.query(
          "select count(*)::int as count from public.data_mutation_applied",
        )
      ).rows,
    ).toEqual([{ count: 3 }]);
    const logged = await commandLogs(deps.env.INTAKE_WORKSPACE);
    expect(
      logged
        .filter(
          ({ args }) =>
            !(
              args[1] === "transform" &&
              ["gov/census/www2/gazetteer", "fixture-agencies"].includes(
                args[2]!,
              )
            ),
        )
        .filter(({ hasLog }) => !hasLog),
    ).toEqual([]);
    expect(logged.map(({ args }) => args.slice(0, 3).join(" "))).toEqual(
      expect.arrayContaining([
        "data reset --no-acquire",
        "data generate fixture-agencies",
        "data transform org/policeconduct/manual",
        "data generate org/policeconduct/manual",
      ]),
    );
    expect(await resetData({ acquire: false }, deps)).toMatchObject({
      exitCode: 0,
    });
    expect(
      (
        await db.query(
          "select id,slug,first_name,last_name from public.personnel",
        )
      ).rows,
    ).toEqual(first);
  }, 180000);

  test("replays history into Postgres: older-only records survive and newer supplied fields update", async () => {
    const deps = await fixture();
    const { readCommandPointer, writeCommandPointer } =
      await import("../../../src/cli/state/command-pointer.js");
    const state = path.join(
      deps.env.INTAKE_WORKSPACE,
      "state",
      "fixture-agencies",
    );
    await writeCommandPointer(state, "acquire", { latest: "newer" });
    const result = await resetData(
      { acquire: false },
      {
        ...deps,
        acquiredInputs: async (source) =>
          source === "fixture-agencies" ? ["older", "newer"] : null,
        runDataCommand: async (args, context) => {
          if (args[1] === "transform" && args[2] === "fixture-agencies") {
            const { latest } = await readCommandPointer(state, "acquire");
            deps.setPersonnelRecords(
              latest === "older"
                ? {
                    "person-one": {
                      spec: { first_name: "Chris", last_name: "Earlier" },
                    },
                    "old-only": {
                      spec: { first_name: "Sam", last_name: "Original" },
                    },
                  }
                : {
                    "person-one": {
                      spec: { first_name: "Chris", last_name: "Updated" },
                    },
                  },
            );
          }
          return deps.runDataCommand(args, context);
        },
      },
    );
    expect(result).toMatchObject({ exitCode: 0 });
    expect(
      (
        await db.query(
          "select first_name,last_name from public.personnel order by first_name",
        )
      ).rows,
    ).toEqual([
      { first_name: "Chris", last_name: "Updated" },
      { first_name: "Sam", last_name: "Original" },
    ]);
    expect(await readCommandPointer(state, "acquire")).toMatchObject({
      latest: "newer",
    });
  }, 180000);

  test("a real missing-location failure returns nonzero without replaying old data", async () => {
    const deps = await fixture();
    await appendEntry(
      await sourceStateDir(deps.env, "org/policeconduct/manual"),
      {
        kind: "LocationPathAlias",
        record: { alias_path: "/zz/alias/", location_path_id: "/missing/" },
      },
      "alias_path",
    );
    const result = await resetData({ acquire: false }, deps);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("data generate org/policeconduct/manual");
    expect(result.stderr).toContain("/missing/");
    expect(result.stderr).toContain("incomplete");
    expect(deps.commands.at(-1)).toBe("data generate org/policeconduct/manual");
    expect(
      (await db.query("select alias_path from public.location_path_alias"))
        .rows,
    ).toEqual([]);
  }, 180000);
});
