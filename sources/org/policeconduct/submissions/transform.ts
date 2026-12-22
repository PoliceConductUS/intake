import { open, rename, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type {
  EmittedRecords,
  PersonnelQuery,
  PersonnelResult,
  ResolvedAgencyLocation,
  TransformDataContext,
  SourceManifest,
  SourceTransform,
} from "../../../../src/cli/transform/source-transform.js";
import type { InputAccounting } from "../../../../src/cli/transform/accounting.js";
import {
  isRealDay,
  readRecordDate,
  TIME_ZONE,
} from "../../../../src/shared/names/agency-personnel-on-date.js";
import {
  checkAnswerCount,
  linkedPersonnel,
  resultsOf,
  whyNoLink,
} from "../../../lib/officer-results.js";
import type { Finding } from "../../../../src/shared/data-annotations.js";
import {
  REPORT_FORM,
  readSubmissions,
  type ReportSubmission,
  type StatusRecord,
  type Submissions,
  type VerifyRecord,
} from "./submissions.js";

const SOURCE = "org/policeconduct/submissions";

// Standalone (ADR 0030/0031): reads the S3-synced bucket (acquire) plus the fully
// imported roster to resolve officers, so it runs on its own after the group
// reconstruction, not inside it.

// A submission publishes only with a status verdict a human set to one of these;
// a rejected one is permanently excluded; anything else is held for review.
// Findings, errors and the review report's reason never hold submitter text,
// except the errors for an incident date that is not a real day (owner,
// 2026-12-21) or has a time but no time zone (owner, 2026-12-22), which keep
// the date as typed, and for a department that is not found, which keeps the
// department as typed (owner, 2026-12-22). The log can have an officer's name
// from a report, which is public.
const APPROVED = new Set(["approved", "published"]);
const REJECTED = new Set(["rejected"]);

async function writeReviewReport(
  state: string,
  heldOrRejected: { submissionId: string; title: string; reason: string }[],
): Promise<void> {
  const reportPath = path.join(state, "review-report.json");
  const temporaryPath = path.join(state, `.review-report-${randomUUID()}.tmp`);
  const handle = await open(temporaryPath, "wx", 0o600);
  try {
    await handle.writeFile(JSON.stringify({ heldOrRejected }, null, 2), "utf8");
  } catch (error) {
    await handle.close();
    await rm(temporaryPath, { force: true });
    throw error;
  }
  await handle.close();
  try {
    await rename(temporaryPath, reportPath);
  } catch (error) {
    await rm(temporaryPath, { force: true });
    throw error;
  }
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// Best-effort geocode hints from a free-text location (e.g.
// "5910 N MacArthur Blvd, Irving, TX 75039" → city Irving, state TX, zip 75039).
function locationHints(location: string): {
  address: string;
  city?: string;
  state?: string;
  zip_code?: string;
} {
  const parts = location
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const zip = location.match(/\b(\d{5})(?:-\d{4})?\b/)?.[1];
  const state = location.match(
    /\b([A-Z]{2})\b(?:\s+\d{5}(?:-\d{4})?)?\s*$/,
  )?.[1];
  const city = parts.length >= 2 ? parts[parts.length - 2] : undefined;
  return { address: location, city, state, zip_code: zip };
}

function input(name: string): InputAccounting {
  return { input: name, read: 0, emitted: 0, reported: 0, notSelected: {} };
}

function notSelected(inputs: InputAccounting[], reason: string): void {
  for (const accounting of inputs) {
    accounting.notSelected[reason] = (accounting.notSelected[reason] ?? 0) + 1;
  }
}

// The verify record and the human-set status record (ADR 0030) of each
// reportNew submission. A status record names its submission directly or by
// verificationId through the verify record. The records of other forms are
// counted here; a record that fits no submission fails.
function matchRecords(
  {
    reports,
    verifyRecords,
    statusRecords,
    otherFormSubmissionIds,
  }: Submissions,
  verifyAccounting: InputAccounting,
  statusAccounting: InputAccounting,
): {
  verifyBySubmission: Map<string, VerifyRecord>;
  statusBySubmission: Map<string, StatusRecord>;
} {
  const reportIds = new Set(reports.map((report) => report.submissionId));
  const verifyBySubmission = new Map<string, VerifyRecord>();
  const verifyByVerification = new Map<string, VerifyRecord>();
  for (const record of verifyRecords) {
    verifyAccounting.read += 1;
    const sameVerification = verifyByVerification.get(record.verificationId);
    if (sameVerification !== undefined) {
      throw new Error(
        `${SOURCE}: verify records ${sameVerification.file} and ${record.file} hold one verificationId.`,
      );
    }
    verifyByVerification.set(record.verificationId, record);
    const earlier = verifyBySubmission.get(record.submissionId);
    if (earlier !== undefined) {
      throw new Error(
        `${SOURCE}: verify records ${earlier.file} and ${record.file} are for one submission.`,
      );
    }
    verifyBySubmission.set(record.submissionId, record);
    if (reportIds.has(record.submissionId)) {
      if (record.formName !== REPORT_FORM) {
        throw new Error(
          `${SOURCE}: verify record ${record.file} is not for the ${REPORT_FORM} form, but its submission is in a ${REPORT_FORM} folder.`,
        );
      }
    } else if (record.formName === REPORT_FORM) {
      throw new Error(
        `${SOURCE}: verify record ${record.file} is for a ${REPORT_FORM} submission that is in no ${REPORT_FORM} folder.`,
      );
    } else {
      notSelected([verifyAccounting], "other form");
    }
  }

  const statusBySubmission = new Map<string, StatusRecord>();
  for (const record of statusRecords) {
    statusAccounting.read += 1;
    let submissionId: string;
    if ("submissionId" in record) {
      submissionId = record.submissionId;
    } else {
      const verify = verifyByVerification.get(record.verificationId);
      if (verify === undefined) {
        throw new Error(
          `${SOURCE}: status record ${record.file} names a verification that has no verify record.`,
        );
      }
      submissionId = verify.submissionId;
    }
    const earlier = statusBySubmission.get(submissionId);
    if (earlier !== undefined) {
      throw new Error(
        `${SOURCE}: status records ${earlier.file} and ${record.file} are for one submission.`,
      );
    }
    statusBySubmission.set(submissionId, record);
    if (reportIds.has(submissionId)) {
      continue;
    }
    if (!otherFormSubmissionIds.has(submissionId)) {
      throw new Error(
        `${SOURCE}: status record ${record.file} matches no submission.`,
      );
    }
    notSelected([statusAccounting], "other form");
  }
  return { verifyBySubmission, statusBySubmission };
}

// The importer geocodes state + place + zipCode alongside the address; a location
// too vague to yield them ("Tarrant county jail") cannot be geocoded on its own.
function isGeocodable(hints: ReturnType<typeof locationHints>): boolean {
  return (
    hints.city !== undefined &&
    hints.city.trim() !== "" &&
    hints.state !== undefined &&
    hints.state.trim() !== "" &&
    hints.zip_code !== undefined &&
    hints.zip_code.trim() !== ""
  );
}

// An officer entry's query, or why it has none.
type OfficerEntry =
  | { query: number; agencyLocation: ResolvedAgencyLocation | undefined }
  | { notAsked: "name or agency blank" };

type OfficerResolution = {
  ids: string[];
  agencyLocation: ResolvedAgencyLocation | undefined;
  defects: Finding[];
  whyNoLink: string;
  /** Each linked agency_personnel row, with the position of its entry. */
  linkedBy: Map<string, number>;
};

function finding(
  report: ReportSubmission,
  entry: Pick<Finding, "code" | "field" | "message">,
  evidence: Record<string, number>,
): Finding {
  return {
    ...entry,
    type: "warning",
    value: null,
    evidence: [{ file: `submissions/${report.file}`, ...evidence }],
    source_namespace: SOURCE,
    source_record_id: report.submissionId,
  };
}

async function readEntries(
  report: ReportSubmission,
  resolveAgency: NonNullable<TransformDataContext["resolveAgency"]>,
  textKeyOf: NonNullable<TransformDataContext["textKey"]>,
  queries: PersonnelQuery[],
): Promise<OfficerEntry[]> {
  const entries: OfficerEntry[] = [];
  // The position of the first entry with each name text at each agency.
  const named = new Map<string, number>();
  for (const [index, officer] of report.officers.entries()) {
    if (officer.name.trim() === "" || officer.department.trim() === "") {
      entries.push({ notAsked: "name or agency blank" });
      continue;
    }
    const agency = await resolveAgency({ agencyName: officer.department });
    // A department that is not found is a missing dependency: the
    // transform stops (owner, 2026-12-22).
    if (agency === null)
      throw new Error(
        `${SOURCE}: submission ${report.submissionId} gives a department that is not found: ${JSON.stringify(officer.department)}.`,
      );
    // Two entries at one agency whose names the matcher reads as one text
    // are not merged or chosen between: officer matching on a submission
    // stops on ambiguous data for a person to resolve. The message names
    // the entries by position, never the name text (owner, 2026-12-22).
    const key = JSON.stringify([agency.agencyId, textKeyOf(officer.name)]);
    const first = named.get(key);
    if (first !== undefined)
      throw new Error(
        `${SOURCE}: submission ${report.submissionId} lists the same officer twice at agency ${agency.agencyId}: officers[${first}] and officers[${index}].`,
      );
    named.set(key, index);
    entries.push({ query: queries.length, agencyLocation: agency.location });
    queries.push({
      // Each entry's own saved match: the submission and the entry's agency,
      // the design's choice from the owner's answer that a submission can be
      // edited after import and each entry is matched against its own
      // department (2026-12-22).
      record: `${report.submissionId}|${agency.agencyId}`,
      agencyIds: [agency.agencyId],
      text: officer.name,
      recordDate:
        report.incidentDate.trim() === ""
          ? null
          : { value: report.incidentDate.trim(), kind: "event" },
    });
  }
  return entries;
}

// The code and the reason of the finding for a person who is not linked.
// name-unknown and ai-not-reached never reach here: both stop the transform in
// resolveOfficers (owner, 2026-12-22).
function whyNotLinked(
  reason: Extract<PersonnelResult, { reason: unknown }>["reason"],
  report: ReportSubmission,
): [code: string, reason: string] | undefined {
  switch (reason) {
    case "no-officer":
      return [
        "officer-not-on-agency-roster",
        // The same read the officer match used: with no readable date it
        // looked at the whole roster.
        readRecordDate(report.incidentDate.trim()).date === null
          ? "for a name in the entry, no officer was found on the roster of the agency given"
          : "for a name in the entry, no officer was found who had started at the agency given by the date of the incident",
      ];
    case "not-a-person":
      return [
        "officer-name-not-a-person",
        "the entry, or a part of it, does not name a particular person",
      ];
    case "name-unknown":
    case "ai-not-reached":
      // Both stop the transform in resolveOfficers first.
      throw new Error(
        `${SOURCE}: submission ${report.submissionId}: a ${reason} result reached the findings (invariant broken).`,
      );
  }
}

// The distinct officer@agency ids the named officers resolve to, the location
// of the first resolved officer's agency that has one — the geocode fallback
// for a too-vague incident location (ADR 0030) — and one finding for each
// officer entry and reason why a person in it is not linked.
function resolveOfficers(
  report: ReportSubmission,
  entries: readonly OfficerEntry[],
  matched: readonly PersonnelResult[][],
): OfficerResolution {
  const resolved = new Set<string>();
  const defects: Finding[] = [];
  const all: PersonnelResult[] = [];
  const notAsked: string[] = [];
  let agencyLocation: ResolvedAgencyLocation | undefined;
  // The position of the first entry that links each agency_personnel row.
  const linkedBy = new Map<string, number>();
  for (const [index, entry] of entries.entries()) {
    const reasons = new Map<string, string>();
    let ids: string[] = [];
    if ("notAsked" in entry) {
      notAsked.push(entry.notAsked);
      reasons.set(
        "officer-name-or-agency-blank",
        "the entry gives no name or no agency",
      );
    } else {
      const results = resultsOf(matched, entry.query, SOURCE);
      // Officer matching on a submission stops on ambiguous data for a
      // person to resolve: AI unsure of an entry, or AI not reached, stops
      // the transform (owner, 2026-12-22). The message holds no text and names
      // the entry by position: for "AI unsure" the owner's ruling, for "AI not
      // reached" the design's choice.
      if (
        results.some(
          (result) => "reason" in result && result.reason === "name-unknown",
        )
      )
        throw new Error(
          `${SOURCE}: submission ${report.submissionId} officers[${index}]: AI could not tell who the entry names, so a person must resolve it.`,
        );
      if (
        results.some(
          (result) => "reason" in result && result.reason === "ai-not-reached",
        )
      )
        throw new Error(
          `${SOURCE}: submission ${report.submissionId} officers[${index}]: AI was not reached for the entry, so it cannot be matched in this run.`,
        );
      all.push(...results);
      ids = linkedPersonnel(results);
      // Two names of one entry that link one officer are ambiguous too: the
      // transform stops for a person to resolve it (owner, 2026-12-22).
      if (
        results.filter((result) => "agencyPersonnelId" in result).length !==
        ids.length
      )
        throw new Error(
          `${SOURCE}: submission ${report.submissionId} officers[${index}] links one officer from two names. A person must resolve it.`,
        );
      // Two entries that link one officer are an ambiguous situation:
      // officer matching on a submission stops for a person to resolve it
      // (owner, 2026-12-22), naming the entries by position, never the names
      // (the design's choice).
      for (const id of ids) {
        const first = linkedBy.get(id);
        if (first !== undefined && first !== index)
          throw new Error(
            `${SOURCE}: submission ${report.submissionId} links one officer from two entries: officers[${first}] and officers[${index}]. A person must resolve it.`,
          );
        linkedBy.set(id, index);
        resolved.add(id);
      }
      if (ids.length > 0) agencyLocation ??= entry.agencyLocation;
      for (const result of results) {
        if (!("reason" in result)) continue;
        const why = whyNotLinked(result.reason, report);
        if (why !== undefined) reasons.set(...why);
      }
    }
    for (const [code, reason] of reasons)
      defects.push(
        finding(
          report,
          {
            code,
            field: `officers[${index}]`,
            message: `An officer entry in this report is ${ids.length === 0 ? "not linked to an officer" : "only partly linked"}, because ${reason}.`,
          },
          { officer: index + 1 },
        ),
      );
  }
  return {
    ids: [...resolved],
    agencyLocation,
    defects,
    whyNoLink: whyNoLink(all, notAsked),
    linkedBy,
  };
}

// The incident date as stored: null when blank, and a date with no time gets
// midnight (owner, 2026-12-21).
function storedIncidentDate(value: string): string | null {
  const date = value.trim();
  if (date === "") return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date}T00:00:00Z` : date;
}

export const transform: SourceTransform = async ({
  env,
  state,
  data,
  logger,
}): Promise<SourceManifest> => {
  const bucketDir = env?.SUBMISSIONS_BUCKET_DIR;
  if (bucketDir === undefined || bucketDir.trim() === "") {
    throw new Error(
      `${SOURCE}: SUBMISSIONS_BUCKET_DIR is required (run acquire first).`,
    );
  }
  const resolveAgency = data?.resolveAgency?.bind(data);
  if (data === undefined || resolveAgency === undefined) {
    throw new Error(
      `${SOURCE}: transform data context (resolveAgency/resolvePersonnel) is required.`,
    );
  }
  const textKeyOf = data.textKey?.bind(data);
  if (textKeyOf === undefined)
    throw new Error(`${SOURCE}: the transform data context has no textKey.`);
  const personOf = data.personOfPersonnel?.bind(data);
  if (personOf === undefined)
    throw new Error(
      `${SOURCE}: the transform data context has no personOfPersonnel.`,
    );
  const submissions = await readSubmissions(
    path.join(bucketDir, "submissions"),
  );
  const reportAccounting = input(`${REPORT_FORM} submissions`);
  const verifyAccounting = input("verify records");
  const statusAccounting = input("status records");
  const { verifyBySubmission, statusBySubmission } = matchRecords(
    submissions,
    verifyAccounting,
    statusAccounting,
  );

  const reviews: EmittedRecords = {};
  const reviewPersonnel: EmittedRecords = {};
  const reasonHeld = new Map<ReportSubmission, string>();

  const queries: PersonnelQuery[] = [];
  const approved: {
    report: ReportSubmission;
    inputs: InputAccounting[];
    hold: (reason: string) => void;
    entries: OfficerEntry[];
  }[] = [];
  for (const report of submissions.reports) {
    reportAccounting.read += 1;
    const verify = verifyBySubmission.get(report.submissionId);
    const status = statusBySubmission.get(report.submissionId);
    // The verify and status records of a submission share its outcome.
    const inputs = [
      reportAccounting,
      ...(verify === undefined ? [] : [verifyAccounting]),
      ...(status === undefined ? [] : [statusAccounting]),
    ];
    const hold = (reason: string): void => {
      reasonHeld.set(report, reason);
      notSelected(inputs, `held: ${reason}`);
    };

    if (verify === undefined || !verify.verified) {
      notSelected(inputs, "not verified");
      continue;
    }
    if (status !== undefined && REJECTED.has(status.status)) {
      notSelected(inputs, "rejected");
      continue;
    }
    if (status === undefined || !APPROVED.has(status.status)) {
      hold(status === undefined ? "no verdict" : status.status);
      continue;
    }

    // Owner's ruling (c), 2026-12-21: an incident date that is given but is not a
    // real day stops the transform; no date is made up.
    const incidentDate = report.incidentDate.trim();
    if (incidentDate !== "" && !isRealDay(incidentDate))
      throw new Error(
        `${SOURCE}: submission ${report.submissionId} has an incident date that is not a real day: ${JSON.stringify(report.incidentDate)}.`,
      );
    // A time with no time zone stops the transform (owner, 2026-12-22).
    if (
      /^\d{4}-\d{2}-\d{2}[T ]\d/.test(incidentDate) &&
      !new RegExp(`(?:${TIME_ZONE})$`).test(incidentDate)
    )
      throw new Error(
        `${SOURCE}: submission ${report.submissionId} has an incident date with a time but no time zone: ${JSON.stringify(report.incidentDate)}.`,
      );

    approved.push({
      report,
      inputs,
      hold,
      entries: await readEntries(report, resolveAgency, textKeyOf, queries),
    });
  }

  const matched = await data.resolvePersonnel(queries);
  checkAnswerCount(matched, queries.length, SOURCE);
  for (const { report, inputs, hold, entries } of approved) {
    const {
      ids: officerIds,
      agencyLocation,
      defects,
      whyNoLink,
      linkedBy,
    } = resolveOfficers(report, entries, matched);
    // Two entries that link two agency_personnel rows of one person are
    // ambiguous: the transform stops for a person to resolve it, naming the
    // entries by position, never the names (the stop: owner, 2026-12-22; the
    // wording: the design's choice).
    // Looked up only when the submission has two or more links.
    const entryOfPerson = new Map<string, number>();
    for (const [id, index] of linkedBy.size < 2 ? [] : linkedBy) {
      const person = await personOf(id);
      const first = entryOfPerson.get(person);
      if (first !== undefined && first !== index)
        throw new Error(
          `${SOURCE}: submission ${report.submissionId} links one person from two entries: officers[${Math.min(first, index)}] and officers[${Math.max(first, index)}]. A person must resolve it.`,
        );
      entryOfPerson.set(person, index);
    }
    // Everything resolves to an officer: an approved report with no matched officer
    // is held, not published.
    if (officerIds.length === 0) {
      hold("approved but no officer resolved");
      logger?.info(
        `${SOURCE}: report ${report.submissionId} held: no officer linked: ${whyNoLink}.`,
      );
      continue;
    }

    // Prefer the submitter's own incident address when it geocodes; otherwise fall
    // back to the resolved officer's agency address so the report still anchors to
    // a point (ADR 0030). Only if neither can geocode is the report held.
    const submissionHints = locationHints(report.location);
    let location: ReturnType<typeof locationHints>;
    if (isGeocodable(submissionHints)) {
      location = submissionHints;
    } else if (agencyLocation !== undefined) {
      location = {
        address: agencyLocation.address,
        city: agencyLocation.city,
        state: agencyLocation.state,
        zip_code: agencyLocation.zipCode,
      };
      defects.push(
        finding(
          report,
          {
            code: "location-replaced-by-agency-address",
            field: "address",
            message:
              "The location given in this report could not be placed on a map, so the report is shown at the address of the officer's agency.",
          },
          {},
        ),
      );
    } else {
      hold("approved but location not geocodable");
      logger?.info(
        `${SOURCE}: report ${report.submissionId} held: names an officer (${officerIds.join(", ")}) but its location cannot be placed on a map.`,
      );
      continue;
    }

    // Emit the Review and its officer links together, so a held report never
    // leaves an orphaned ReviewPersonnel behind.
    reviews[report.submissionId] = {
      metadata: { defects },
      spec: {
        id: report.submissionId,
        slug: slugify(`${report.title}-${report.submissionId}`),
        title: report.title,
        description: report.description,
        incident_date: storedIncidentDate(report.incidentDate),
        desired_outcome: report.outcome === "" ? null : report.outcome,
        charges: report.charges === "" ? null : report.charges,
        submitter_relationship:
          report.relationship === "" ? null : report.relationship,
        ...location,
      },
    };
    for (const agencyPersonnelId of officerIds) {
      reviewPersonnel[`${report.submissionId}|${agencyPersonnelId}`] = {
        spec: {
          review_id: report.submissionId,
          agency_personnel_id: agencyPersonnelId,
        },
      };
    }
    for (const accounting of inputs) {
      accounting.emitted += 1;
    }
  }

  const held = submissions.reports.flatMap((report) => {
    const reason = reasonHeld.get(report);
    return reason === undefined
      ? []
      : [{ submissionId: report.submissionId, title: report.title, reason }];
  });
  await writeReviewReport(state, held);
  logger?.info(
    `${SOURCE}: ${Object.keys(reviews).length} published, ${held.length} held.`,
  );

  return {
    artifacts: [
      { kind: "Reviews", records: reviews },
      { kind: "ReviewPersonnel", records: reviewPersonnel },
    ],
    accounting: [reportAccounting, verifyAccounting, statusAccounting],
  };
};
