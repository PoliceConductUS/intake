import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import pg from "pg";

export type MigratedDatabase = {
  connectionString: string;
  stop(): Promise<void>;
};

async function readMigrationsInOrder(
  migrationsDir: string,
): Promise<{ name: string; sql: string }[]> {
  const entries = await readdir(migrationsDir);
  const files = entries.filter((name) => name.endsWith(".sql")).sort();
  return Promise.all(
    files.map(async (name) => ({
      name,
      sql: await readFile(path.join(migrationsDir, name), "utf8"),
    })),
  );
}

// Start a throwaway PostGIS container and apply every migration in
// `migrationsDir` in filename order, so its schema is exactly what the
// migrations produce. The applied versions are recorded in
// supabase_migrations.schema_migrations, as `supabase db reset` records them.
// It never touches the shared database.
export async function startMigratedDatabase(
  migrationsDir: string,
): Promise<MigratedDatabase> {
  // Loaded here so command discovery does not load Testcontainers.
  const { PostgreSqlContainer } = await import("@testcontainers/postgresql");
  const container = await new PostgreSqlContainer(
    "postgis/postgis:17-3.5",
  ).start();
  const connectionString = container.getConnectionUri();
  const admin = new pg.Client({ connectionString });
  try {
    await admin.connect();
    await admin.query("create extension if not exists postgis;");
    const migrations = await readMigrationsInOrder(migrationsDir);
    for (const migration of migrations) {
      try {
        await admin.query(migration.sql);
      } catch (error) {
        throw new Error(
          `Failed to apply migration ${migration.name}: ${String(error)}`,
        );
      }
    }
    await admin.query("create schema supabase_migrations");
    await admin.query(
      "create table supabase_migrations.schema_migrations (version text primary key, statements text[], name text)",
    );
    for (const migration of migrations) {
      await admin.query(
        "insert into supabase_migrations.schema_migrations (version) values ($1)",
        [migration.name.split("_")[0]],
      );
    }
  } catch (error) {
    await admin.end();
    await container.stop();
    throw error;
  }
  await admin.end();

  return {
    connectionString,
    stop: async () => {
      await container.stop();
    },
  };
}
