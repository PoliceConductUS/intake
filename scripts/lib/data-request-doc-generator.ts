import type {
  IntrospectedSchema,
  IntrospectedTable,
} from "./schema-introspection.js";
import {
  IMPORT_ARTIFACT_KINDS,
  importTypeMetadata,
} from "../../src/shared/io/import-type-metadata.js";

// Columns the database manages; a source never supplies them.
const DB_MANAGED = new Set(["created_at", "updated_at"]);

// Columns intake always computes during import — a source can't supply them: the
// slug is generated, and location_path_id is our internal id for a place in the
// census hierarchy, which a source has no way to know. (Coordinates are NOT here:
// a source that has lat/lng should send them; otherwise we geocode.)
const INTAKE_COMPUTED = new Set(["slug", "location_path_id"]);

// Columns only the Institute fills in; a provider is never asked for them.
const INSTITUTE_CONTROLLED = new Set([
  "ai_complaint_summary",
  "complaint_summary_unavailability",
  "confidence",
  "created_by",
  "data_source_values",
  "normalized_url",
  "source_exclusions",
  "source_namespaces",
  "updated_by",
]);

// Fields a source may supply but is not required to — a valid row has them, but
// they can be derived from the other fields when a source doesn't have them.
const PROVIDER_OPTIONAL = new Set(["latitude", "longitude"]);

// `RecordKind.field` entries the database allows to be null but the data request
// requires from a provider — a source export should carry them even where intake
// itself tolerates their absence (e.g. an officer's last name).
const SPEC_REQUIRED = new Set(["Personnel.last_name"]);

// Internal geography, derived summaries, annotations, and intake's photo files
// are not provider-supplied records. The data request does not ask for arrest
// records or their reference rows.
const OMITTED_KINDS = new Set([
  "AgencyArrestProfile",
  "ArrestProfile",
  "PoliceBeat",
  "Arrest",
  "ArrestAgencyPersonnel",
  "ArrestCharge",
  "ArrestIncident",
  "ArrestOffense",
  "CensusTractHouseholdIncome",
  "HouseholdIncomeBand",
  "DataAnnotation",
  "PersonnelPhoto",
  "LocationPath",
  "LocationPathGeometry",
  "LocationPathAlias",
  "DataAnnotationType",
]);

// The identity column per record kind (the source's own stable id for the
// record). `id` for canonical entities; the natural key for the census kinds.
function identityColumn(recordKind: string): string {
  if (recordKind === "LocationPath") return "location_path_id";
  if (recordKind === "LocationPathAlias") return "alias_path";
  return "id";
}

function bareTable(qualified: string): string {
  return qualified.replace(/^public\./, "");
}

// One sentence on what each record represents. "Personnel" is deliberately the
// neutral term: it is anyone a licensing authority licenses, not only sworn
// officers.
const DESCRIPTIONS: Record<string, string> = {
  Agency:
    "A law-enforcement agency — a department, office, or unit that employs licensed personnel.",
  Personnel:
    "A person licensed or certified by a licensing authority — a sworn officer or any other licensed role (a dispatcher, jailer, reserve, etc.).",
  AgencyPersonnel:
    "An assignment: one person serving at one agency over a period (their appointment, and when it ended).",
  LicensingAuthority:
    "The body that licenses or certifies personnel — typically a state POST (Peace Officer Standards and Training).",
  License:
    "A license or certification a person holds, issued by a licensing authority.",
  LicenseAction:
    "An action a licensing authority takes on a license — issuance, renewal, suspension, revocation, or a disciplinary action with its case number, document, allegation, finding, and sanction.",
  CoverageLink:
    "A news article, report, or record documenting an incident or person.",
  CoverageLinkAgencyPersonnel:
    "Ties a piece of coverage to the specific assignment (person at an agency) it concerns.",
  AgencyPhoneNumber: "A phone or fax number for an agency.",
  AgencyAlternateName:
    "Another name an agency goes by, such as the spelling a source uses or a former name.",
  FederalAgency:
    "A federal law-enforcement agency (e.g. the FBI, DEA), distinct from its individual offices.",
  CivilCase: "A civil lawsuit naming an agency and/or its personnel.",
  CivilCasePersonnel:
    "Ties a civil case to a named assignment (person at an agency) it involves.",
  CivilCaseLink: "A source document or link for a civil case.",
};

const recordKindByTable = new Map<string, string>(
  Object.values(importTypeMetadata).map((meta) => [
    bareTable(meta.targetTable ?? ""),
    meta.recordKind,
  ]),
);

function fieldType(table: IntrospectedTable, columnName: string): string {
  const enumValues = table.enums.get(columnName);
  if (enumValues !== undefined) {
    return `one of: ${enumValues.map((value) => `\`${value}\``).join(", ")}`;
  }
  const column = table.columns.find(
    (candidate) => candidate.name === columnName,
  );
  const udt = column?.udtName ?? "text";
  const isArray = udt.startsWith("_");
  const scalar = isArray ? udt.slice(1) : udt;
  const label = ((): string => {
    switch (scalar) {
      case "text":
      case "varchar":
      case "bpchar":
      case "uuid":
        return "text";
      case "date":
        return "date (`YYYY-MM-DD`)";
      case "timestamptz":
      case "timestamp":
        return "timestamp (ISO 8601)";
      case "int2":
      case "int4":
      case "int8":
        return "integer";
      case "float4":
      case "float8":
      case "numeric":
        return "number";
      case "bool":
        return "boolean";
      case "jsonb":
      case "json":
        return "object (JSON)";
      case "geography":
      case "geometry":
        return "geometry (GeoJSON)";
      default:
        return scalar;
    }
  })();
  return isArray ? `list of ${label}` : label;
}

type FieldRow = {
  field: string;
  type: string;
  required: string;
  constraints: string;
  relationship: string;
};

function typeConstraint(table: IntrospectedTable, columnName: string): string {
  const column = table.columns.find(
    (candidate) => candidate.name === columnName,
  );
  const udt = (column?.udtName ?? "text").replace(/^_/, "");
  if (udt === "date") return "format `YYYY-MM-DD`";
  if (udt === "timestamptz" || udt === "timestamp") return "ISO 8601";
  return "";
}

function classifyTable(
  recordKind: string,
  table: IntrospectedTable,
): FieldRow[] {
  const identity = identityColumn(recordKind);
  const fkByColumn = new Map(
    table.foreignKeys.map((fk) => [fk.column, fk.targetTable]),
  );
  const rows: FieldRow[] = [];
  for (const column of table.columns) {
    if (DB_MANAGED.has(column.name)) continue;
    // A source can neither know nor provide these; omit them from the request.
    if (INTAKE_COMPUTED.has(column.name)) continue;
    if (INSTITUTE_CONTROLLED.has(column.name)) continue;
    const type = fieldType(table, column.name);
    const constraintParts: string[] = [];
    if (table.enums.has(column.name)) {
      constraintParts.push(
        `one of ${table.enums
          .get(column.name)!
          .map((v) => `\`${v}\``)
          .join(", ")}`,
      );
    }
    if (table.nonBlankColumns.has(column.name)) {
      constraintParts.push("non-empty");
    }
    const formatConstraint = typeConstraint(table, column.name);
    if (formatConstraint !== "") constraintParts.push(formatConstraint);

    if (column.name === identity) {
      rows.push({
        field: column.name,
        type,
        required: "yes",
        constraints: ["unique within your export; stable across exports"]
          .concat(constraintParts)
          .join("; "),
        relationship:
          "A stable id you assign to this record and reuse next time.",
      });
      continue;
    }
    const fkTarget = fkByColumn.get(column.name);
    if (fkTarget !== undefined) {
      const targetKind =
        recordKindByTable.get(bareTable(fkTarget)) ?? bareTable(fkTarget);
      rows.push({
        field: column.name,
        type,
        required: column.nullable ? "optional" : "yes",
        constraints: constraintParts.join("; ") || "—",
        relationship: `→ **${targetKind}**: your id for the linked ${targetKind}, present in the same export.`,
      });
      continue;
    }
    const required = PROVIDER_OPTIONAL.has(column.name)
      ? "optional"
      : SPEC_REQUIRED.has(`${recordKind}.${column.name}`)
        ? "yes"
        : column.nullable
          ? "optional"
          : "yes";
    rows.push({
      field: column.name,
      type,
      required,
      constraints: constraintParts.join("; ") || "—",
      relationship: "—",
    });
  }
  return rows;
}

function renderTable(rows: FieldRow[]): string {
  const header =
    "| Field | Type | Required | Constraints | Relationship / notes |\n|---|---|---|---|---|";
  const body = rows
    .map(
      (row) =>
        `| \`${row.field}\` | ${row.type} | ${row.required} | ${row.constraints} | ${row.relationship} |`,
    )
    .join("\n");
  return `${header}\n${body}`;
}

/**
 * Provider documentation combining schema-derived import fields with a maintained
 * raw-data request model. The latter describes acquisition coverage, not existing
 * canonical import support.
 */
export function generateDataRequestDoc(
  schema: IntrospectedSchema,
  rawDataRequestModel: string,
  dataChecklist: string,
  standardRequest: string,
): string {
  // The spec version is the schema's latest applied migration — it changes only
  // when the schema changes, so it is a stable identifier a provider can target.
  const specVersion = schema.migrations.versions.at(-1) ?? "unknown";
  const sections: string[] = [];
  for (const artifactKind of IMPORT_ARTIFACT_KINDS) {
    const meta = importTypeMetadata[artifactKind];
    if (meta.targetTable === undefined) continue;
    if (OMITTED_KINDS.has(meta.recordKind)) continue;
    const table = schema.tables.get(bareTable(meta.targetTable));
    if (table === undefined) continue;
    const rows = classifyTable(meta.recordKind, table);
    const description = DESCRIPTIONS[meta.recordKind] ?? "";
    sections.push(
      `### ${meta.recordKind}\n\n` +
        (description === "" ? "" : `${description}\n\n`) +
        `One row per ${meta.recordKind}.\n\n` +
        renderTable(rows),
    );
  }

  return `<!-- Generated by \`npm run generate:data-request-doc\` from the live database schema and scripts/templates/. Do not edit by hand. -->

# Public Data Request

${standardRequest.trimEnd()}

${dataChecklist.trimEnd()}

${rawDataRequestModel.trimEnd()}

## Appendix: Simplified Export Format

**If you do not already have an export format, you can use this one.** The tables
below give a starting set of fields for common records. They are examples of the
detail we want, not a limit on the records or fields requested in the checklist.
Please include the data you have, even if you cannot supply every field.

Existing native formats, NIBRS exports, and N-DEx-compatible data remain welcome;
use the [delivery guide](#delivery-identifiers-and-field-types) for those files.
Files with missing fields or a different layout may need additional preparation
before import, but you do not need to do that work before sharing them.

**Please explicitly identify data you do not have.** A CSV containing only column
headers, accompanied by an [availability entry](#data-availability), can show that
there are no records or that the data is not maintained. If you do not know the
columns, an availability entry without a file is enough. Do not use a redaction
marker for data you do not have.

**Format version: \`${specVersion}\`.** If you use the Simplified Export Format,
include this number as \`spec_version\` in the file list described below.

## File naming and layout

- **One file per record type.** Name each file \`<request-id>.<Kind>.csv\`, where
  \`<request-id>\` identifies this export (any short label you choose, e.g.
  \`az-post-2026-06\`) and \`<Kind>\` is the record type from the sections below,
  spelled exactly (e.g. \`az-post-2026-06.Agency.csv\`,
  \`az-post-2026-06.AgencyPersonnel.csv\`, \`az-post-2026-06.Personnel.csv\`).
- **CSV**, UTF-8, with a **header row** of field names, one record per row.
  (If CSV is impractical, talk to us — the field definitions are the same in any
  tabular or JSON form.)
- Use the **same \`<request-id>\`** across all files in one export so we can link
  references between them.

## Manifest

Include **exactly one** manifest in the export — \`manifest.json\`,
\`manifest.yaml\`, or \`manifest.csv\` — listing the spec version you targeted and
every file you are sending. It lets us confirm the export is complete and know
which record type each file holds. It carries:

- \`spec_version\` — the spec version above your export targets.
- \`request_id\` — the \`<request-id>\` shared by your files.
- \`files\` — one entry per data file: its \`file\` name, the \`kind\` (record type)
  it holds, and the \`rows\` it contains.

\`manifest.json\`:

    {
      "spec_version": "${specVersion}",
      "request_id": "az-post-2026-06",
      "files": [
        { "file": "az-post-2026-06.Agency.csv", "kind": "Agency", "rows": 1234 },
        { "file": "az-post-2026-06.Personnel.csv", "kind": "Personnel", "rows": 5678 }
      ]
    }

\`manifest.yaml\` is the same shape. \`manifest.csv\` is one row per file with the
header \`spec_version,request_id,file,kind,rows\` (repeat the version and request
id on every row).

## How to read this

For each example record type, the table below lists its fields — with the
type, whether it is required, its constraints, and any relationship to another
record:

- **Required \`yes\`** — needed for a complete record in this format. If you do
  not have it, include the available data and explain the gap in the availability file.
- **\`optional\`** — include it when you have it; otherwise indicate its availability.
- **Constraints** — an allowed value set, a non-empty requirement, or a date/time
  format the field must follow.
- **Relationship** — when a field points at another record (a foreign key), it
  names the record type it links to.

### Ids and references

- Every record needs **your own id** (the \`id\` field): any string that is unique
  within your export and that you keep the same for the same record in future
  exports.
- A **reference** field (e.g. \`agency_id\`, \`personnel_id\`) is the \`id\` you gave the
  linked record elsewhere in the same export — so a record you reference must
  also be included when available. If it is unavailable or withheld, identify that
  explicitly in the availability file rather than inventing a linked record.

### A starting point — include additional fields

These examples help describe the data we want. **You can, and should, include any other
fields your source has** — the more context the better. Put every field that is
**not defined below** under a source-specific prefix so we can tell your fields
from ours: prefix the field name with **\`x-\`** (e.g. \`x-rank\`, \`x-badge_issued_on\`,
\`x-orig_agency_code\`). We preserve \`x-\` fields with the record; we never require
them, and we never guess their meaning.

## Simplified record types

${sections.join("\n\n")}
`;
}
