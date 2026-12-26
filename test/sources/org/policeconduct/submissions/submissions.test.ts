import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it, expect } from "vitest";
import { readSubmissions } from "../../../../../sources/org/policeconduct/submissions/submissions.js";

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true })));
});

async function writeJson(filePath: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(value), "utf8");
}

function reportEnvelope(
  submissionId: string,
  receivedAt: string,
  data: Record<string, unknown>,
) {
  return {
    submissionId,
    receivedAt,
    sourceIp: "203.0.113.7",
    userAgent: "Mozilla/5.0",
    payload: {
      formName: "reportNew",
      data: { "form-name": "reportNew", ...data },
    },
  };
}

async function bucket(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "subs-"));
  tempDirs.push(dir);
  const submissions = path.join(dir, "submissions");

  // s1: a verified reportNew. s2: reportNew but unverified.
  await writeJson(path.join(submissions, "verify", "v1.json"), {
    verificationId: "v1",
    submissionId: "s1",
    formName: "reportNew",
    verifiedAt: "2026-01-02T00:00:00Z",
  });
  await writeJson(path.join(submissions, "verify", "v2.json"), {
    verificationId: "v2",
    submissionId: "s2",
    formName: "reportNew",
    verifiedAt: null,
    email: "jane@example.com",
    secretHash: "c2VjcmV0",
  });
  await writeJson(path.join(submissions, "status", "s1.json"), {
    submissionId: "s1",
    status: "approved",
    decision: { at: "2026-01-03T00:00:00Z", by: "curator", reason: "Clear." },
  });
  await writeJson(path.join(submissions, "status", "v2.json"), {
    verificationId: "v2",
    status: "in_review",
    statusChangedAt: "2026-01-03T00:00:00Z",
  });

  await writeJson(
    path.join(submissions, "2026-01-01", "reportNew", "s1.json"),
    reportEnvelope("s1", "2026-01-01T10:00:00Z", {
      title: "Stop on Main St",
      description: "What happened.",
      location: "Palestine",
      outcome: "Accountability",
      charges: "none",
      incidentDate: "2025-12-30",
      relationship: "firsthand",
      officers: [
        {
          name: "J. Smith",
          badge: "4412",
          department: "Palestine Police Department",
        },
      ],
      reporterName: "Jane Doe",
      reporterEmail: "jane@example.com",
    }),
  );
  await writeJson(
    path.join(submissions, "2026-01-01", "reportNew", "s2.json"),
    reportEnvelope("s2", "2026-01-01T11:00:00Z", { title: "Unverified" }),
  );

  // A different form on the same day: only its submission ID is taken.
  await writeJson(path.join(submissions, "2026-01-01", "contact", "c1.json"), {
    submissionId: "c1",
    receivedAt: "2026-01-01T09:00:00Z",
    payload: { formName: "contact", data: {} },
  });

  return submissions;
}

describe("readSubmissions", () => {
  it("returns every reportNew submission by receipt, parsed without PII", async () => {
    const { reports } = await readSubmissions(await bucket());

    expect(reports.map((r) => r.submissionId)).toEqual(["s1", "s2"]);
    expect(reports.map((r) => r.file)).toEqual([
      "2026-01-01/reportNew/s1.json",
      "2026-01-01/reportNew/s2.json",
    ]);
    const [report] = reports;
    expect(report.title).toBe("Stop on Main St");
    expect(report.location).toBe("Palestine");
    expect(report.relationship).toBe("firsthand");
    expect(report.officers).toEqual([
      {
        name: "J. Smith",
        badge: "4412",
        department: "Palestine Police Department",
      },
    ]);
    // Submitter PII does not survive the parse.
    const asJson = JSON.stringify(report);
    expect(asJson).not.toContain("jane@example.com");
    expect(asJson).not.toContain("Jane Doe");
    expect(asJson).not.toContain("sourceIp");
  });

  it("stops, naming the file, when an officers list entry has a traits field (owner, 2026-12-22: there are no traits)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "subs-"));
    tempDirs.push(dir);
    const submissions = path.join(dir, "submissions");
    const file = path.join(submissions, "2026-01-01", "reportNew", "t1.json");
    await writeJson(
      file,
      reportEnvelope("t1", "2026-01-01T10:00:00Z", {
        title: "Traits",
        officers: [{ name: "J. Smith", traits: { professionalism: 2 } }],
      }),
    );
    await expect(readSubmissions(submissions)).rejects.toThrow(
      `org/policeconduct/submissions: ${file} is not a valid reportNew submission: `,
    );
  });

  it("de-flattens form-encoded officers (officers[N][field]) into the nested array", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "subs-"));
    tempDirs.push(dir);
    const submissions = path.join(dir, "submissions");
    await writeJson(path.join(submissions, "verify", "v1.json"), {
      verificationId: "v1",
      submissionId: "flat1",
      formName: "reportNew",
      verifiedAt: "2026-01-02T00:00:00Z",
    });
    // The real bucket format: officers arrive as flat form keys, not an array.
    await writeJson(
      path.join(submissions, "2026-01-01", "reportNew", "flat1.json"),
      reportEnvelope("flat1", "2026-01-01T10:00:00Z", {
        title: "Flat",
        "officers[0][name]": "James Markham",
        "officers[0][badge]": "1379",
        "officers[0][department]": "Irving Police Department",
        "officers[1][name]": "Andrew Hammett",
        "officers[1][badge]": "1263",
        "officers[1][department]": "Irving Police Department",
      }),
    );

    const [report] = (await readSubmissions(submissions)).reports;
    expect(report.officers).toEqual([
      {
        name: "James Markham",
        badge: "1379",
        department: "Irving Police Department",
      },
      {
        name: "Andrew Hammett",
        badge: "1263",
        department: "Irving Police Department",
      },
    ]);
  });

  it.each([
    [
      "officers is text",
      { officers: "x", "officers[0][name]": "Andrew Hammett" },
      "has both an officers list and officers[N] keys",
    ],
    [
      "officers is null",
      { officers: null, "officers[0][name]": "Andrew Hammett" },
      "has both an officers list and officers[N] keys",
    ],
    [
      "the indexes have a gap",
      {
        "officers[0][name]": "James Markham",
        "officers[2][name]": "Andrew Hammett",
      },
      "has officers[N] keys with a gap: officers[1] is missing",
    ],
    [
      "an officers key has a field the schema does not read",
      {
        "officers[0][name]": "James Markham",
        "officers[0][first_name]": "James",
      },
      "has an officers[0] key that is not officers[N][name], officers[N][badge] or officers[N][department], so its officers cannot be read.",
    ],
    [
      "an officers key has the traits field",
      { "officers[0][name]": "James Markham", "officers[0][traits]": "x" },
      "has an officers[0] key that is not officers[N][name], officers[N][badge] or officers[N][department], so its officers cannot be read.",
    ],
    [
      "an officers key has a traits field in another shape",
      {
        "officers[0][name]": "James Markham",
        "officers[0][traits][professionalism]": "2",
      },
      "has an officers[0] key that is not officers[N][name], officers[N][badge] or officers[N][department], so its officers cannot be read.",
    ],
    [
      "an officers key has no field",
      { "officers[0]": "James Markham" },
      "has an officers[0] key that is not officers[N][name], officers[N][badge] or officers[N][department], so its officers cannot be read.",
    ],
    [
      "an officers key has an index that is not a number",
      { "officers[a][name]": "James Markham" },
      "has an officers key that is not officers[N][name], officers[N][badge] or officers[N][department], so its officers cannot be read.",
    ],
    [
      "an officers key has an index with a leading zero",
      {
        "officers[0][name]": "James Markham",
        "officers[00][name]": "Andrew Hammett",
      },
      "has an officers key that is not officers[N][name], officers[N][badge] or officers[N][department], so its officers cannot be read.",
    ],
    [
      "the indexes do not start at 0",
      { "officers[1][name]": "Andrew Hammett" },
      "has officers[N] keys with a gap: officers[0] is missing",
    ],
  ])("stops, naming the submission, when %s", async (_when, data, message) => {
    const dir = await mkdtemp(path.join(tmpdir(), "subs-"));
    tempDirs.push(dir);
    const submissions = path.join(dir, "submissions");
    await writeJson(
      path.join(submissions, "2026-01-01", "reportNew", "odd1.json"),
      reportEnvelope("odd1", "2026-01-01T10:00:00Z", { title: "Odd", ...data }),
    );
    await expect(readSubmissions(submissions)).rejects.toThrow(
      `org/policeconduct/submissions: submission odd1 ${message}`,
    );
  });

  it("stops, naming the submission, when it has both an officers list and flat officers[N] keys", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "subs-"));
    tempDirs.push(dir);
    const submissions = path.join(dir, "submissions");
    await writeJson(
      path.join(submissions, "2026-01-01", "reportNew", "both1.json"),
      reportEnvelope("both1", "2026-01-01T10:00:00Z", {
        title: "Both",
        officers: [{ name: "James Markham" }],
        "officers[0][name]": "Andrew Hammett",
      }),
    );
    await expect(readSubmissions(submissions)).rejects.toThrow(
      "org/policeconduct/submissions: submission both1 has both an officers list and officers[N] keys, so its officers cannot be read.",
    );
  });

  it("reads a verify record and status file shaped as the forms Lambda writes them, after a replacement link and the confirmation", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "subs-"));
    tempDirs.push(dir);
    const submissions = path.join(dir, "submissions");
    // forms-api index.mjs: created with the submission, rewritten by
    // recordVerificationSend, resendVerification and verifySubmissionLink.
    await writeJson(path.join(submissions, "verify", "lv1.json"), {
      createdAt: "2026-01-01T10:00:00.000Z",
      email: "submitter@example.org",
      expiresAt: "2026-01-02T10:00:00.000Z",
      formName: "reportNew",
      secretHash: "",
      resendCount: 1,
      submissionId: "ls1",
      submissionKey: "submissions/2026-01-01/reportNew/ls1.json",
      usedAt: "2026-01-01T12:00:00.000Z",
      verificationId: "lv1",
      verifiedAt: "2026-01-01T12:00:00.000Z",
      providerMessageId: "msg-1",
      sentAt: "2026-01-01T11:00:00.000Z",
      lastResentAt: "2026-01-01T11:00:00.000Z",
    });
    await writeJson(path.join(submissions, "status", "ls1.json"), {
      status: "in_review",
      statusChangedAt: "2026-01-01T12:00:00.000Z",
      verificationId: "lv1",
    });
    await writeJson(
      path.join(submissions, "2026-01-01", "reportNew", "ls1.json"),
      reportEnvelope("ls1", "2026-01-01T10:00:00Z", { title: "Lambda" }),
    );
    const read = await readSubmissions(submissions);
    expect(read.verifyRecords).toEqual([
      {
        file: "verify/lv1.json",
        verificationId: "lv1",
        submissionId: "ls1",
        formName: "reportNew",
        verified: true,
      },
    ]);
    expect(read.statusRecords).toEqual([
      { file: "status/ls1.json", verificationId: "lv1", status: "in_review" },
    ]);
  });

  it("reads a verify record the forms Lambda resent but nobody confirmed as not verified", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "subs-"));
    tempDirs.push(dir);
    const submissions = path.join(dir, "submissions");
    // forms-api index.mjs: created with the submission, then rewritten by
    // resendVerification and recordVerificationSend.
    await writeJson(path.join(submissions, "verify", "rv1.json"), {
      createdAt: "2026-01-01T10:00:00.000Z",
      email: "submitter@example.org",
      expiresAt: "2026-01-03T10:00:00.000Z",
      formName: "reportNew",
      secretHash: "ab12",
      resendCount: 1,
      submissionId: "rs1",
      submissionKey: "submissions/2026-01-01/reportNew/rs1.json",
      usedAt: null,
      verificationId: "rv1",
      verifiedAt: null,
      providerMessageId: "msg-2",
      sentAt: "2026-01-02T10:00:00.000Z",
      lastResentAt: "2026-01-02T10:00:00.000Z",
    });
    await writeJson(
      path.join(submissions, "2026-01-01", "reportNew", "rs1.json"),
      reportEnvelope("rs1", "2026-01-01T10:00:00Z", { title: "Resent" }),
    );
    expect((await readSubmissions(submissions)).verifyRecords).toEqual([
      {
        file: "verify/rv1.json",
        verificationId: "rv1",
        submissionId: "rs1",
        formName: "reportNew",
        verified: false,
      },
    ]);
  });

  it("returns the verify and status records without the fields it does not use, and the IDs of other forms", async () => {
    const read = await readSubmissions(await bucket());
    expect(read.verifyRecords).toEqual([
      {
        file: "verify/v1.json",
        verificationId: "v1",
        submissionId: "s1",
        formName: "reportNew",
        verified: true,
      },
      {
        file: "verify/v2.json",
        verificationId: "v2",
        submissionId: "s2",
        formName: "reportNew",
        verified: false,
      },
    ]);
    expect(read.statusRecords).toEqual([
      { file: "status/s1.json", submissionId: "s1", status: "approved" },
      { file: "status/v2.json", verificationId: "v2", status: "in_review" },
    ]);
    expect([...read.otherFormSubmissionIds]).toEqual(["c1"]);
  });

  it("fails when payload.formName is not the name of the folder", async () => {
    const submissions = await bucket();
    await writeJson(
      path.join(submissions, "2026-01-02", "reportNew", "s3.json"),
      {
        submissionId: "s3",
        receivedAt: "2026-01-02T10:00:00Z",
        payload: { formName: "contact", data: { title: "Misfiled" } },
      },
    );
    await expect(readSubmissions(submissions)).rejects.toThrow(
      `org/policeconduct/submissions: ${path.join(submissions, "2026-01-02", "reportNew", "s3.json")} is in a reportNew folder but its payload.formName is not reportNew.`,
    );
  });

  it("fails when two reportNew files hold one submissionId", async () => {
    const submissions = await bucket();
    await writeJson(
      path.join(submissions, "2026-01-02", "reportNew", "copy.json"),
      reportEnvelope("s1", "2026-01-02T10:00:00Z", { title: "Copy" }),
    );
    await expect(readSubmissions(submissions)).rejects.toThrow(
      "org/policeconduct/submissions: 2026-01-01/reportNew/s1.json and 2026-01-02/reportNew/copy.json hold one submissionId.",
    );
  });

  it("names the file and no file content when a submission is not JSON", async () => {
    const submissions = await bucket();
    const file = path.join(submissions, "2026-01-02", "reportNew", "bad.json");
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, "Wobblethorpe wrote this", "utf8");
    const error = await readSubmissions(submissions).then(
      () => undefined,
      (thrown: Error) => thrown,
    );
    expect(error?.message).toBe(
      `org/policeconduct/submissions: ${file} is not valid JSON.`,
    );
  });

  it("names the file and the field when a submission does not fit the schema", async () => {
    const submissions = await bucket();
    const file = path.join(submissions, "2026-01-02", "reportNew", "odd.json");
    await writeJson(
      file,
      reportEnvelope("odd", "2026-01-02T10:00:00Z", { title: 7 }),
    );
    const error = await readSubmissions(submissions).then(
      () => undefined,
      (thrown: Error) => thrown,
    );
    expect(error?.message).toContain(
      `org/policeconduct/submissions: ${file} is not a valid reportNew submission: `,
    );
    expect(error?.message).toContain("title");
  });

  it("gives only the message of a problem with no field, with no empty field name", async () => {
    const submissions = await bucket();
    const file = path.join(submissions, "2026-01-02", "reportNew", "list.json");
    await writeJson(file, []);
    const error = await readSubmissions(submissions).then(
      () => undefined,
      (thrown: Error) => thrown,
    );
    expect(error?.message).toBe(
      `org/policeconduct/submissions: ${file} is not a valid reportNew submission: Invalid input: expected object, received array`,
    );
  });
});
