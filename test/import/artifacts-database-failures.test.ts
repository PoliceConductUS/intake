import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { Artifacts } from "../../src/shared/io/index.js";
import type { DatabaseClient } from "../../src/cli/database/index.js";
import { importArtifacts } from "./completed-artifacts.js";

// artifacts-database-import spec: "DATABASE_URL is missing" and "Database
// connection cannot be established" both fail before any row is written.
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((p) => rm(p, { recursive: true, force: true })),
  );
});

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "db-failures-"));
  roots.push(root);
  const written = await Artifacts.write(
    path.join(root, "command", "one", "gov/texas/tcole", "output"),
    Artifacts.new({
      metadata: { name: "one", namespace: "gov/texas/tcole" },
      spec: {
        artifacts: [
          {
            kind: "Agencies",
            spec: {
              records: { agency: { spec: { name: "Test", state: "TX" } } },
            },
          },
        ],
      },
    }),
  );
  return { root, artifactsPath: written.path };
}

const absent = (file: string) =>
  access(file).then(
    () => false,
    () => true,
  );

it("fails before writing database rows when DATABASE_URL is missing", async () => {
  const f = await fixture();
  const mutations = path.join(f.root, "mutations");
  const result = await importArtifacts({
    artifactsPath: f.artifactsPath,
    env: { INTAKE_WORKSPACE: f.root },
    commandName: "no-url",
    commandDirectory: mutations,
  });
  expect(result).toMatchObject({
    ok: false,
    error: expect.objectContaining({
      message: expect.stringMatching(/^DATABASE_URL is required/),
    }),
  });
  expect(await absent(mutations)).toBe(true);
});

it("fails before writing database rows when the database cannot be reached", async () => {
  const f = await fixture();
  const mutations = path.join(f.root, "mutations");
  const asked: string[] = [];
  const result = await importArtifacts({
    artifactsPath: f.artifactsPath,
    env: {
      INTAKE_WORKSPACE: f.root,
      DATABASE_URL: "postgres://127.0.0.1:1/none",
    },
    commandName: "no-connection",
    commandDirectory: mutations,
    clientFactory: () =>
      ({
        connect: async () => {
          throw new Error("connection refused");
        },
        query: async (sql: string) => {
          asked.push(sql);
          return { rows: [] };
        },
        end: async () => {},
      }) as unknown as DatabaseClient,
  });
  expect(result).toMatchObject({
    ok: false,
    error: expect.objectContaining({
      message: expect.stringMatching(/connection refused/),
    }),
  });
  expect(asked).toEqual([]);
  expect(await absent(mutations)).toBe(true);
});
