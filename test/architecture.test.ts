import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { describe, expect, test } from "vitest";

const repoRoot = process.cwd();
const sourceRoot = path.join(repoRoot, "src");
const testRoot = path.join(repoRoot, "test");

async function existingFiles(directory: string): Promise<string[]> {
  const directoryStat = await stat(directory).catch(() => undefined);
  if (directoryStat?.isDirectory() !== true) {
    return [];
  }

  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        return existingFiles(entryPath);
      }
      return [entryPath];
    }),
  );
  return files.flat();
}

/**
 * What a file of the arrests source does that only the data context may do
 * (ADR 0051): compare a name, call `resolvePersonnel`, read a `badge_number`,
 * read or write a saved match, or read the source-name mapping.
 */
function arrestLinkViolations(contents: string): string[] {
  const rules: [string, RegExp][] = [
    [
      "compares names",
      /shared\/names|\b(?:nameWords|officerNamed|readLastFirstName|badgeNameKey|readBadges)\b/,
    ],
    ["calls resolvePersonnel", /\bresolvePersonnel\b/],
    // The source sets a badge number in a record; it reads none.
    [
      "reads badge_number",
      /\bbadge_number\b(?!\s*:)|\bbadgeNumber\s*(?:===|!==)/,
    ],
    [
      "reads a saved match",
      /\b(?:CallResult|readCallResult|appendOutcome|buildSourceCallCache|arrestOfficerMatchRequest|matchRequest)\b/,
    ],
    [
      "reads the source-name mapping",
      /source-name-to-canonical-id|\bcreateSourceNameToCanonicalIdLedger\b|\bledger\b/,
    ],
  ];
  return rules.flatMap(([rule, pattern]) =>
    pattern.test(contents) ? [rule] : [],
  );
}

/** Each shared-names module a file imports, other than agency-personnel-on-date.js. */
function sharedNamesViolations(contents: string): string[] {
  return [
    ...contents.matchAll(/["'][^"']*(shared\/names(?:\.js|\/([^"']+))?)["']/g),
  ].flatMap(([, imported, module]) =>
    module === "agency-personnel-on-date.js" ? [] : [module ?? imported!],
  );
}

function relative(filePath: string): string {
  return path.relative(repoRoot, filePath);
}

describe("architecture boundaries", () => {
  test("does not use generic envelope IO runtime modules", async () => {
    const files = await existingFiles(sourceRoot);
    const sourceFiles = files.filter((file) => /\.[cm]?tsx?$/.test(file));
    const violations: string[] = [];

    for (const file of sourceFiles) {
      const contents = await readFile(file, "utf8");
      if (
        contents.includes("createEnvelopeType") ||
        contents.includes("defaultEnvelopeFormatError") ||
        contents.includes("readImportArtifactEnvelope") ||
        contents.includes("writeImportArtifactEnvelope") ||
        contents.includes("shared/io/runtime.js") ||
        contents.includes("shared/io/import-artifact.js")
      ) {
        violations.push(relative(file));
      }
    }

    expect(violations).toEqual([]);
  });

  test("does not restore legacy import bucket or junk drawer file names", async () => {
    const files = await existingFiles(sourceRoot);
    const violations = files
      .map(relative)
      .filter(
        (file) =>
          file.startsWith("src/import/") ||
          /(^|\/)(utils|helpers)\.[cm]?tsx?$/.test(file),
      );

    expect(violations).toEqual([]);
  });

  test("keeps database code independent from envelope IO", async () => {
    const files = (await existingFiles(sourceRoot)).filter((file) =>
      /(^|\/)database[^/]*\.[cm]?tsx?$/.test(relative(file)),
    );
    const violations: string[] = [];

    for (const file of files) {
      const contents = await readFile(file, "utf8");
      if (
        contents.includes("shared/io") ||
        contents.includes("/io/") ||
        contents.includes("Envelope")
      ) {
        violations.push(relative(file));
      }
    }

    expect(violations).toEqual([]);
  });

  test("keeps database package ownership out of command feature folders", async () => {
    const files = await existingFiles(sourceRoot);
    const violations = files
      .map(relative)
      .filter(
        (file) =>
          file.startsWith("src/cli/") &&
          !file.startsWith("src/cli/database/") &&
          /(^|\/)database[^/]*\.[cm]?tsx?$/.test(file),
      );

    expect(violations).toEqual([]);
  });

  test("keeps postgres client construction inside the database package", async () => {
    const files = await existingFiles(sourceRoot);
    const sourceFiles = files.filter((file) => /\.[cm]?tsx?$/.test(file));
    const violations: string[] = [];

    for (const file of sourceFiles) {
      const contents = await readFile(file, "utf8");
      if (
        !relative(file).startsWith("src/cli/database/") &&
        /from "pg"|from 'pg'/.test(contents)
      ) {
        violations.push(relative(file));
      }
    }

    expect(violations).toEqual([]);
  });

  test("keeps migration schema reads inside the database package", async () => {
    const files = await existingFiles(sourceRoot);
    const sourceFiles = files.filter((file) => /\.[cm]?tsx?$/.test(file));
    const violations: string[] = [];

    for (const file of sourceFiles) {
      const fileName = relative(file);
      const contents = await readFile(file, "utf8");
      if (
        !fileName.startsWith("src/cli/database/") &&
        contents.includes("supabase_migrations.schema_migrations")
      ) {
        violations.push(fileName);
      }
    }

    expect(violations).toEqual([]);
  });

  test("keeps database table read SQL inside the database package", async () => {
    const files = await existingFiles(sourceRoot);
    const sourceFiles = files.filter((file) => /\.[cm]?tsx?$/.test(file));
    const violations: string[] = [];

    for (const file of sourceFiles) {
      const fileName = relative(file);
      const contents = await readFile(file, "utf8");
      if (
        !fileName.startsWith("src/cli/database/") &&
        (contents.includes("from public.location_path") ||
          contents.includes("from public.location_path_alias"))
      ) {
        violations.push(fileName);
      }
    }

    expect(violations).toEqual([]);
  });

  test("keeps database entity read SQL inside the database package", async () => {
    const files = await existingFiles(sourceRoot);
    const sourceFiles = files.filter((file) => /\.[cm]?tsx?$/.test(file));
    const violations: string[] = [];

    for (const file of sourceFiles) {
      const fileName = relative(file);
      const contents = await readFile(file, "utf8");
      if (
        !fileName.startsWith("src/cli/database/") &&
        (contents.includes("from public.agency") ||
          contents.includes("from public.personnel") ||
          contents.includes("from public.agency_personnel") ||
          contents.includes("select * from ${tableName}") ||
          contents.includes("select id, slug from ${tableName}"))
      ) {
        violations.push(fileName);
      }
    }

    expect(violations).toEqual([]);
  });

  test("keeps database write SQL inside the database package", async () => {
    const files = await existingFiles(sourceRoot);
    const sourceFiles = files.filter((file) => /\.[cm]?tsx?$/.test(file));
    const violations: string[] = [];

    for (const file of sourceFiles) {
      const fileName = relative(file);
      const contents = await readFile(file, "utf8");
      if (
        !fileName.startsWith("src/cli/database/") &&
        (contents.includes("insert into public.") ||
          contents.includes("update public."))
      ) {
        violations.push(fileName);
      }
    }

    expect(violations).toEqual([]);
  });

  test("keeps import operation classification out of the write pass", async () => {
    const filePath = path.join(
      sourceRoot,
      "cli",
      "import",
      "artifacts",
      "config.ts",
    );
    const contents = await readFile(filePath, "utf8");

    // Create-vs-read/update is decided by each facade's own current-row read at
    // mutation time (ADR 0019), never by a separate operation-classification pass.
    expect(contents).not.toContain(
      "function resolvePreparedDatabaseOperations",
    );
    expect(contents).not.toContain("function rowExists");
    expect(contents).not.toContain("classifyDatabaseOperations");
  });

  test("implements import artifacts as named pipeline stages", async () => {
    const filePath = path.join(
      sourceRoot,
      "cli",
      "import",
      "artifacts",
      "config.ts",
    );
    const contents = await readFile(filePath, "utf8");

    expect(contents).toContain("type ImportArtifactsPipelineContext");
    expect(contents).toContain("type ImportArtifactsPipelineStage");
    expect(contents).toContain("const importArtifactsPipelineStages");
    for (const stageName of [
      "readArtifactsStage",
      "validateArtifactRecordsStage",
      "writeDatabaseMutationsStage",
    ]) {
      expect(contents).toContain(stageName);
    }
  });

  test("keeps DatabaseMutations assembly on DataContext and exact kind IO", async () => {
    const configPath = path.join(
      sourceRoot,
      "cli",
      "import",
      "artifacts",
      "config.ts",
    );
    const config = await readFile(configPath, "utf8");
    const files = await existingFiles(path.join(sourceRoot, "cli", "import"));
    const violations: string[] = [];

    for (const file of files) {
      const fileName = relative(file);
      const contents = await readFile(file, "utf8");
      if (
        fileName.endsWith("mutations-input.ts") ||
        contents.includes("databaseMutationsInput") ||
        contents.includes("mutations-input")
      ) {
        violations.push(fileName);
      }
    }

    expect(config).toContain(".toDatabaseMutations(");
    expect(violations).toEqual([]);
  });

  test("keeps required-field validation in generated envelope IO", async () => {
    const filePath = path.join(
      sourceRoot,
      "cli",
      "import",
      "artifacts",
      "config.ts",
    );
    const contents = await readFile(filePath, "utf8");

    expect(contents).not.toContain("missingRequiredColumns");
    expect(contents).not.toContain("missing required non-dynamic");
    expect(contents).not.toContain("requiredInsertColumns");
  });

  test("keeps the import artifact write pass free of database writes", async () => {
    const filePath = path.join(
      sourceRoot,
      "cli",
      "import",
      "artifacts",
      "config.ts",
    );
    const contents = await readFile(filePath, "utf8");

    // The write pass only reads (schema, location paths, current rows); records
    // are created/updated later by the separate replay client.
    expect(contents).not.toContain("createMissingLocationPathRecords");
    expect(contents).not.toContain("createOrUpdateOwnedDatabaseRecord");
    expect(contents).not.toContain('query("commit")');
  });

  test("keeps import artifact stages on narrow adapters instead of DataContext reach-through", async () => {
    const stageFiles = [
      path.join(
        sourceRoot,
        "cli",
        "import",
        "artifacts",
        "agency-address-resolution.ts",
      ),
    ];
    const violations: string[] = [];

    for (const file of stageFiles) {
      const contents = await readFile(file, "utf8");
      if (
        contents.includes("DataContext") ||
        contents.includes(".toImportRows()") ||
        contents.includes(".locationPaths.") ||
        contents.includes(".locations.")
      ) {
        violations.push(relative(file));
      }
    }

    expect(violations).toEqual([]);
  });

  test("keeps source artifact facade construction on DataContext", async () => {
    const filePath = path.join(
      sourceRoot,
      "cli",
      "import",
      "artifacts",
      "config.ts",
    );
    const contents = await readFile(filePath, "utf8");

    expect(contents).not.toContain("addAgencySourceFacades");
    expect(contents).not.toContain("dataContext.fromSource(");
  });

  test("does not create location paths as a side effect of entity resolution", async () => {
    const filePath = path.join(
      sourceRoot,
      "cli",
      "import",
      "artifacts",
      "data-context.ts",
    );
    const contents = await readFile(filePath, "utf8");

    expect(contents).not.toContain("getOrCreatePlace");
    expect(contents).not.toContain("Cannot create location_path_id");
    expect(contents).not.toContain("Prepared import location path.");
  });

  test("keeps root intake state features out of command feature folders", async () => {
    const files = await existingFiles(sourceRoot);
    const violations = files
      .map(relative)
      .filter((file) =>
        /^src\/cli\/import\/artifacts\/.*SourceNameToCanonicalId/.test(file),
      );

    expect(violations).toEqual([]);
  });

  test("uses namespace-first intake state folders", async () => {
    const files = await existingFiles(sourceRoot);
    const sourceFiles = files.filter((file) => /\.[cm]?tsx?$/.test(file));
    const violations: string[] = [];

    for (const file of sourceFiles) {
      const contents = await readFile(file, "utf8");
      if (contents.includes('"shared-mutations"')) {
        violations.push(relative(file));
      }
    }

    expect(violations).toEqual([]);
  });

  test("builds workspace paths only in the workspace layout module", async () => {
    const files = [
      ...(await existingFiles(sourceRoot)),
      ...(await existingFiles(path.join(repoRoot, "sources"))),
    ];
    const violations: string[] = [];
    for (const file of files.filter((file) => /\.[cm]?tsx?$/.test(file))) {
      const name = relative(file);
      if (
        name === "src/shared/workspace-layout.ts" ||
        name === "src/cli/workspace/migrate-state.ts"
      )
        continue;
      const contents = await readFile(file, "utf8");
      if (
        /path\.(?:join|resolve)\((?:[^()]|\([^()]*\))*?"(?:state|command|intake)"/.test(
          contents,
        )
      )
        violations.push(name);
    }

    expect(violations).toEqual([]);
  });

  test("keeps ResolvedProperty IO behind import pipeline cache boundaries", async () => {
    const files = await existingFiles(sourceRoot);
    const sourceFiles = files.filter((file) => /\.[cm]?tsx?$/.test(file));
    const allowed = new Set([
      "src/cli/import/artifacts/config.ts",
      "src/cli/state/resolved-property/ResolvedProperty.ts",
      "src/cli/state/resolved-property/index.ts",
    ]);
    const violations: string[] = [];

    for (const file of sourceFiles) {
      const contents = await readFile(file, "utf8");
      if (
        (contents.includes("readResolvedProperty") ||
          contents.includes("writeResolvedProperty")) &&
        !allowed.has(relative(file))
      ) {
        violations.push(relative(file));
      }
    }

    expect(violations).toEqual([]);
  });

  test("keeps CallResult and BinaryFile IO behind the service clients", async () => {
    const files = await existingFiles(sourceRoot);
    const sourceFiles = files.filter((file) => /\.[cm]?tsx?$/.test(file));
    const allowed = new Set([
      "src/cli/service-clients.ts",
      "src/cli/state/call-cache/index.ts",
    ]);
    const violations: string[] = [];

    for (const file of sourceFiles) {
      const contents = await readFile(file, "utf8");
      if (
        (contents.includes("call-cache/index.js") ||
          /\b(CallResult|BinaryFile)\.(read|write|new)\(/.test(contents)) &&
        !allowed.has(relative(file)) &&
        !/^src\/shared\/io\/(CallResult|BinaryFile)\.ts$/.test(relative(file))
      ) {
        violations.push(relative(file));
      }
    }

    expect(violations).toEqual([]);
  });

  test("writes call outcomes only through the service clients, the person-name reader and the personnel resolver", async () => {
    const files = [
      ...(await existingFiles(sourceRoot)),
      ...(await existingFiles(path.join(repoRoot, "sources"))),
    ].filter((file) => /\.[cm]?tsx?$/.test(file));
    const allowed = new Set([
      "src/cli/state/call-cache/index.ts",
      "src/shared/names/person-name-reader.ts",
      "src/cli/transform/personnel-resolver.ts",
    ]);
    const violations: string[] = [];
    for (const file of files) {
      const name = relative(file);
      if (
        (await readFile(file, "utf8")).includes("appendOutcome(") &&
        !allowed.has(name) &&
        !name.startsWith("src/shared/services/")
      )
        violations.push(name);
    }
    expect(violations).toEqual([]);
  });

  test("builds the source call cache only in the transform command", async () => {
    const files = [
      ...(await existingFiles(sourceRoot)),
      ...(await existingFiles(path.join(repoRoot, "sources"))),
    ].filter((file) => /\.[cm]?tsx?$/.test(file));
    const allowed = new Set([
      "src/cli/service-clients.ts",
      "src/cli/transform/index.ts",
    ]);
    const violations: string[] = [];
    for (const file of files) {
      if (
        (await readFile(file, "utf8")).includes("buildSourceCallCache(") &&
        !allowed.has(relative(file))
      )
        violations.push(relative(file));
    }
    expect(violations).toEqual([]);
  });

  test("gives no source matching rules of its own: a source imports only agency-personnel-on-date from the shared names", async () => {
    const files = (await existingFiles(path.join(repoRoot, "sources"))).filter(
      (file) => /\.[cm]?tsx?$/.test(file),
    );
    const violations: string[] = [];
    for (const file of files) {
      const contents = await readFile(file, "utf8");
      for (const module of sharedNamesViolations(contents))
        violations.push(`${relative(file)}: ${module}`);
    }
    expect(violations).toEqual([]);
  });

  test("the shared-names guard flags every import of the shared names but agency-personnel-on-date", () => {
    expect(
      sharedNamesViolations(
        [
          'import { a } from "../../src/shared/names";',
          'import { b } from "../../src/shared/names.js";',
          'import { c } from "../../src/shared/names/officer-match.js";',
          'import { d } from "../../src/shared/names/agency-personnel-on-date.js";',
        ].join("\n"),
      ),
    ).toEqual(["shared/names", "shared/names.js", "officer-match.js"]);
  });

  test("the arrests source links officers through the data context only: it compares no names, does not call resolvePersonnel, and reads no badge_number, saved match or source-name mapping", async () => {
    const files = (
      await existingFiles(path.join(repoRoot, "sources/gov/irvingtx/arrests"))
    ).filter((file) => /\.[cm]?tsx?$/.test(file));
    expect(files.length).toBeGreaterThan(0);
    const violations: string[] = [];
    for (const file of files)
      for (const rule of arrestLinkViolations(await readFile(file, "utf8")))
        violations.push(`${relative(file)}: ${rule}`);
    expect(violations).toEqual([]);
  });

  test("the arrests-source guard flags each thing only the data context may do", () => {
    const flagged = (line: string) => arrestLinkViolations(line);
    expect(
      flagged(
        'import { nameWords } from "../../../../src/shared/names/officer-match.js";',
      ),
    ).toEqual(["compares names"]);
    expect(flagged("await data.resolvePersonnel(queries);")).toEqual([
      "calls resolvePersonnel",
    ]);
    expect(flagged("select badge_number from agency_personnel")).toEqual([
      "reads badge_number",
    ]);
    expect(flagged('if (row.badgeNumber === "1198") link();')).toEqual([
      "reads badge_number",
    ]);
    expect(flagged("await cache.readCallResult(request);")).toEqual([
      "reads a saved match",
    ]);
    expect(
      flagged('await ledger.read("gov/texas/tcole", "Personnel", guid);'),
    ).toEqual(["reads the source-name mapping"]);
    // Setting the badge number in a record is the source's part.
    expect(flagged("spec: { badge_number: badgeNumber },")).toEqual([]);
  });

  test("keeps new migrations free of ID generation, conflict absorption, and trigger bypasses", async () => {
    const migrationsRoot = path.join(repoRoot, "supabase", "migrations");
    const appliedBeforeThisRule = new Set([
      "20250303232529_initial_schema.sql",
      "20260520000000_current_schema_updates.sql",
      "20260822000000_federal_agency_branch_id.sql",
      "20260903000000_authority_license.sql",
    ]);
    const prohibited =
      /on\s+conflict|generate_cuid\(\)|gen_random_uuid\(|uuid_generate_v4\(|\b(?:big|small)?serial\b|generated\s+(?:always|by\s+default)\s+as\s+identity|disable\s+trigger|session_replication_role/i;
    const files = await existingFiles(migrationsRoot);
    const violations: string[] = [];

    for (const file of files) {
      if (appliedBeforeThisRule.has(path.basename(file))) {
        continue;
      }
      const sql = (await readFile(file, "utf8")).replace(/--.*$/gm, "");
      if (prohibited.test(sql)) {
        violations.push(relative(file));
      }
    }

    expect(files.length).toBeGreaterThan(appliedBeforeThisRule.size);
    expect(violations).toEqual([]);
  });

  test("does not branch on a source namespace literal", async () => {
    const sourceIds = (
      await readdir(path.join(repoRoot, "sources"), { withFileTypes: true })
    )
      .filter((entry) => entry.isDirectory() && entry.name !== "lib")
      .map((entry) => entry.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const namespaceBranch = new RegExp(
      `(?:[=!]==\\s*|\\bcase\\s+)["'\`](?:${sourceIds.join("|")})["'\`]`,
    );
    const files = await existingFiles(sourceRoot);
    const sourceFiles = files.filter((file) => /\.[cm]?tsx?$/.test(file));
    const violations: string[] = [];

    for (const file of sourceFiles) {
      const contents = await readFile(file, "utf8");
      if (namespaceBranch.test(contents)) {
        violations.push(relative(file));
      }
    }

    expect(sourceIds.length).toBeGreaterThan(0);
    expect(violations).toEqual([]);
  });

  test("every source transform states its row accounting", async () => {
    const sourcesRoot = path.join(repoRoot, "sources");
    const declarations = (await existingFiles(sourcesRoot)).filter(
      (file) => path.basename(file) === "intake.source.ts",
    );
    const transformSources: string[] = [];
    const violations: string[] = [];

    for (const declaration of declarations) {
      const contents = await readFile(declaration, "utf8");
      if (!/\btransform\b/.test(contents)) {
        continue;
      }
      transformSources.push(relative(declaration));
      const transformModule = path.join(
        path.dirname(declaration),
        "transform.ts",
      );
      const transform = await readFile(transformModule, "utf8").catch(
        () => contents,
      );
      if (!/\baccounting\b\s*[:,}]/.test(transform)) {
        violations.push(relative(path.dirname(declaration)));
      }
    }

    expect(transformSources.length).toBeGreaterThan(0);
    expect(violations.sort()).toEqual([]);
  });

  test("reads the workspace variable only in intakeWorkspace", async () => {
    const files = (
      await Promise.all(
        ["src", "scripts", "sources"].map((folder) =>
          existingFiles(path.join(repoRoot, folder)),
        ),
      )
    )
      .flat()
      .filter((file) => /\.(?:[cm]?ts|mjs)$/.test(file))
      .filter((file) => relative(file) !== "src/cli/command-directory.ts");
    const violations: string[] = [];

    for (const file of files) {
      const lines = (await readFile(file, "utf8")).split("\n");
      lines.forEach((line, index) => {
        if (/^\s*(?:\/\/|\/?\*)/.test(line)) return;
        if (/\bINTAKE_WORKSPACE(?:_TEST)?\b/.test(line)) {
          violations.push(`${relative(file)}:${index + 1}`);
        }
      });
    }

    expect(files.length).toBeGreaterThan(0);
    expect(violations).toEqual([]);
  });

  test("no file names INTAKE_WORKSPACE_TEST", async () => {
    const allowed = [
      "src/cli/command-directory.ts",
      "test/cli/command-directory.test.ts",
      "test/architecture.test.ts",
    ];
    const files = (
      await Promise.all(
        ["src", "scripts", "sources", "test"].map((folder) =>
          existingFiles(path.join(repoRoot, folder)),
        ),
      )
    )
      .flat()
      .filter((file) => /\.(?:[cm]?ts|mjs)$/.test(file))
      .filter((file) => !allowed.includes(relative(file)));
    const violations: string[] = [];

    for (const file of files) {
      const lines = (await readFile(file, "utf8")).split("\n");
      lines.forEach((line, index) => {
        if (/INTAKE_WORKSPACE_TEST/.test(line)) {
          violations.push(`${relative(file)}:${index + 1}`);
        }
      });
    }

    expect(files.length).toBeGreaterThan(0);
    expect(violations).toEqual([]);
  });

  test("opens a command log wherever a command folder is created", async () => {
    const files = (await existingFiles(sourceRoot))
      .filter((file) => /\.[cm]?ts$/.test(file))
      .filter((file) => relative(file) !== "src/cli/command-directory.ts");
    const creators: string[] = [];
    const violations: string[] = [];

    for (const file of files) {
      const contents = await readFile(file, "utf8");
      if (!/\bcreateCommandDirectory\(/.test(contents)) continue;
      creators.push(relative(file));
      if (!/\bcreateCommandLog\(/.test(contents))
        violations.push(relative(file));
    }

    expect(creators.length).toBeGreaterThan(0);
    expect(violations).toEqual([]);
  });

  test("keeps command tests under their command path", async () => {
    const files = await existingFiles(testRoot);
    const violations = files
      .map(relative)
      .filter((file) => file === "test/import-database.test.ts");

    expect(violations).toEqual([]);
  });
});
