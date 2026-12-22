import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { zodProblems } from "../../../../src/shared/zod-problems.js";

// The bucket layout (ADR 0030): submissions/<date>/<formName>/<id>.json, plus
// submissions/verify/<verificationId>.json (email verification) and
// submissions/status/. A submission is VERIFIED when its verify record has a
// verifiedAt. v1 handles the reportNew form only.
export const REPORT_FORM = "reportNew";
const SOURCE = "org/policeconduct/submissions";

// One officer named in a report. The submission's `traits` (the retired rubric
// model) is deprecated and ignored — never read, never persisted.
export type OfficerRef = {
  name: string;
  badge: string;
  department: string;
};

// A parsed report submission — the source's field contract. Submitter PII
// (reporterName/Email/Phone, sourceIp, userAgent) is intentionally absent: it is
// never read into the record (ADR 0029 §3). `file` is relative to the
// submissions folder.
export type ReportSubmission = {
  file: string;
  submissionId: string;
  receivedAt: string;
  title: string;
  description: string;
  location: string;
  officers: OfficerRef[];
  outcome: string;
  charges: string;
  incidentDate: string;
  relationship: string;
};

// traits (deprecated rubric model) is left in passthrough and never surfaced.
const OfficerSchema = z
  .object({
    name: z.string().default(""),
    badge: z.string().default(""),
    department: z.string().default(""),
  })
  .passthrough();

// Content-lenient (user fields may be blank; coherence is gated later in run) but
// object-shaped: a data payload that is not an object is a malformed report.
const ReportDataSchema = z
  .object({
    title: z.string().default(""),
    description: z.string().default(""),
    location: z.string().default(""),
    officers: z.array(OfficerSchema).default([]),
    outcome: z.string().default(""),
    charges: z.string().default(""),
    incidentDate: z.string().default(""),
    relationship: z.string().default(""),
  })
  .passthrough();

const EnvelopeSchema = z
  .object({
    submissionId: z.string(),
    receivedAt: z.string(),
    payload: z.object({
      formName: z.string(),
      data: z.unknown(),
    }),
  })
  .passthrough();

const VerifySchema = z.strictObject({
  verificationId: z.string().min(1),
  submissionId: z.string().min(1),
  formName: z.string().min(1),
  verifiedAt: z.string().min(1).nullable(),
  usedAt: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  expiresAt: z.string().optional(),
  sentAt: z.string().optional(),
  email: z.string().optional(),
  secretHash: z.string().optional(),
  providerMessageId: z.string().optional(),
  resendCount: z.number().optional(),
});

const StatusSchema = z
  .strictObject({
    submissionId: z.string().min(1).optional(),
    verificationId: z.string().min(1).optional(),
    status: z.string().min(1),
    statusChangedAt: z.string().optional(),
    decision: z
      .strictObject({ at: z.string(), by: z.string(), reason: z.string() })
      .optional(),
  })
  .refine(
    (record) =>
      (record.submissionId === undefined) !==
      (record.verificationId === undefined),
    { message: "must hold exactly one of submissionId and verificationId" },
  );

export type VerifyRecord = {
  file: string;
  verificationId: string;
  submissionId: string;
  formName: string;
  verified: boolean;
};

export type StatusRecord = { file: string; status: string } & (
  { submissionId: string } | { verificationId: string }
);

export type Submissions = {
  reports: ReportSubmission[];
  verifyRecords: VerifyRecord[];
  statusRecords: StatusRecord[];
  otherFormSubmissionIds: ReadonlySet<string>;
};

// The engine's JSON error quotes the file content, which is submitter text.
async function readJson(filePath: string): Promise<unknown> {
  const contents = await readFile(filePath, "utf8");
  try {
    return JSON.parse(contents);
  } catch {
    throw new Error(`${SOURCE}: ${filePath} is not valid JSON.`);
  }
}

function parse<Schema extends z.ZodType>(
  schema: Schema,
  value: unknown,
  filePath: string,
  what: string,
): z.output<Schema> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new Error(
      `${SOURCE}: ${filePath} is not a valid ${what}: ${zodProblems(result.error)}`,
    );
  }
  return result.data;
}

async function jsonFileNames(
  directory: string,
  missing: "none" | "fail",
): Promise<string[]> {
  let names: string[];
  try {
    names = await readdir(directory);
  } catch (error) {
    if (
      missing === "none" &&
      (error as NodeJS.ErrnoException).code === "ENOENT"
    ) {
      return [];
    }
    throw error;
  }
  return names.filter((name) => name.endsWith(".json")).sort();
}

// Submissions are form-encoded: officers arrive as flat keys
// (`officers[0][name]`, `officers[0][badge]`, ...), not a nested array. Rebuild the
// nested `officers` the schema expects, indexed by N, so no named officer is lost.
// A submission with both an officers list and flat keys is a changed shape:
// it stops, naming the submission (the design's reading of the 2026-12-22
// zod rule). A key that starts with `officers[` but is not `officers[N][field]`,
// with N a number with no leading zero and field one the officer schema reads,
// stops too, so no officer entry is dropped (owner, 2026-12-22: stop on
// invalid input). The error names the submission and, when it can be read,
// the officer's index, never the key: only the incident-date error holds
// submitter text (ruling (c)). With no leading zero, two keys cannot set one
// field of one officer. `officers[N][traits]` keys, in any shape the form
// sends, are the retired rubric model: accepted and ignored (ADR 0030
// decision 5).
const FLAT_OFFICER_KEY =
  /^officers\[(0|[1-9]\d*)\]\[(name|badge|department)\]$/;
const TRAITS_KEY = /^officers\[(0|[1-9]\d*)\]\[traits\](?:\[[^\]]*\])*$/;
const OFFICER_INDEX = /^officers\[(0|[1-9]\d*)\]/;

function deflattenOfficers(data: unknown, submissionId: string): unknown {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return data;
  }
  const record = data as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (
      !key.startsWith("officers[") ||
      FLAT_OFFICER_KEY.test(key) ||
      TRAITS_KEY.test(key)
    )
      continue;
    const index = OFFICER_INDEX.exec(key)?.[1];
    throw new Error(
      `${SOURCE}: submission ${submissionId} has ${
        index === undefined ? "an officers key" : `an officers[${index}] key`
      } that is not officers[N][name], officers[N][badge] or officers[N][department], so its officers cannot be read.`,
    );
  }
  const flat = Object.keys(record).some((key) => FLAT_OFFICER_KEY.test(key));
  if ("officers" in record && flat)
    throw new Error(
      `${SOURCE}: submission ${submissionId} has both an officers list and officers[N] keys, so its officers cannot be read.`,
    );
  if (Array.isArray(record.officers)) return record;
  const byIndex = new Map<number, Record<string, unknown>>();
  for (const [key, value] of Object.entries(record)) {
    const match = key.match(FLAT_OFFICER_KEY);
    if (match === null) {
      continue;
    }
    const index = Number(match[1]);
    const officer = byIndex.get(index) ?? {};
    officer[match[2]!] = value;
    byIndex.set(index, officer);
  }
  if (byIndex.size === 0) {
    return record;
  }
  // Indexes are kept as sent, so every message names the entry the
  // submitter sent: a gap stops, naming the submission.
  for (let index = 0; index < byIndex.size; index += 1)
    if (!byIndex.has(index))
      throw new Error(
        `${SOURCE}: submission ${submissionId} has officers[N] keys with a gap: officers[${index}] is missing.`,
      );
  const officers = [...byIndex.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, officer]) => officer);
  return { ...record, officers };
}

async function readReportSubmission(
  submissionsDir: string,
  file: string,
): Promise<ReportSubmission> {
  const filePath = path.join(submissionsDir, file);
  const what = `${REPORT_FORM} submission`;
  const envelope = parse(
    EnvelopeSchema,
    await readJson(filePath),
    filePath,
    what,
  );
  if (envelope.payload.formName !== REPORT_FORM) {
    throw new Error(
      `${SOURCE}: ${filePath} is in a ${REPORT_FORM} folder but its payload.formName is not ${REPORT_FORM}.`,
    );
  }
  const data = parse(
    ReportDataSchema,
    deflattenOfficers(envelope.payload.data, envelope.submissionId),
    filePath,
    what,
  );
  return {
    file,
    submissionId: envelope.submissionId,
    receivedAt: envelope.receivedAt,
    title: data.title,
    description: data.description,
    location: data.location,
    officers: data.officers.map((officer) => ({
      name: officer.name,
      badge: officer.badge,
      department: officer.department,
    })),
    outcome: data.outcome,
    charges: data.charges,
    incidentDate: data.incidentDate,
    relationship: data.relationship,
  };
}

/**
 * Everything the transform reads from the bucket's `submissions/` folder: every
 * reportNew submission ordered by receipt, every `verify/` and `status/`
 * record, and the submission IDs of the other forms (from their file names;
 * those files are not opened). Only a missing `verify` or `status` folder
 * means no records; any other read error, and any malformed file, fails.
 */
export async function readSubmissions(
  submissionsDir: string,
): Promise<Submissions> {
  const verifyRecords: VerifyRecord[] = [];
  for (const name of await jsonFileNames(
    path.join(submissionsDir, "verify"),
    "none",
  )) {
    const file = `verify/${name}`;
    const filePath = path.join(submissionsDir, file);
    const record = parse(
      VerifySchema,
      await readJson(filePath),
      filePath,
      "verify record",
    );
    verifyRecords.push({
      file,
      verificationId: record.verificationId,
      submissionId: record.submissionId,
      formName: record.formName,
      verified: record.verifiedAt !== null,
    });
  }

  const statusRecords: StatusRecord[] = [];
  for (const name of await jsonFileNames(
    path.join(submissionsDir, "status"),
    "none",
  )) {
    const file = `status/${name}`;
    const filePath = path.join(submissionsDir, file);
    const record = parse(
      StatusSchema,
      await readJson(filePath),
      filePath,
      "status record",
    );
    if (record.submissionId !== undefined) {
      statusRecords.push({
        file,
        status: record.status,
        submissionId: record.submissionId,
      });
    } else if (record.verificationId !== undefined) {
      statusRecords.push({
        file,
        status: record.status,
        verificationId: record.verificationId,
      });
    }
  }

  const reports = new Map<string, ReportSubmission>();
  const otherFormSubmissionIds = new Set<string>();
  const dateDirs = (await readdir(submissionsDir, { withFileTypes: true }))
    .filter(
      (entry) =>
        entry.isDirectory() &&
        entry.name !== "verify" &&
        entry.name !== "status",
    )
    .map((entry) => entry.name)
    .sort();
  for (const date of dateDirs) {
    const dateDir = path.join(submissionsDir, date);
    for (const entry of await readdir(dateDir, { withFileTypes: true })) {
      if (entry.name === REPORT_FORM) {
        for (const name of await jsonFileNames(
          path.join(dateDir, REPORT_FORM),
          "fail",
        )) {
          const report = await readReportSubmission(
            submissionsDir,
            `${date}/${REPORT_FORM}/${name}`,
          );
          const earlier = reports.get(report.submissionId);
          if (earlier !== undefined) {
            throw new Error(
              `${SOURCE}: ${earlier.file} and ${report.file} hold one submissionId.`,
            );
          }
          reports.set(report.submissionId, report);
        }
      } else if (entry.isDirectory()) {
        for (const name of await jsonFileNames(
          path.join(dateDir, entry.name),
          "fail",
        )) {
          otherFormSubmissionIds.add(name.slice(0, -".json".length));
        }
      }
    }
  }

  return {
    reports: [...reports.values()].sort((left, right) =>
      left.receivedAt.localeCompare(right.receivedAt),
    ),
    verifyRecords,
    statusRecords,
    otherFormSubmissionIds,
  };
}
