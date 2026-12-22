import { zodProblems } from "../../../../../../src/shared/zod-problems.js";
import { z } from "zod";
import { moduleSourceNamespace } from "../../../../../../src/cli/source-namespace.js";
import {
  readDocumentEvidence,
  UnavailableDocumentSchema,
} from "./acquire/document-evidence.js";
import { documentStem } from "./acquire/collect-documents.js";
import { isDeepStrictEqual } from "node:util";
import { readFile } from "node:fs/promises";

import path from "node:path";
import { parse as parseCsvSync } from "csv-parse/sync";
import { parse as parseYaml } from "yaml";
import { assertRequiredColumns } from "../../../../../../src/cli/transform/assert-required-columns.js";
import { canonicalLicenseType } from "../../../../../../src/shared/license.js";
import type {
  SourceTransform,
  EmittedRecords,
} from "../../../../../../src/cli/transform/source-transform.js";
import type { InputAccounting } from "../../../../../../src/cli/transform/accounting.js";
import type { Finding } from "../../../../../../src/shared/data-annotations.js";
import { artifactStem, EXCLUDED_AGENCY_REASON } from "./acquire/collect.js";
import type { OrderAnalysis } from "./acquire/collect-documents.js";
import { WORKBOOK_FILES } from "./acquire/discipline-workbooks.js";
import type { Label } from "../../../../../../src/shared/labels.js";

/** Every POST disciplinary action is an adverse action on the officer's licenses (owner, 2026-12-13). */
const ADVERSE_ACTION: Label = { text: "Adverse Action", tone: "warning" };

const SOURCE = moduleSourceNamespace(import.meta.url);

/**
 * MN POST — reconstructs the Minnesota rows from the scraped POST License Search
 * data. The `acquire` phase downloads these raw inputs (preserving the site's
 * own format — csv stays csv, json stays json) under
 * `$INTAKE_WORKSPACE/com/site/my/mnitservices/post-license-search/source/`:
 *
 *   - `agency-ids.yaml`  — agency name → Salesforce `a2j…` id (the durable
 *                          identity ledger; every emitted agency is keyed by this id).
 *   - `agencies.csv`     — the active-agency list (name, address, city, state,
 *                          zip, chief, email); joined to agencies by name.
 *   - `*.roster.json`    — one per-agency roster (the raw officer list from the
 *                          site). The filename slug identifies the agency; each
 *                          row carries `contactId` (person), `licenseId`
 *                          (license), `name` ("Last, First Middle"),
 *                          `licenseType`, `status`, and `originalLicenseIssueDate`.
 *   - `discipline-personnel.json` — exact license-search rows and supplied
 *                          employment histories for the discipline workbook.
 *   - `*.detail.json`    — per-officer detail: `activeEmployment` is counted
 *                          against the rosters; `licenses.POSTLicenseList`
 *                          identifies their contact, and `disciplinaryActions`
 *                          drives the discipline records.
 *   - `*.document.json`  — one per disciplinary order document (the PDF the
 *                          action links to): its extracted text and the
 *                          analysis of what it says (allegation, violation,
 *                          finding, chief's action, sanction), keyed by URL.
 *
 * Entities (TCOLE-shaped): a single `LicensingAuthorities` (MN POST), `Agencies`
 * (keyed by the a2j id), `Personnel` (keyed by `contactId`), `Licenses` (keyed by
 * `licenseId`), and `AgencyPersonnel` (a roster agency_personnel row keyed
 * `${agency.id}|${licenseId}`, one per license on the roster's agency roster,
 * with no end date and `reported_employment` `employed`). Cross-references carry source keys the import resolves to canonical
 * ids. `title` holds the `licenseType` (the closest role MN provides);
 * `start_date` is `originalLicenseIssueDate` (the roster is a current snapshot
 * with no assignment dates). Deterministic: no network, clock, or randomness.
 */

// The roster CSV columns this source reads, each header string defined exactly
// once. Object.values(AGENCY_CSV) is the required-columns list asserted at read
// (a renamed header fails loud instead of silently dropping address/contact);
// every read goes through AGENCY_CSV.<key>, so a rename is a one-line change.
const AGENCY_CSV = {
  agency: "Agency",
  state: "State",
  city: "City",
  address: "Address",
  zip: "Zip",
  chief: "Chief Law Enforcement Officer",
  email: "Organization Email",
} as const;

// Each acquired file is checked with zod: a field of another type is a
// changed shape that stops the transform, naming the file (owner,
// 2026-12-22: use zod to validate the models). A field that is missing
// or null holds no data (owner, 2026-12-22: null is no data).
const text = z.string();
const optionalText = z.string().nullish();
const officerDetailShape = z.object({
  licenses: z
    .object({
      POSTLicenseList: z
        .array(
          z.object({
            contactId: optionalText,
            licenseId: optionalText,
            licenseType: optionalText,
            status: optionalText,
            originalLicenseIssueDate: optionalText,
          }),
        )
        .nullish(),
    })
    .nullish(),
  activeEmployment: z.unknown().optional(),
  disciplinaryActions: z.unknown().optional(),
  education: z.unknown().optional(),
});
type OfficerDetail = z.infer<typeof officerDetailShape>;

const disciplineInventoryShape = z.object({
  missingActions: z.array(z.object({ licenseNumber: text, contactId: text })),
  people: z.array(
    z.object({
      licenseNumber: text,
      name: text,
      sourceRow: z.number(),
      officer: z.object({
        contactId: text,
        licenseId: text,
        // Null is no data (owner, 2026-12-22); a wrong type still stops.
        name: optionalText,
        licenseType: optionalText,
        status: optionalText,
        originalLicenseIssueDate: optionalText,
      }),
      history: z.array(
        z.object({
          sourceRow: z.number(),
          agencyName: text,
          startDate: text,
          endDate: text,
        }),
      ),
    }),
  ),
});
const agencyIdsShape = z.record(
  z.string(),
  z.object({ id: z.string().optional() }),
);
const skippedShape = z.object({
  skippedAgencies: z.array(
    z.object({ agencyName: optionalText, reason: optionalText }).nullable(),
  ),
  skippedDocuments: z.array(z.unknown()),
});
const unresolvedAgenciesShape = z.array(
  z.object({ agencyName: text, kind: text, reason: text }),
);
// The rows of each list, with each field read below. Text fields may be
// missing or null (no data); a field of another type is a changed shape.
const rosterRowShape = z.object({
  contactId: optionalText,
  licenseId: optionalText,
  name: optionalText,
  licenseType: optionalText,
  status: optionalText,
  originalLicenseIssueDate: optionalText,
});
const employmentRowShape = z.object({ agencyName: optionalText });
const actionRowShape = z.object({
  contactId: optionalText,
  caseNumber: optionalText,
  complaintId: optionalText,
  documentName: optionalText,
  documentURL: optionalText,
  effectiveDate: optionalText,
  expirationDate: optionalText,
});
const courseRowShape = z.object({
  courseId: optionalText,
  contactId: optionalText,
  name: optionalText,
  endDate: optionalText,
  credits: z.number().nullish(),
  sponsorname: optionalText,
  sponsorInstructor: optionalText,
});
const unresolvedLicenseShape = z.object({
  licenseNumber: optionalText,
  name: optionalText,
  sourceRow: z.unknown(),
});

function fileFits<T extends z.ZodType>(
  schema: T,
  file: string,
  value: unknown,
): z.infer<T> {
  const fits = schema.safeParse(value);
  if (!fits.success)
    throw new Error(
      `${SOURCE} ${path.basename(file)} does not have the expected shape (${zodProblems(fits.error)}).`,
    );
  return fits.data;
}

function rowFits<T extends z.ZodType>(
  schema: T,
  value: unknown,
  where: string,
): z.infer<T> {
  const fits = schema.safeParse(value);
  if (!fits.success)
    throw new Error(
      `${SOURCE} ${where} does not have the expected shape (${zodProblems(fits.error)}).`,
    );
  return fits.data;
}

export const transform: SourceTransform = async ({ paths }) => {
  const rosterPaths = paths.filter((p) => p.endsWith(".roster.json")).sort();
  const idMapPath = paths.find((p) => path.basename(p) === "agency-ids.yaml");
  const csvPath = paths.find((p) => p.toLowerCase().endsWith(".csv"));
  if (idMapPath === undefined) {
    throw new Error(
      "com/site/my/mnitservices/post-license-search expects an agency-ids.yaml (agency name → a2j id).",
    );
  }

  const idMap = fileFits(
    agencyIdsShape,
    idMapPath,
    parseYaml(await readFile(idMapPath, "utf8")),
  );
  const accounting = {
    agencyIds: newAccounting("agency-ids.yaml"),
    csv: newAccounting("agencies.csv"),
    roster: newAccounting("roster.json officers"),
    detailLicenses: newAccounting("detail.json licenses"),
    employment: newAccounting("detail.json activeEmployment"),
    actions: newAccounting("detail.json disciplinaryActions"),
    education: newAccounting("detail.json education"),
    people: newAccounting("discipline-personnel.json people"),
    history: newAccounting("discipline-personnel.json history"),
    missingActions: newAccounting("discipline-personnel.json missingActions"),
    unresolvedLicenses: newAccounting("discipline-unresolved-licenses.json"),
    documents: newAccounting("document.json"),
    skippedAgencies: newAccounting("skipped.yaml skippedAgencies"),
    skippedDocuments: newAccounting("skipped.yaml skippedDocuments"),
  };
  const authorityFindings: Finding[] = [];
  const personnelFindings = new Map<string, Finding[]>();

  const agencyBySlug = new Map<string, { name: string; id: string }>();
  for (const [name, entry] of Object.entries(idMap)) {
    accounting.agencyIds.read += 1;
    const id = entry?.id;
    if (typeof id !== "string" || id.trim() === "") {
      throw new Error(
        `${SOURCE} agency-ids.yaml: agency ${name} has a blank id.`,
      );
    }
    agencyBySlug.set(slugify(name), { name, id });
  }

  const unavailable = [] as Array<
    import("./acquire/collect-documents.js").SkippedDocument
  >;
  const skippedAgencyReasons = new Map<string, string>();
  for (const file of paths.filter((p) => path.basename(p) === "skipped.yaml")) {
    const report = fileFits(
      skippedShape,
      file,
      parseYaml(await readFile(file, "utf8")),
    );
    unavailable.push(
      ...report.skippedDocuments.map((entry) =>
        UnavailableDocumentSchema.parse(entry),
      ),
    );
    for (const entry of report.skippedAgencies) {
      accounting.skippedAgencies.read += 1;
      const agencyName = nullIfBlank(asString(entry?.agencyName));
      const reason = nullIfBlank(asString(entry?.reason));
      if (agencyName === null || reason === null)
        throw new Error(`${SOURCE}: malformed skipped agency report`);
      skippedAgencyReasons.set(agencyName, reason);
      if (reason === EXCLUDED_AGENCY_REASON) {
        count(accounting.skippedAgencies, "excluded");
        continue;
      }
      accounting.skippedAgencies.reported += 1;
      authorityFindings.push({
        code: "agency-not-found",
        type: "error",
        field: AGENCY_CSV.agency,
        value: agencyName,
        message: `${agencyName} is on the state's list of law enforcement agencies, but the state's license search did not return exactly one agency with that name, so the agency and its officers were left out.`,
        evidence: [{ file: path.basename(file), agency: agencyName }],
        source_namespace: SOURCE,
        source_record_id: agencyName,
      });
    }
  }
  accounting.skippedDocuments.read = unavailable.length;
  const usedUnavailable = new Set<(typeof unavailable)[number]>();

  const csvByName = new Map<string, Record<string, string>>();
  const csvNamesUsed = new Set<string>();
  const csvRows: Array<Record<string, string>> = [];
  if (csvPath !== undefined) {
    csvRows.push(...parseCsv(await readFile(csvPath, "utf8")));
    if (csvRows[0] !== undefined) {
      // Fail loud if the roster CSV is missing a column this source reads,
      // rather than silently emitting agencies with no address/contact.
      assertRequiredColumns(
        Object.keys(csvRows[0]),
        Object.values(AGENCY_CSV),
        csvPath,
      );
    }
    for (const [index, row] of csvRows.entries()) {
      accounting.csv.read += 1;
      const name = (row[AGENCY_CSV.agency] ?? "").trim();
      if (name === "") {
        throw new Error(
          `${SOURCE} ${path.basename(csvPath)} row ${index + 2}: blank agency name.`,
        );
      }
      const previous = csvByName.get(name);
      if (previous !== undefined && !isDeepStrictEqual(previous, row)) {
        throw new Error(
          `${SOURCE} ${path.basename(csvPath)} row ${index + 2}: agency ${name} is listed twice with different content.`,
        );
      }
      csvByName.set(name, row);
    }
  }

  const disciplinePeoplePath = paths.find(
    (file) => path.basename(file) === "discipline-personnel.json",
  );
  const inventory =
    disciplinePeoplePath === undefined
      ? undefined
      : fileFits(
          disciplineInventoryShape,
          disciplinePeoplePath,
          JSON.parse(await readFile(disciplinePeoplePath, "utf8")),
        );
  const contactsByDetailFilename = new Map<string, string>();
  for (const person of inventory?.people ?? []) {
    const filename = `${artifactStem(person.officer.licenseId)}.detail.json`;
    const contactId = person.officer.contactId;
    const previous = contactsByDetailFilename.get(filename);
    if (previous !== undefined && previous !== contactId)
      throw new Error(
        `com/site/my/mnitservices/post-license-search detail ${filename}: conflicting request contact identity`,
      );
    contactsByDetailFilename.set(filename, contactId);
  }

  const details: Array<{ file: string; detail: OfficerDetail }> = [];
  const employmentRows: Array<{ file: string; keys: string[] }> = [];
  for (const file of paths.filter((p) =>
    p.toLowerCase().endsWith(".detail.json"),
  )) {
    const detail = fileFits(
      officerDetailShape,
      file,
      JSON.parse(await readFile(file, "utf8")),
    );
    details.push({ file: path.basename(file), detail });
    const contactIds = new Set<string>();
    const requestedContact = contactsByDetailFilename.get(path.basename(file));
    if (requestedContact !== undefined) contactIds.add(requestedContact);
    for (const license of detail.licenses?.POSTLicenseList ?? []) {
      const contactId = nullIfBlank(license.contactId);
      if (contactId === null) continue;
      if (requestedContact !== undefined && requestedContact !== contactId) {
        throw new Error(
          `com/site/my/mnitservices/post-license-search detail ${path.basename(file)}: contact mismatch with confirmed request ${requestedContact}`,
        );
      }
      contactIds.add(contactId);
    }
    for (const [index, rawEmployment] of rowsOf(
      detail.activeEmployment,
      "No employment found",
      `detail ${path.basename(file)} activeEmployment`,
    ).entries()) {
      accounting.employment.read += 1;
      const employment = rowFits(
        employmentRowShape,
        rawEmployment,
        `detail ${path.basename(file)} activeEmployment row ${index + 1}`,
      );
      const name = nullIfBlank(asString(employment.agencyName));
      if (name === null) {
        throw new Error(
          `${SOURCE} detail ${path.basename(file)} activeEmployment row ${index + 1}: blank agencyName.`,
        );
      }
      const key = slugify(name);
      employmentRows.push({
        file: path.basename(file),
        keys: [...contactIds].map((contactId) => `${contactId}|${key}`),
      });
    }
  }

  const licensingAuthorities: EmittedRecords = {
    "mn-post": {
      metadata: { defects: authorityFindings },
      spec: {
        name: "Minnesota Board of Peace Officer Standards and Training",
        abbreviation: "MN POST",
        website: "https://dps.mn.gov/entity/post",
        source_namespaces: [moduleSourceNamespace(import.meta.url)],
        location_path_id: "mn",
      },
    },
  };
  const agencies: EmittedRecords = {};
  const personnel: EmittedRecords = {};
  const authorityLicenses: EmittedRecords = {};
  const licenses: EmittedRecords = {};
  const agencyPersonnel: EmittedRecords = {};

  const addLicense = (
    contactId: string,
    licenseType: string,
    status: string | null,
    firstAwarded: string | null,
    sourceLicenseId: string,
  ): string => {
    const canonicalType = canonicalLicenseType(licenseType);
    const authorityLicenseId = `mn-post|${canonicalType}`;
    const licenseHoldingKey = `${contactId}|${canonicalType}`;
    const spec = {
      personnel_id: contactId,
      authority_license_id: authorityLicenseId,
      status,
      first_awarded: firstAwarded,
    };
    const previous = licenses[licenseHoldingKey]?.spec;
    if (previous !== undefined && !isDeepStrictEqual(previous, spec)) {
      throw new Error(
        `com/site/my/mnitservices/post-license-search: conflicting license ${sourceLicenseId} for contact ${contactId}, type ${canonicalType}`,
      );
    }
    authorityLicenses[authorityLicenseId] = {
      spec: {
        licensing_authority_id: "mn-post",
        name: canonicalType,
      },
    };
    licenses[licenseHoldingKey] = { spec };
    return licenseHoldingKey;
  };

  const addAgency = (agency: { id: string; name: string }): void => {
    if (agencies[agency.id] === undefined) {
      const csv = csvByName.get(agency.name);
      if (csv !== undefined) csvNamesUsed.add(agency.name);
      // address/city/zip are OMITTED (undefined) when the Q2 sheet lacks them —
      // never null. An omitted field is the temporarily-absent partial state,
      // resolved at import from a CLI-managed cache value and required non-empty by
      // the AgencyCreate mutation; null would instead mean "set this column to
      // null", which a required location field must never be.
      const location: Record<string, string> = {
        // Every MN POST agency is in Minnesota; the Q2 sheet confirms it.
        state: nullIfBlank(csv?.[AGENCY_CSV.state]) ?? "MN",
      };
      const city = nullIfBlank(csv?.[AGENCY_CSV.city]);
      const address = nullIfBlank(csv?.[AGENCY_CSV.address]);
      const zipCode = nullIfBlank(csv?.[AGENCY_CSV.zip]);
      if (city !== null) location.city = city;
      if (address !== null) location.address = address;
      if (zipCode !== null) {
        location.zip_code = zipCode.replace(/^(\d{5})(\d{4})$/, "$1-$2");
      }
      agencies[agency.id] = {
        spec: {
          name: agency.name,
          ...location,
          contact_name: nullIfBlank(csv?.[AGENCY_CSV.chief]),
          contact_email: nullIfBlank(csv?.[AGENCY_CSV.email]),
        },
      };
    }
  };

  const rosterOutcomes = new Map<string, "emitted" | "reported">();
  for (const rosterPath of rosterPaths) {
    const rosterFile = path.basename(rosterPath);
    const fileSlug = path
      .basename(rosterPath, ".roster.json")
      .replace(/-[0-9a-f]{12}$/, "");
    const roster: unknown = JSON.parse(await readFile(rosterPath, "utf8"));
    if (!Array.isArray(roster)) {
      throw new Error(
        `${SOURCE} roster ${rosterFile}: expected a list of officers.`,
      );
    }
    const agency = agencyBySlug.get(fileSlug);
    if (agency === undefined) {
      // An allow-empty agency has no officers and no id, so it is absent from
      // agency-ids.yaml and produces nothing. An unmapped roster with officers
      // is a real error.
      if (roster.length === 0) {
        continue;
      }
      throw new Error(
        `com/site/my/mnitservices/post-license-search roster ${rosterFile} has no agency in agency-ids.yaml (slug ${fileSlug}).`,
      );
    }

    addAgency(agency);

    for (const [index, rawRow] of roster.entries()) {
      accounting.roster.read += 1;
      const where = `roster ${rosterFile} row ${index + 1}`;
      const row = rowFits(rosterRowShape, rawRow, where);
      // Every officer on the roster is imported, disciplined or not — an
      // officer's discipline history is exactly what this database exists to
      // record, so it is never a reason to drop them. (The per-officer detail
      // JSONs carry the `disciplinaryActions` themselves; importing those as
      // LicenseActions is a separate, additive step.)
      const contactId = nullIfBlank(asString(row.contactId));
      if (contactId === null) {
        throw new Error(`${SOURCE} ${where}: blank contactId.`);
      }
      const licenseId = nullIfBlank(asString(row.licenseId));
      if (licenseId === null) {
        throw new Error(`${SOURCE} ${where}: blank licenseId.`);
      }
      const outcomeKey = `${contactId}|${slugify(agency.name)}`;
      const rowFinding = {
        type: "error" as const,
        evidence: [{ file: rosterFile, row: index + 1 }],
        source_namespace: SOURCE,
        source_record_id: `${agency.id}|${licenseId}`,
      };
      const name = parseOfficerName(asString(row.name));
      if (name.first === null) {
        accounting.roster.reported += 1;
        rosterOutcomes.set(outcomeKey, "reported");
        authorityFindings.push({
          ...rowFinding,
          code: "roster-officer-without-name",
          field: "name",
          value: asString(row.name) ?? null,
          message: `An officer on the roster of ${agency.name} was left out because the roster gives no first name for the officer.`,
        });
        continue;
      }
      const licenseType = nullIfBlank(asString(row.licenseType));
      const startDate = toDate(
        asString(row.originalLicenseIssueDate),
        `${where} originalLicenseIssueDate`,
      );

      const person = {
        id: contactId,
        first_name: name.first,
        last_name: name.last,
        middle_name: name.middle,
      };
      const previousPerson = personnel[contactId]?.spec;
      if (
        previousPerson !== undefined &&
        !isDeepStrictEqual(previousPerson, person)
      ) {
        throw new Error(
          `${SOURCE}: conflicting person ${contactId} (${where})`,
        );
      }
      personnel[contactId] = { spec: person };

      // The officer's holding of an MN POST license type. Keyed and referenced by
      // (officer, canonical type); the type is its own AuthorityLicense.
      const licenseHoldingKey =
        licenseType === null
          ? null
          : addLicense(
              contactId,
              licenseType,
              nullIfBlank(asString(row.status)),
              startDate,
              licenseId,
            );

      if (startDate === null || licenseType === null) {
        accounting.roster.reported += 1;
        rosterOutcomes.set(outcomeKey, "reported");
        const missing =
          startDate !== null
            ? "license type"
            : licenseType !== null
              ? "license issue date"
              : "license issue date or license type";
        authorityFindings.push({
          ...rowFinding,
          code: "roster-officer-without-assignment",
          field:
            startDate === null ? "originalLicenseIssueDate" : "licenseType",
          value:
            (startDate === null
              ? asString(row.originalLicenseIssueDate)
              : asString(row.licenseType)) ?? null,
          message: `${[name.first, name.middle, name.last].filter((part) => part !== null).join(" ")} is on the roster of ${agency.name}, but the roster gives no ${missing} for this officer, so the officer's job at the agency was left out.`,
        });
        continue;
      }

      // One agency_personnel row per license on this agency's roster. The
      // officer is on the current roster, so the row has no end date and is
      // reported as employed. The role and license-issue-date interpretation is unchanged.
      const agencyPersonnelKey = `${agency.id}|${licenseId}`;
      const agencyPersonnelRow = {
        agency_id: agency.id,
        personnel_id: contactId,
        start_date: startDate,
        end_date: null,
        title: licenseType,
        license_id: licenseHoldingKey,
        reported_employment: "employed",
        labels: [],
      };
      const previousAgencyPersonnelRow =
        agencyPersonnel[agencyPersonnelKey]?.spec;
      if (previousAgencyPersonnelRow !== undefined) {
        if (
          !isDeepStrictEqual(previousAgencyPersonnelRow, agencyPersonnelRow)
        ) {
          throw new Error(
            `${SOURCE}: conflicting roster agency_personnel row ${agencyPersonnelKey} (${where})`,
          );
        }
        count(accounting.roster, "repeated row");
        continue;
      }
      agencyPersonnel[agencyPersonnelKey] = { spec: agencyPersonnelRow };
      accounting.roster.emitted += 1;
      rosterOutcomes.set(outcomeKey, "emitted");
    }
  }

  if (inventory !== undefined) {
    const unresolvedPath = paths.find(
      (file) => path.basename(file) === "discipline-unresolved-agencies.json",
    );
    const unresolvedAgencies = new Map<string, string>();
    if (unresolvedPath !== undefined) {
      const report = fileFits(
        unresolvedAgenciesShape,
        unresolvedPath,
        JSON.parse(await readFile(unresolvedPath, "utf8")),
      );
      for (const entry of report) {
        const reason = nullIfBlank(entry.reason);
        if (
          entry.kind !== "skip" ||
          reason === null ||
          nullIfBlank(entry.agencyName) === null
        ) {
          throw new Error(
            "com/site/my/mnitservices/post-license-search: malformed unresolved agency report",
          );
        }
        unresolvedAgencies.set(entry.agencyName, reason);
      }
    }
    for (const person of inventory.people) {
      accounting.people.read += 1;
      const row = person.officer;
      const contactId = nullIfBlank(row.contactId);
      const name = parseOfficerName(asString(row.name));
      if (contactId === null || name.first === null) {
        throw new Error(
          `com/site/my/mnitservices/post-license-search discipline license ${person.licenseNumber}: missing person identity`,
        );
      }
      const spec = {
        id: contactId,
        first_name: name.first,
        last_name: name.last,
        middle_name: name.middle,
      };
      const previous = personnel[contactId]?.spec;
      if (previous !== undefined && !isDeepStrictEqual(previous, spec)) {
        throw new Error(
          `com/site/my/mnitservices/post-license-search: conflicting person ${contactId}`,
        );
      }
      personnel[contactId] = { spec };
      // As on the roster, a license with no type adds no license holding.
      const licenseType = row.licenseType ?? null;
      if (licenseType !== null)
        addLicense(
          contactId,
          licenseType,
          nullIfBlank(row.status),
          toDate(
            asString(row.originalLicenseIssueDate),
            `discipline license ${person.licenseNumber} originalLicenseIssueDate`,
          ),
          row.licenseId,
        );
      accounting.people.emitted += 1;
      for (const employment of person.history) {
        accounting.history.read += 1;
        const agencyId = idMap[employment.agencyName]?.id;
        if (agencyId === undefined) {
          if (unresolvedAgencies.has(employment.agencyName)) {
            accounting.history.reported += 1;
            authorityFindings.push({
              code: "employment-history-agency-not-found",
              type: "error",
              field: "agencyName",
              value: employment.agencyName,
              message: `A past job at ${employment.agencyName} (${employment.startDate} to ${employment.endDate}) for license ${person.licenseNumber} was left out because the state's license search did not return exactly one agency with that name.`,
              evidence: [
                { file: WORKBOOK_FILES.history, row: employment.sourceRow },
              ],
              source_namespace: SOURCE,
              source_record_id: `${WORKBOOK_FILES.history}#${employment.sourceRow}`,
            });
            continue;
          }
          throw new Error(
            `com/site/my/mnitservices/post-license-search history ${employment.agencyName}: no agency in agency-ids.yaml`,
          );
        }
        addAgency({ id: agencyId, name: employment.agencyName });
        // Reuse the roster title interpretation: POST license type, not a job rank.
        // The history does not attribute a particular license holding to this
        // employment. Contact identity coalesces the same employment repeated
        // under multiple licenses.
        const key = `history|${contactId}|${agencyId}|${employment.startDate}|${employment.endDate}`;
        const assignment = {
          agency_id: agencyId,
          personnel_id: contactId,
          start_date: employment.startDate,
          end_date: employment.endDate,
          title: row.licenseType,
          license_id: null,
          labels: [],
        };
        const previousAssignment = agencyPersonnel[key]?.spec;
        if (
          previousAssignment !== undefined &&
          !isDeepStrictEqual(previousAssignment, assignment)
        ) {
          throw new Error(
            `com/site/my/mnitservices/post-license-search: conflicting history assignment ${key}`,
          );
        }
        agencyPersonnel[key] = { spec: assignment };
        accounting.history.emitted += 1;
      }
    }

    if (!Array.isArray(inventory.missingActions)) {
      throw new Error(
        `${SOURCE} discipline-personnel.json: missingActions is not a list.`,
      );
    }
    const peopleByLicense = new Map(
      inventory.people.map((person) => [person.licenseNumber, person]),
    );
    for (const missing of inventory.missingActions) {
      accounting.missingActions.read += 1;
      const person = peopleByLicense.get(missing.licenseNumber);
      if (person === undefined) {
        throw new Error(
          `${SOURCE} discipline-personnel.json: missingActions names license ${missing.licenseNumber}, which is not in people.`,
        );
      }
      accounting.missingActions.reported += 1;
      authorityFindings.push({
        code: "disciplined-license-without-action",
        type: "error",
        field: "disciplinaryActions",
        value: null,
        message: `License ${person.licenseNumber} (${person.name}) is on the state's list of disciplined officers, but the state's license search lists no disciplinary action for it, so no discipline was added for this officer.`,
        evidence: [{ file: WORKBOOK_FILES.discipline, row: person.sourceRow }],
        source_namespace: SOURCE,
        source_record_id: person.licenseNumber,
      });
    }

    const unresolvedLicensesPath = paths.find(
      (file) => path.basename(file) === "discipline-unresolved-licenses.json",
    );
    if (unresolvedLicensesPath === undefined) {
      throw new Error(
        `${SOURCE} expects discipline-unresolved-licenses.json with discipline-personnel.json.`,
      );
    }
    const unresolvedLicenses: unknown = JSON.parse(
      await readFile(unresolvedLicensesPath, "utf8"),
    );
    if (!Array.isArray(unresolvedLicenses)) {
      throw new Error(
        `${SOURCE} discipline-unresolved-licenses.json: expected a list.`,
      );
    }
    for (const [index, rawEntry] of unresolvedLicenses.entries()) {
      const entry = rowFits(
        unresolvedLicenseShape,
        rawEntry,
        `discipline-unresolved-licenses.json entry ${index + 1}`,
      );
      accounting.unresolvedLicenses.read += 1;
      const licenseNumber = nullIfBlank(asString(entry?.licenseNumber));
      const name = nullIfBlank(asString(entry?.name));
      if (
        licenseNumber === null ||
        name === null ||
        typeof entry.sourceRow !== "number"
      ) {
        throw new Error(
          `${SOURCE} discipline-unresolved-licenses.json: an entry has no licenseNumber, name or sourceRow.`,
        );
      }
      accounting.unresolvedLicenses.reported += 1;
      authorityFindings.push({
        code: "disciplined-license-not-found",
        type: "error",
        field: "licenseNumber",
        value: licenseNumber,
        message: `License ${licenseNumber} (${name}) is on the state's list of disciplined officers, but the state's license search did not return exactly one matching license, so the officer and the discipline were left out.`,
        evidence: [{ file: WORKBOOK_FILES.discipline, row: entry.sourceRow }],
        source_namespace: SOURCE,
        source_record_id: licenseNumber,
      });
    }
  }

  // The person detail API carries additional and historical license types that
  // are not necessarily present on the current agency roster. Preserve every
  // valid holding for a person admitted by a roster or exact license search.
  for (const { file, detail } of details) {
    for (const row of detail.licenses?.POSTLicenseList ?? []) {
      accounting.detailLicenses.read += 1;
      const contactId = nullIfBlank(asString(row.contactId));
      const licenseId = nullIfBlank(asString(row.licenseId));
      const licenseType = nullIfBlank(asString(row.licenseType));
      if (contactId === null || licenseId === null || licenseType === null) {
        throw new Error(
          `com/site/my/mnitservices/post-license-search license: missing contactId, licenseId, or licenseType (${licenseId}, ${contactId})`,
        );
      }
      if (personnel[contactId] === undefined) {
        throw new Error(
          `com/site/my/mnitservices/post-license-search license ${licenseId}: unknown person contactId ${contactId}`,
        );
      }
      addLicense(
        contactId,
        licenseType,
        nullIfBlank(asString(row.status)),
        toDate(
          asString(row.originalLicenseIssueDate),
          `detail ${file} license ${licenseId} originalLicenseIssueDate`,
        ),
        licenseId,
      );
      accounting.detailLicenses.emitted += 1;
    }
  }

  // License actions: each officer's detail JSON carries a `disciplinaryActions`
  // list (the string "No POST Disciplinary Actions found" when there are none).
  // Read them for all officers, since the roster's boolean flag can drift from
  // the authoritative list. Each POST disciplinary action is a LicenseAction on
  // every Minnesota license the officer holds: the Board acts on the person,
  // not on one license type.
  const licenseActions: EmittedRecords = {};
  const coverageLinks: EmittedRecords = {};
  type DisciplinaryAction = {
    key: string;
    contactId: string;
    caseNumber: string;
    complaintId: string;
    documentName: string | null;
    documentUrl: string | null;
    effectiveDate: string | null;
    expirationDate: string | null;
    defects: Finding[];
    documents: CitedDocument[];
    // What the action's document says. Undefined when its document is not
    // available: the fields are then left out so stored text stays.
    analysis: OrderAnalysis | undefined;
  };
  const disciplinaryActions = new Map<string, DisciplinaryAction>();

  // What each document says, by the URL the action links to. An action whose
  // document the site no longer serves (see acquire's skip report) has no entry
  // and omits the document fields so stored narratives remain unchanged.
  type CitedDocument = {
    sha256: string;
    analysis: OrderAnalysis;
    actions: { contactId: string; caseNumber: string }[];
    text: string;
  };
  const documentsByUrl = new Map<string, CitedDocument[]>();
  const documentFiles = new Map<CitedDocument, string>();
  const evidenceByComplaint = new Map<
    string,
    Pick<CitedDocument, "sha256" | "analysis">
  >();
  for (const jsonPath of paths.filter((p) =>
    p.toLowerCase().endsWith(".document.json"),
  )) {
    const document = await readDocumentEvidence(jsonPath);
    const evidence = {
      sha256: document.sha256,
      analysis: document.analysis,
      actions: document.actions,
      text: document.text,
    };
    const documents = documentsByUrl.get(document.url) ?? [];
    documents.push(evidence);
    documentsByUrl.set(document.url, documents);
    documentFiles.set(evidence, path.basename(jsonPath));
  }
  const usedDocuments = new Set<CitedDocument>();

  for (const { file, detail } of details) {
    for (const rawAction of rowsOf(
      detail.disciplinaryActions,
      "No POST Disciplinary Actions found",
      `detail ${file} disciplinaryActions`,
    )) {
      accounting.actions.read += 1;
      const action = rowFits(
        actionRowShape,
        rawAction,
        `detail ${file} disciplinaryActions row`,
      );
      const contactId = nullIfBlank(asString(action.contactId));
      const caseNumber = nullIfBlank(asString(action.caseNumber));
      const complaintId = nullIfBlank(asString(action.complaintId));
      if (contactId === null || caseNumber === null || complaintId === null) {
        throw new Error(
          `com/site/my/mnitservices/post-license-search discipline: missing contactId, caseNumber, or complaintId (${contactId}, ${caseNumber}, ${complaintId})`,
        );
      }
      if (personnel[contactId] === undefined) {
        throw new Error(
          `com/site/my/mnitservices/post-license-search discipline ${caseNumber}: unknown person contactId ${contactId}`,
        );
      }
      const documentName = nullIfBlank(asString(action.documentName));
      const documentUrl = nullIfBlank(asString(action.documentURL));
      const effectiveDate = toDate(
        asString(action.effectiveDate),
        `discipline ${caseNumber} effectiveDate`,
      );
      const expirationDate = toDate(
        asString(action.expirationDate),
        `discipline ${caseNumber} expirationDate`,
      );
      const defects: Finding[] = [];
      // Case labels can repeat for distinct actions; official complaint identity
      // distinguishes them while the supplied label remains reader-facing data.
      const disciplineKey = `${contactId}|${complaintId}`;

      const documents =
        documentUrl === null ? [] : (documentsByUrl.get(documentUrl) ?? []);
      if (documentUrl !== null) {
        const matches = (entry: {
          actions: { contactId: string; caseNumber: string }[];
        }) =>
          entry.actions.some(
            (a) => a.contactId === contactId && a.caseNumber === caseNumber,
          );
        if (documents.length > 0 && !documents.some(matches))
          throw new Error(
            `com/site/my/mnitservices/post-license-search document actions do not match ${caseNumber}: ${documentUrl}`,
          );
        if (documents.length === 0) {
          const stem = documentStem({
            url: documentUrl,
            documentName,
            actions: [{ contactId, caseNumber }],
          });
          const unfinished = paths.some((p) =>
            path.basename(p).endsWith(`${stem.slice(-12)}.pdf`),
          );
          const skipped = unavailable.filter(
            (entry) => entry.url === documentUrl && matches(entry),
          );
          if (unfinished || skipped.length === 0)
            throw new Error(
              `com/site/my/mnitservices/post-license-search document incomplete for ${caseNumber}: ${documentUrl}`,
            );
          for (const entry of skipped) usedUnavailable.add(entry);
          defects.push({
            code: "license-action-document-unavailable",
            type: "warning",
            field: "document_url",
            value: documentUrl,
            message: `The document for the license action in case ${caseNumber} could not be downloaded from the state's site (${skipped[0].reason}), so its details are not shown.`,
            evidence: [{ url: documentUrl, reason: skipped[0].reason }],
            source_namespace: SOURCE,
            source_record_id: complaintId,
          });
        }
      }
      for (const document of documents) usedDocuments.add(document);
      const previous = disciplinaryActions.get(disciplineKey);
      if (
        previous !== undefined &&
        !isDeepStrictEqual(
          [caseNumber, documentName, effectiveDate, expirationDate],
          [
            previous.caseNumber,
            previous.documentName,
            previous.effectiveDate,
            previous.expirationDate,
          ],
        )
      ) {
        throw new Error(
          `com/site/my/mnitservices/post-license-search: conflicting discipline complaint ${disciplineKey}`,
        );
      }
      for (const document of documents) {
        const evidence = {
          sha256: document.sha256,
          analysis: document.analysis,
        };
        const previousEvidence = evidenceByComplaint.get(disciplineKey);
        if (
          previousEvidence !== undefined &&
          !isDeepStrictEqual(previousEvidence, evidence)
        ) {
          throw new Error(
            `com/site/my/mnitservices/post-license-search: conflicting document evidence for discipline complaint ${disciplineKey}`,
          );
        }
        evidenceByComplaint.set(disciplineKey, evidence);
      }
      disciplinaryActions.set(disciplineKey, {
        key: disciplineKey,
        contactId,
        caseNumber,
        complaintId,
        documentName,
        documentUrl,
        effectiveDate,
        expirationDate,
        defects,
        documents,
        analysis: documents.at(-1)?.analysis,
      });
      accounting.actions.emitted += 1;
    }
  }

  // A document belongs to the license action whose case number it prints. When
  // actions with different case numbers cite one URL, the others lose the link
  // and carry a finding: the state linked them to a document about another
  // license action. When the document could not be downloaded, no text says
  // which action it belongs to: every citing action loses the link and keeps
  // its unavailable-document finding, which gives the reason.
  const collapse = (value: string) => value.replace(/\s+/g, " ").toLowerCase();
  // A case number counts only as a whole token: "PB 21-01" is not printed by
  // a document that prints "PB 21-011".
  const prints = (text: string, caseNumber: string) =>
    new RegExp(
      `(?<![\\p{L}\\p{N}-])${collapse(caseNumber).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}-])`,
      "u",
    ).test(text);
  const actionsByUrl = new Map<string, DisciplinaryAction[]>();
  for (const disciplinary of disciplinaryActions.values()) {
    if (disciplinary.documentUrl === null) continue;
    const list = actionsByUrl.get(disciplinary.documentUrl) ?? [];
    list.push(disciplinary);
    actionsByUrl.set(disciplinary.documentUrl, list);
  }
  for (const [url, cited] of actionsByUrl) {
    if (
      new Set(cited.map((disciplinary) => disciplinary.caseNumber)).size === 1
    )
      continue;
    if (cited[0].documents.length === 0) {
      for (const disciplinary of cited) disciplinary.documentUrl = null;
      continue;
    }
    const text = collapse(cited[0].documents.map((d) => d.text).join(" "));
    const owners = cited.filter((disciplinary) =>
      prints(text, disciplinary.caseNumber),
    );
    if (
      new Set(owners.map((disciplinary) => disciplinary.caseNumber)).size !== 1
    ) {
      throw new Error(
        `${SOURCE}: ${url} is cited by cases ${cited.map((o) => o.caseNumber).join(", ")} and prints ${owners.length === 0 ? "none of them" : "more than one"}.`,
      );
    }
    const owner = owners[0];
    for (const disciplinary of cited) {
      if (disciplinary.caseNumber === owner.caseNumber) continue;
      disciplinary.defects.push({
        code: "document-belongs-to-another-license-action",
        type: "warning",
        field: "document_url",
        value: url,
        message: `The state links the license action in case ${disciplinary.caseNumber} to the document for case ${owner.caseNumber}, so no document is shown for this license action.`,
        evidence: [{ url }],
        source_namespace: SOURCE,
        source_record_id: disciplinary.complaintId,
      });
      disciplinary.documentUrl = null;
      disciplinary.documents = [];
      // The analysis described the other action's document: clear it.
      disciplinary.analysis = {
        allegation: null,
        violation: null,
        finding: null,
        chief_action: null,
        sanction: null,
      };
    }
  }

  const linkByUrl = new Map<string, Record<string, unknown>>();
  for (const disciplinary of disciplinaryActions.values()) {
    const licenseKeys = Object.keys(licenses).filter((key) =>
      key.startsWith(`${disciplinary.contactId}|`),
    );
    if (licenseKeys.length === 0) {
      throw new Error(
        `${SOURCE} license action ${disciplinary.caseNumber}: contact ${disciplinary.contactId} holds no Minnesota license.`,
      );
    }
    for (const licenseKey of licenseKeys) {
      licenseActions[`${licenseKey}|${disciplinary.complaintId}`] = {
        metadata: { defects: disciplinary.defects },
        spec: {
          license_id: licenseKey,
          action: disciplinary.documentName ?? "POST Disciplinary Action",
          action_date: disciplinary.effectiveDate,
          status: null,
          labels: [ADVERSE_ACTION],
          case_number: disciplinary.caseNumber,
          document_url: disciplinary.documentUrl,
          end_date: disciplinary.expirationDate,
          ...disciplinary.analysis,
        },
      };
    }
    // The document as a coverage link, titled by its own license action.
    if (disciplinary.documentUrl !== null) {
      const spec = {
        url: disciplinary.documentUrl,
        normalized_url: normalizeUrl(disciplinary.documentUrl),
        title: [disciplinary.documentName, disciplinary.caseNumber]
          .filter(Boolean)
          .join(" "),
        source_name: "Minnesota POST",
        // published_at is nullable-non-empty: emit null, never "".
        published_at: disciplinary.effectiveDate || null,
      };
      const existing = linkByUrl.get(disciplinary.documentUrl);
      if (existing === undefined) {
        linkByUrl.set(disciplinary.documentUrl, spec);
        coverageLinks[disciplinary.key] = { spec };
      } else if (!isDeepStrictEqual(existing, spec))
        throw new Error(
          `${SOURCE}: license actions for case ${disciplinary.caseNumber} give ${disciplinary.documentUrl} different titles or dates.`,
        );
    }
  }
  for (const [document, file] of documentFiles) {
    accounting.documents.read += 1;
    if (!usedDocuments.has(document)) {
      throw new Error(
        `${SOURCE} ${file}: no disciplinary action in the officer details cites this document.`,
      );
    }
    accounting.documents.emitted += 1;
  }
  for (const entry of unavailable) {
    if (!usedUnavailable.has(entry)) {
      throw new Error(
        `${SOURCE} skipped.yaml: no disciplinary action in the officer details cites the skipped document ${entry.url}.`,
      );
    }
    accounting.skippedDocuments.emitted += 1;
  }

  const education: EmittedRecords = {};
  const educationByCourse = new Map<string, unknown>();
  for (const { file, detail } of details) {
    for (const rawCourse of rowsOf(
      detail.education,
      "No Courses found",
      `detail ${file} education`,
    )) {
      accounting.education.read += 1;
      const course = rowFits(
        courseRowShape,
        rawCourse,
        `detail ${file} education row`,
      );
      const courseId = nullIfBlank(asString(course.courseId));
      const contactId = nullIfBlank(asString(course.contactId));
      if (courseId === null || contactId === null) {
        throw new Error(
          `com/site/my/mnitservices/post-license-search education: missing courseId or contactId (${courseId}, ${contactId})`,
        );
      }
      if (personnel[contactId] === undefined) {
        throw new Error(
          `com/site/my/mnitservices/post-license-search education ${courseId}: unknown person contactId ${contactId}`,
        );
      }
      const spec = {
        personnel_id: contactId,
        name: nullIfBlank(asString(course.name)),
        completion_date: toDate(
          asString(course.endDate),
          `education ${courseId} endDate`,
        ),
        credits: course.credits ?? null,
        sponsor_name: nullIfBlank(asString(course.sponsorname)),
        sponsor_instructor: nullIfBlank(asString(course.sponsorInstructor)),
      };
      const previous = educationByCourse.get(courseId);
      if (previous !== undefined && !isDeepStrictEqual(previous, spec)) {
        throw new Error(
          `com/site/my/mnitservices/post-license-search: conflicting education course ${courseId}`,
        );
      }
      educationByCourse.set(courseId, spec);
      if (spec.name === null) {
        accounting.education.reported += 1;
        if (previous === undefined) {
          const findings = personnelFindings.get(contactId) ?? [];
          findings.push({
            code: "education-course-without-name",
            type: "warning",
            field: "name",
            value: asString(course.name) ?? null,
            message:
              "A completed training course was left out because the state's record gives no course name.",
            evidence: [{ file, courseId }],
            source_namespace: SOURCE,
            source_record_id: courseId,
          });
          personnelFindings.set(contactId, findings);
        }
        continue;
      }
      education[courseId] = { spec };
      accounting.education.emitted += 1;
    }
  }

  for (const [contactId, record] of Object.entries(personnel)) {
    record.metadata = { defects: personnelFindings.get(contactId) ?? [] };
  }

  for (const entry of Object.values(idMap)) {
    if (agencies[entry.id!] !== undefined) accounting.agencyIds.emitted += 1;
    else count(accounting.agencyIds, "no roster or employment history");
  }
  for (const [index, row] of csvRows.entries()) {
    const name = row[AGENCY_CSV.agency].trim();
    if (csvNamesUsed.has(name)) {
      accounting.csv.emitted += 1;
      continue;
    }
    const reason = skippedAgencyReasons.get(name);
    if (reason === undefined) {
      throw new Error(
        `${SOURCE} agencies.csv row ${index + 2}: agency ${name} has no roster, no employment history and no entry in skipped.yaml.`,
      );
    }
    if (reason === EXCLUDED_AGENCY_REASON) count(accounting.csv, "excluded");
    else accounting.csv.reported += 1;
  }
  for (const { file, keys } of employmentRows) {
    if (keys.length === 0) {
      throw new Error(
        `${SOURCE} detail ${file}: activeEmployment names no contact.`,
      );
    }
    const outcomes = keys.map((key) => rosterOutcomes.get(key));
    if (outcomes.includes("emitted")) accounting.employment.emitted += 1;
    else if (outcomes.includes("reported")) accounting.employment.reported += 1;
    else count(accounting.employment, "officer is not on that agency's roster");
  }

  return {
    artifacts: [
      { kind: "LicensingAuthorities", records: licensingAuthorities },
      { kind: "AuthorityLicenses", records: authorityLicenses },
      { kind: "Agencies", records: agencies },
      { kind: "Personnel", records: personnel },
      { kind: "PersonnelEducations", records: education },
      { kind: "Licenses", records: licenses },
      { kind: "AgencyPersonnel", records: agencyPersonnel },
      { kind: "LicenseActions", records: licenseActions },
      { kind: "CoverageLinks", records: coverageLinks },
    ],
    accounting: Object.values(accounting),
  };
};

function newAccounting(input: string): InputAccounting {
  return { input, read: 0, emitted: 0, reported: 0, notSelected: {} };
}

function count(accounting: InputAccounting, reason: string): void {
  accounting.notSelected[reason] = (accounting.notSelected[reason] ?? 0) + 1;
}

function rowsOf(value: unknown, none: string, label: string): unknown[] {
  // Null is no data (owner, 2026-12-22), as a missing list is.
  if (value === undefined || value === null || value === none) return [];
  if (!Array.isArray(value)) {
    throw new Error(`${SOURCE} ${label}: expected a list or "${none}".`);
  }
  return value;
}

// Fields are typed by the zod shapes above; null reads as no data.
function asString(value: string | null | undefined): string | undefined {
  return value ?? undefined;
}

function nullIfBlank(value: string | null | undefined): string | null {
  const text = (value ?? "").trim();
  return text === "" ? null : text;
}

/** Trims a scraped date to `YYYY-MM-DD`; null when blank. */
function toDate(value: string | undefined, label: string): string | null {
  const text = nullIfBlank(value);
  if (text === null) return null;
  const match = text.match(/^\d{4}-\d{2}-\d{2}/);
  if (!match) {
    throw new Error(`${SOURCE} ${label}: ${text} is not a date.`);
  }
  return match[0];
}

/** Normalize a document URL for dedup: lowercase scheme+host, drop fragment and trailing slash. */
function normalizeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    parsed.protocol = parsed.protocol.toLowerCase();
    parsed.hostname = parsed.hostname.toLowerCase();
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return url.trim();
  }
}

/** `Agency Name` → `agency-name` (matches the roster filename slugs). */
function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Splits `"Last, First Middle"` into parts; the comma anchors the last name.
 * Falls back to first/last tokens when there is no comma.
 */
function parseOfficerName(name: string | undefined): {
  first: string | null;
  middle: string | null;
  last: string | null;
} {
  const text = (name ?? "").trim();
  if (text === "") {
    return { first: null, middle: null, last: null };
  }
  if (text.includes(",")) {
    const [last, rest = ""] = text.split(",", 2).map((part) => part.trim());
    const parts = rest.split(/\s+/).filter(Boolean);
    return {
      first: parts[0] ?? null,
      middle: parts.slice(1).join(" ") || null,
      last: nullIfBlank(last),
    };
  }
  const parts = text.split(/\s+/).filter(Boolean);
  return {
    first: parts[0] ?? null,
    middle: parts.length > 2 ? parts.slice(1, -1).join(" ") : null,
    last: parts.length > 1 ? (parts.at(-1) ?? null) : null,
  };
}

function parseCsv(text: string): Array<Record<string, string>> {
  return parseCsvSync(text, {
    bom: true,
    columns: (header: string[]) => header.map((column) => column.trim()),
    skip_empty_lines: true,
    relax_column_count: true,
    trim: true,
  });
}
