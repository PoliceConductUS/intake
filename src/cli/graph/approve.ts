import { writeFile } from "node:fs/promises";
import path from "node:path";
import {
  defaultDatabaseClientFactory,
  rowsFromResult,
  type DatabaseClient,
} from "../database/index.js";
import { startMigratedDatabase } from "../database/migrated-postgres.js";

// One row of meta.check_graph() or meta.approved_edge.
type Edge = {
  constraint_name: string;
  from_table: string;
  to_table: string;
  key_table: string;
  key_columns: string[];
  referenced_columns: string[];
  distance: number;
};

const EDGE_COLUMNS = `constraint_name, from_table, to_table, key_table,
  key_columns, referenced_columns, distance`;

// Every foreign key between two tables in public, by name and declaring table.
const PUBLIC_FOREIGN_KEYS = `
  select
    con.conname::text as constraint_name,
    format('%I.%I', key_namespace.nspname, key_class.relname) as key_table
  from pg_catalog.pg_constraint as con
  inner join pg_catalog.pg_class as key_class on con.conrelid = key_class.oid
  inner join pg_catalog.pg_namespace as key_namespace
    on key_class.relnamespace = key_namespace.oid
  inner join pg_catalog.pg_class as referenced_class
    on con.confrelid = referenced_class.oid
  inner join pg_catalog.pg_namespace as referenced_namespace
    on referenced_class.relnamespace = referenced_namespace.oid
  where
    con.contype = 'f'
    and key_namespace.nspname = 'public'
    and referenced_namespace.nspname = 'public'
  order by 1, 2`;

function edgeKey(edge: Pick<Edge, "constraint_name" | "key_table">): string {
  return JSON.stringify([edge.constraint_name, edge.key_table]);
}

function edgeValue(edge: Edge): string {
  return JSON.stringify([
    edge.constraint_name,
    edge.from_table,
    edge.to_table,
    edge.key_table,
    edge.key_columns,
    edge.referenced_columns,
    edge.distance,
  ]);
}

async function readEdges(
  client: DatabaseClient,
  from: string,
): Promise<Edge[]> {
  return rowsFromResult(
    await client.query(`select ${EDGE_COLUMNS} from ${from}`),
  ) as Edge[];
}

function sqlText(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function sqlTextArray(values: readonly string[]): string {
  return `array[${values.map(sqlText).join(", ")}]`;
}

function deleteStatement(edge: Edge): string {
  return `delete from meta.approved_edge
where
    constraint_name = ${sqlText(edge.constraint_name)}
    and key_table = ${sqlText(edge.key_table)};
`;
}

function insertStatement(edges: readonly Edge[]): string {
  const rows = edges.map(
    (edge) => `(
    ${sqlText(edge.constraint_name)},
    ${sqlText(edge.from_table)},
    ${sqlText(edge.to_table)},
    ${sqlText(edge.key_table)},
    ${sqlTextArray(edge.key_columns)},
    ${sqlTextArray(edge.referenced_columns)},
    ${edge.distance}
)`,
  );
  return `insert into meta.approved_edge (
    constraint_name,
    from_table,
    to_table,
    key_table,
    key_columns,
    referenced_columns,
    distance
)
values
${rows.join(",\n")};
`;
}

function migrationVersion(now: Date): string {
  return now.toISOString().replace(/\D/g, "").slice(0, 14);
}

// Build a throwaway database from `migrationsDir`, compare meta.check_graph()
// with meta.approved_edge, and write `<YYYYMMDDHHMMSS>_approve_graph.sql` into
// `migrationsDir` with only the delete and insert statements that make them
// equal. `migrationPath` is null when they are already equal. `nonEdges` names
// the foreign keys between public tables that meta.check_graph() does not
// return.
export async function approveGraph(options: {
  migrationsDir: string;
  now: Date;
}): Promise<{ migrationPath: string | null; nonEdges: string[] }> {
  const database = await startMigratedDatabase(options.migrationsDir);
  try {
    const client = defaultDatabaseClientFactory(database.connectionString);
    await client.connect();
    let derived: Edge[];
    let approved: Edge[];
    let foreignKeys: Pick<Edge, "constraint_name" | "key_table">[];
    try {
      derived = await readEdges(client, "meta.check_graph()");
      approved = await readEdges(client, "meta.approved_edge");
      foreignKeys = rowsFromResult(
        await client.query(PUBLIC_FOREIGN_KEYS),
      ) as Pick<Edge, "constraint_name" | "key_table">[];
    } finally {
      await client.end();
    }

    const derivedKeys = new Set(derived.map(edgeKey));
    const nonEdges = foreignKeys
      .filter((foreignKey) => !derivedKeys.has(edgeKey(foreignKey)))
      .map((foreignKey) => foreignKey.constraint_name);

    const derivedValues = new Set(derived.map(edgeValue));
    const approvedValues = new Set(approved.map(edgeValue));
    const deletes = approved
      .filter((edge) => !derivedValues.has(edgeValue(edge)))
      .sort(
        (a, b) =>
          a.distance - b.distance ||
          a.constraint_name.localeCompare(b.constraint_name, "en") ||
          a.key_table.localeCompare(b.key_table, "en"),
      );
    const inserts = derived.filter(
      (edge) => !approvedValues.has(edgeValue(edge)),
    );
    if (deletes.length === 0 && inserts.length === 0) {
      return { migrationPath: null, nonEdges };
    }

    const statements = [
      ...deletes.map(deleteStatement),
      ...(inserts.length === 0 ? [] : [insertStatement(inserts)]),
    ];
    const migrationPath = path.join(
      options.migrationsDir,
      `${migrationVersion(options.now)}_approve_graph.sql`,
    );
    await writeFile(
      migrationPath,
      `-- Generated by \`npm run cli -- graph approve\`. Do not edit.
-- Makes meta.approved_edge equal meta.check_graph()
-- (publish-from-selected-agencies, design "The approved graph").
${statements.join("\n")}`,
      { flag: "wx" },
    );
    return { migrationPath, nonEdges };
  } finally {
    await database.stop();
  }
}
