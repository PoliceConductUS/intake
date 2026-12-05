import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { importArtifacts } from "./completed-artifacts.js";
import { Artifacts } from "../../src/shared/io/Artifacts.js";
import {
  startIntakeDatabase,
  type IntakeDatabase,
} from "../cli/database/intake-postgres.js";

describe("import loads every valid record", () => {
  let db: IntakeDatabase;
  let root: string;
  beforeAll(async () => {
    db = await startIntakeDatabase();
    root = await mkdtemp(path.join(tmpdir(), "import-every-valid-record-"));
  }, 180_000);
  afterAll(async () => {
    await db?.stop();
    await rm(root, { recursive: true, force: true });
  });

  test("an agency whose only assignment ended in 2024, with no case and no federal parent, is imported", async () => {
    await db.query(
      "insert into public.location_path (location_path_id,path,level,display_name) values ('every-tx','/tx/','place','Texas')",
    );
    const input = await Artifacts.write(
      path.join(root, "output"),
      Artifacts.new({
        metadata: { namespace: "tcole-shaped", name: "ended-2024" },
        spec: {
          artifacts: [
            {
              kind: "Agencies",
              spec: {
                records: {
                  ended: {
                    spec: {
                      name: "Ended Assignment PD",
                      state: "TX",
                      city: "Austin",
                      address: "1 Main St",
                      zip_code: "78701",
                      location_path_id: "every-tx",
                      latitude: 30,
                      longitude: -97,
                    },
                  },
                },
              },
            },
            {
              kind: "Personnel",
              spec: {
                records: {
                  former: { spec: { first_name: "Former" } },
                },
              },
            },
            {
              kind: "AgencyPersonnel",
              spec: {
                records: {
                  "former-job": {
                    spec: {
                      agency_id: "ended",
                      personnel_id: "former",
                      start_date: "2019-01-01",
                      end_date: "2024-06-30",
                      title: "Officer",
                    },
                  },
                },
              },
            },
          ],
        },
      }),
    );
    const result = await importArtifacts({
      artifactsPath: input.path,
      env: { DATABASE_URL: db.connectionString, INTAKE_WORKSPACE: root },
      commandName: "ended-2024",
      commandDirectory: path.join(root, "command"),
    });
    expect(result).toMatchObject({ ok: true });
    expect(
      (
        await db.query(
          "select a.name, a.parent_federal_agency_id, p.first_name, ap.start_date::text, ap.end_date::text, ap.title from public.agency_personnel ap join public.agency a on a.id = ap.agency_id join public.personnel p on p.id = ap.personnel_id",
        )
      ).rows,
    ).toEqual([
      {
        name: "Ended Assignment PD",
        parent_federal_agency_id: null,
        first_name: "Former",
        start_date: "2019-01-01",
        end_date: "2024-06-30",
        title: "Officer",
      },
    ]);
    expect(
      (await db.query("select count(*)::int as count from public.civil_cases"))
        .rows,
    ).toEqual([{ count: 0 }]);
  });
});
