import { fileURLToPath } from "node:url";
import pg from "pg";
import { startMigratedDatabase } from "../../../src/cli/database/migrated-postgres.js";

const MIGRATIONS_DIR = fileURLToPath(
  new URL("../../../supabase/migrations", import.meta.url),
);

const INTAKE_TABLES = [
  "public.coverage_link_agency_personnel",
  "public.discipline_agency_personnel",
  "public.coverage_links",
  "public.discipline",
  "public.agency_personnel",
  "public.license_action",
  "public.license",
  "public.authority_license",
  "public.personnel",
  "public.agency",
  "public.licensing_authority_explanation",
  "public.licensing_authority",
  "public.state_filing_period",
  "public.location_path_geometry",
  "public.location_path_alias",
  "public.location_path",
];

export type IntakeDatabase = {
  connectionString: string;
  query: (
    text: string,
    values?: readonly unknown[],
  ) => Promise<{ rows: Record<string, unknown>[] }>;
  truncateAll: () => Promise<void>;
  stop: () => Promise<void>;
};

// Start a real PostGIS container provisioned with the intake public schema, so
// the replay/apply path is exercised against genuine Postgres (multi-row inserts,
// ON CONFLICT, FK and NOT NULL constraints, PostGIS geometry) instead of a mock.
// startMigratedDatabase applies the real migrations in filename order, so the
// container's schema is exactly what the migrations produce, and records them
// in supabase_migrations.schema_migrations for the import pipeline's check.
export async function startIntakeDatabase(): Promise<IntakeDatabase> {
  const database = await startMigratedDatabase(MIGRATIONS_DIR);
  const connectionString = database.connectionString;
  const admin = new pg.Client({ connectionString });
  try {
    await admin.connect();
    await admin.query("set search_path to public");
  } catch (error) {
    await admin.end().catch(() => undefined);
    await database.stop();
    throw error;
  }

  return {
    connectionString,
    query: (text, values) =>
      admin.query(text, values === undefined ? undefined : [...values]),
    truncateAll: async () => {
      await admin.query(
        `truncate ${INTAKE_TABLES.join(", ")} restart identity cascade`,
      );
    },
    stop: async () => {
      await admin.end();
      await database.stop();
    },
  };
}
