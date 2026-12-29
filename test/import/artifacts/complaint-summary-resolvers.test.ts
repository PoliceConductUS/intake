import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import {
  complaintSummaryResolvers,
  summarizeComplaint,
} from "../../../src/cli/import/artifacts/facades/complaint-summary-resolvers.js";
import type { Finding } from "../../../src/shared/data-annotations.js";
import { ProgramRunFailure } from "../../../src/shared/services/pdf-text-client.js";
import {
  harness,
  START,
  type FakeAnswer,
  type Harness,
} from "../../shared/services/harness.js";
import {
  COMPLAINT_PAGE,
  complaintDocument,
  complaintEntry,
  DOCKET_URL,
  FILE_URL,
  json,
  modelAnswer,
  NAMESPACE,
  outside,
  PDF,
  PDF_SHA1,
  PDF_SHA256,
  type Outside,
} from "./complaint-summary-fixture.js";

const DAY_MS = 86_400_000;
const entries = (...results: unknown[]): FakeAnswer =>
  json({ results, next: null });

const docketEvidence = {
  what: "docket",
  source_namespace: NAMESPACE,
  url: DOCKET_URL,
};
const documentEvidence = {
  what: "complaint document",
  source_namespace: NAMESPACE,
  url: COMPLAINT_PAGE,
};
const fileEvidence = {
  what: "downloaded file",
  source_namespace: NAMESPACE,
  url: FILE_URL,
  retrieved_at: START,
  sha256: PDF_SHA256,
};

async function summarize(
  answers: Outside = {},
  options: { h?: Harness; next?: boolean; prompt?: string } = {},
) {
  const h = options.h ?? (await harness());
  const world = outside(options.next ? h.nextCommand() : h.deps, answers);
  const result = await summarizeComplaint({
    docketUrl: DOCKET_URL,
    docketId: "12",
    sourceNamespace: NAMESPACE,
    clients: world.clients,
    prompt: options.prompt,
  });
  if (result.status !== "done") throw new Error("The complaint was skipped.");
  return { h, world, result };
}

describe("a complaint that can be summarized", () => {
  test("carries the document's page, filing date and the model that answered, says the SHA-1 matched, and holds no file address, hash or publication status", async () => {
    const { result, world } = await summarize();

    expect(result.findings).toEqual([]);
    expect(result.complaint_summary_unavailability).toBeNull();
    expect(result.ai_complaint_summary).toEqual({
      summary: "The plaintiff alleges an unlawful arrest.\n\nHe seeks damages.",
      source: {
        sourcePage: COMPLAINT_PAGE,
        documentId: 123,
        documentNumber: "1",
        filingDate: "2025-01-01",
        retrievedAt: START,
        sha1Verified: true,
        confidence: "AI summary grounded in the cited complaint",
      },
      model: "claude-opus-5-5-20261001",
      generatedAt: "2026-11-17",
      support: [
        { paragraph: 1, pages: "1, 2" },
        { paragraph: 2, pages: "2" },
      ],
      limitations:
        "Complaint-grounded summary; source statements remain attributed.",
      proceduralContext: [
        {
          text: "Complaint document 1 filed 2025-01-01.",
          url: DOCKET_URL,
          sourceDate: "2025-01-01",
          retrievedAt: START,
          confidence: "Retrieved docket metadata",
        },
      ],
    });
    expect(world.work()).toMatchObject({ entries: 1, files: 1, model: 1 });
  });

  test("a second run with nothing changed makes no request and gives the same summary", async () => {
    const first = await summarize();
    first.h.advance(DAY_MS);
    const second = await summarize({}, { h: first.h, next: true });

    expect(second.world.work()).toEqual({
      entries: 0,
      files: 0,
      model: 0,
      pdfTools: 0,
    });
    expect(second.result).toEqual(first.result);
  });

  test("a changed prompt asks the model again and reuses the entries, the PDF and its text", async () => {
    const first = await summarize();
    const second = await summarize(
      {
        model: modelAnswer({
          paragraphs: [{ text: "A shorter summary.", pages: [1] }],
        }),
      },
      { h: first.h, next: true, prompt: "Summarize in one sentence." },
    );

    expect(second.world.work()).toEqual({
      entries: 0,
      files: 0,
      model: 1,
      pdfTools: 0,
    });
    expect(second.result.ai_complaint_summary?.summary).toBe(
      "A shorter summary.",
    );
  });
});

describe("a complaint problem is a state and a finding, one per code", () => {
  function expectProblem(
    result: Awaited<ReturnType<typeof summarize>>["result"],
    expected: {
      code: string;
      type: "warning" | "error";
      reason: string;
      value: unknown;
      message: string;
      url: string;
      evidence: unknown[];
    },
  ) {
    expect(result.ai_complaint_summary).toBeNull();
    expect(result.complaint_summary_unavailability).toEqual({
      reason: expected.reason,
      detail: expected.message,
      sourceUrl: expected.url,
      checkedAt: START,
    });
    expect(result.findings).toEqual([
      {
        code: expected.code,
        type: expected.type,
        field: "ai_complaint_summary",
        value: expected.value,
        message: expected.message,
        evidence: expected.evidence,
        source_namespace: NAMESPACE,
        source_record_id: "12",
      },
    ]);
  }

  test("complaint-entries: the docket's entries cannot be fetched", async () => {
    const { result, world } = await summarize({ entries: json({}, 404) });
    expectProblem(result, {
      code: "complaint-entries",
      type: "warning",
      reason: "retrieval_failed",
      value: null,
      message: `We could not summarize the complaint in this case because we could not get the list of documents filed in it. The case on CourtListener: ${DOCKET_URL}`,
      url: DOCKET_URL,
      evidence: [docketEvidence],
    });
    expect(world.work()).toMatchObject({ files: 0, model: 0 });
  });

  test("entries of a changed shape stop generate, naming the case and the problem (owner, 2026-12-22)", async () => {
    await expect(
      summarize({
        entries: entries({ entry_number: 1, description: "COMPLAINT" }),
      }),
    ).rejects.toThrow(
      `complaint summary of ${DOCKET_URL}: CourtListener's docket entries do not have the expected shape (recap_documents: `,
    );
  });

  test("a blank entry number is a changed shape and stops generate (owner, 2026-12-22)", async () => {
    await expect(
      summarize({
        entries: entries({ ...complaintEntry(), entry_number: "" }),
      }),
    ).rejects.toThrow(
      `complaint summary of ${DOCKET_URL}: CourtListener's docket entries do not have the expected shape (entry_number: `,
    );
  });

  test.each([
    ["not a page", { status: 200, body: "not json" }],
    [
      "entries of the wrong shape",
      entries({ entry_number: 1, description: "COMPLAINT" }),
    ],
  ])(
    "a saved entries answer that cannot be read (%s) gets one forced request, and a good answer is summarized (owner, 2026-12-22)",
    async (_kind, broken) => {
      const h = await harness();
      await expect(summarize({ entries: broken }, { h })).rejects.toThrow(
        /docket entries do not have the expected shape/,
      );
      const second = await summarize({}, { h, next: true });
      expect(second.world.work()).toMatchObject({ entries: 1 });
      expect(second.result.findings).toEqual([]);
      expect(second.result.ai_complaint_summary).not.toBeNull();
    },
  );

  test("a saved entries answer that cannot be read and a fresh answer still of a changed shape stop generate after one forced request (owner, 2026-12-22)", async () => {
    const broken = entries({ entry_number: 1, description: "COMPLAINT" });
    const h = await harness();
    await expect(summarize({ entries: broken }, { h })).rejects.toThrow(
      /docket entries do not have the expected shape/,
    );
    await expect(
      summarize({ entries: broken }, { h, next: true }),
    ).rejects.toThrow(
      `complaint summary of ${DOCKET_URL}: CourtListener's docket entries do not have the expected shape (recap_documents: `,
    );
  });

  test("a saved entries answer that failed with no answer (404) gets no forced request", async () => {
    const first = await summarize({ entries: json({}, 404) });
    const second = await summarize(
      { entries: json({}, 404) },
      { h: first.h, next: true },
    );
    expect(second.world.work()).toMatchObject({ entries: 0 });
  });

  test("a chosen complaint entry with no date that is a calendar date stops the import, naming the case (owner, 2026-12-22)", async () => {
    for (const date_filed of [null, "2023-02-30"])
      await expect(
        summarize({ entries: entries({ ...complaintEntry(), date_filed }) }),
      ).rejects.toThrow(
        new Error(
          `complaint summary of ${DOCKET_URL}: the chosen complaint's docket entry has no date that is a calendar date, so the import stops (owner, 2026-12-22).`,
        ),
      );
  });

  test("complaint-not-found: no complaint is identified in the entries", async () => {
    const { result } = await summarize({
      entries: entries({
        entry_number: 4,
        date_filed: "2025-01-09",
        description: "ANSWER to Complaint",
        recap_documents: [{ ...complaintDocument, description: "Answer" }],
      }),
    });
    expectProblem(result, {
      code: "complaint-not-found",
      type: "warning",
      reason: "pending",
      value: null,
      message: `We could not summarize the complaint in this case because we could not find it among the documents filed. The case on CourtListener: ${DOCKET_URL}`,
      url: DOCKET_URL,
      evidence: [docketEvidence],
    });
  });

  test("complaint-no-copy: the identified complaint has no available copy", async () => {
    const { result, world } = await summarize({
      entries: entries(complaintEntry({ is_available: false })),
    });
    expectProblem(result, {
      code: "complaint-no-copy",
      type: "warning",
      reason: "missing_copy",
      value: "1",
      message: `We could not summarize the complaint in this case because a free copy of it is not available. The case on CourtListener: ${DOCKET_URL} You can help: if you buy the complaint from PACER with the free RECAP browser extension installed, it becomes free for everyone on CourtListener. How to set that up: https://free.law/recap/`,
      url: DOCKET_URL,
      evidence: [docketEvidence, documentEvidence],
    });
    expect(world.work()).toMatchObject({ files: 0, model: 0 });
  });

  test("complaint-no-copy: the copy's download address is not on storage.courtlistener.com", async () => {
    const { result, world } = await summarize({
      entries: entries(
        complaintEntry({ filepath_local: "https://files.example/c.pdf" }),
      ),
    });
    expect(result.findings.map((finding) => finding.code)).toEqual([
      "complaint-no-copy",
    ]);
    expect(world.work()).toMatchObject({ files: 0, model: 0 });
  });

  test("complaint-download: the PDF cannot be downloaded", async () => {
    const { result, world } = await summarize({ file: { status: 404 } });
    expectProblem(result, {
      code: "complaint-download",
      type: "warning",
      reason: "retrieval_failed",
      value: 404,
      message: `We could not summarize the complaint in this case because we could not download it. The complaint: ${COMPLAINT_PAGE}`,
      url: COMPLAINT_PAGE,
      evidence: [docketEvidence, documentEvidence],
    });
    expect(world.work()).toMatchObject({ model: 0, pdfTools: 0 });
  });

  test("complaint-not-pdf: the served file is not a PDF", async () => {
    const page = Buffer.from("<html>Not found</html>");
    const { result, world, h } = await summarize({
      file: {
        status: 200,
        headers: { "content-type": "text/html" },
        body: page,
      },
    });
    expect(result.ai_complaint_summary).toBeNull();
    expect(result.complaint_summary_unavailability).toMatchObject({
      reason: "retrieval_failed",
      sourceUrl: COMPLAINT_PAGE,
      detail: `We could not summarize the complaint in this case because the file could not be opened. The complaint: ${COMPLAINT_PAGE}`,
    });
    expect(result.findings).toMatchObject([
      { code: "complaint-not-pdf", type: "error", value: "1" },
    ]);
    expect(result.findings[0].evidence).toHaveLength(3);
    expect(result.findings[0].evidence?.[2]).toMatchObject({
      what: "downloaded file",
      url: FILE_URL,
    });
    expect(world.work()).toMatchObject({ model: 0, pdfTools: 0 });
    expect(await h.binaryFileNames()).toContainEqual(
      expect.stringMatching(/\.html$/),
    );
  });

  test("complaint-no-text: no text can be extracted from the PDF", async () => {
    const { result, world } = await summarize({ pages: ["\f", " \n\f"] });
    expectProblem(result, {
      code: "complaint-no-text",
      type: "warning",
      reason: "available_unsummarized",
      value: "1",
      message: `We could not summarize the complaint in this case because its text could not be read. The complaint: ${COMPLAINT_PAGE}`,
      url: COMPLAINT_PAGE,
      evidence: [docketEvidence, documentEvidence, fileEvidence],
    });
    expect(world.work()).toMatchObject({ model: 0 });
  });

  test("a model answer of a changed shape stops, naming the problems (owner, 2026-12-22)", async () => {
    await expect(
      summarize({ model: modelAnswer({ paragraphs: "not a list" }) }),
    ).rejects.toThrow(/changed shape.*does not fit the schema/);
  });

  test("complaint-no-summary: the model refuses", async () => {
    const { result } = await summarize({
      model: modelAnswer(undefined, { is_error: true, api_error_status: 400 }),
    });
    expectProblem(result, {
      code: "complaint-no-summary",
      type: "warning",
      reason: "available_unsummarized",
      value: "1",
      message: `We tried to summarize the complaint in this case and could not. The complaint: ${COMPLAINT_PAGE}`,
      url: COMPLAINT_PAGE,
      evidence: [docketEvidence, documentEvidence, fileEvidence],
    });
  });

  test("complaint-no-summary: the model returns no paragraphs because the text is not the complaint", async () => {
    const { result } = await summarize({
      model: modelAnswer({ paragraphs: [] }),
    });
    expect(result.ai_complaint_summary).toBeNull();
    expectProblem(result, {
      code: "complaint-no-summary",
      type: "warning",
      reason: "available_unsummarized",
      value: "1",
      message: `We tried to summarize the complaint in this case and could not. The complaint: ${COMPLAINT_PAGE}`,
      url: COMPLAINT_PAGE,
      evidence: [docketEvidence, documentEvidence, fileEvidence],
    });
  });

  test("complaint-no-summary: the summary cites a page the complaint does not have", async () => {
    const { result } = await summarize({
      model: modelAnswer({
        paragraphs: [{ text: "An invented allegation.", pages: [3] }],
      }),
    });
    expect(result.ai_complaint_summary).toBeNull();
    expect(result.findings.map((finding) => finding.code)).toEqual([
      "complaint-no-summary",
    ]);
  });
});

describe("a file that does not match its recorded SHA-1", () => {
  const recorded = "0".repeat(40);
  const mismatched = entries(complaintEntry({ sha1: recorded }));
  const message = `The summary of the complaint in this case was made from a copy that is not the file CourtListener has on record. Do not trust the summary, or anything else on this page that was worked out from that copy. The complaint: ${COMPLAINT_PAGE}`;

  test("is stored under its SHA-256, read, summarized with sha1Verified false, and reported once as an error", async () => {
    const { result, world, h } = await summarize({ entries: mismatched });

    expect(await h.binaryFileNames()).toContain(`${PDF_SHA256}.pdf`);
    expect(world.work()).toMatchObject({ files: 1, model: 1 });
    expect(world.commands).toContain("pdftotext");
    expect(result.complaint_summary_unavailability).toBeNull();
    expect(result.ai_complaint_summary).toMatchObject({
      summary: "The plaintiff alleges an unlawful arrest.\n\nHe seeks damages.",
      source: { sha1Verified: false },
    });
    expect(result.findings).toEqual([
      {
        code: "complaint-mismatch",
        type: "error",
        field: "ai_complaint_summary",
        value: {
          recordedSha1: recorded,
          servedSha1: PDF_SHA1,
          servedSha256: PDF_SHA256,
          bytes: PDF.length,
        },
        message,
        evidence: [docketEvidence, documentEvidence, fileEvidence],
        source_namespace: NAMESPACE,
        source_record_id: "12",
      },
    ]);
    expect(message).not.toContain("SHA-1");

    const again = await summarize({ entries: mismatched }, { h, next: true });
    expect(again.world.work()).toEqual({
      entries: 0,
      files: 0,
      model: 0,
      pdfTools: 0,
    });
    expect(again.result).toEqual(result);
  });

  test("and cannot be read has no summary, the available_unsummarized state and both findings", async () => {
    const { result } = await summarize({ entries: mismatched, pages: ["\f"] });

    expect(result.ai_complaint_summary).toBeNull();
    expect(result.complaint_summary_unavailability?.reason).toBe(
      "available_unsummarized",
    );
    expect(result.findings.map(({ code, type }) => ({ code, type }))).toEqual([
      { code: "complaint-mismatch", type: "error" },
      { code: "complaint-no-text", type: "warning" },
    ]);
  });
});

describe("a file with no recorded SHA-1", () => {
  const message = `The summary of the complaint in this case was made from a copy that we could not check, because CourtListener does not record what the file should contain. The complaint: ${COMPLAINT_PAGE}`;

  test.each([
    ["none", null, null],
    ["a blank one", "", ""],
    ["one that is not 40 lower-case hex digits", "ABC123", "ABC123"],
  ])(
    "(%s) is downloaded, summarized with sha1Verified false, and reported once as a warning",
    async (_label, sha1, recordedSha1) => {
      const { result, world } = await summarize({
        entries: entries(complaintEntry({ sha1 })),
      });

      expect(world.work()).toMatchObject({ files: 1, model: 1 });
      expect(result.complaint_summary_unavailability).toBeNull();
      expect(result.ai_complaint_summary).toMatchObject({
        summary:
          "The plaintiff alleges an unlawful arrest.\n\nHe seeks damages.",
        source: { sha1Verified: false },
      });
      expect(result.findings).toEqual([
        {
          code: "complaint-no-check",
          type: "warning",
          field: "ai_complaint_summary",
          value: { recordedSha1, servedSha256: PDF_SHA256 },
          message,
          evidence: [docketEvidence, documentEvidence, fileEvidence],
          source_namespace: NAMESPACE,
          source_record_id: "12",
        },
      ]);
      expect(message).not.toContain("SHA-1");
    },
  );

  test("and no text has no summary, the available_unsummarized state and both findings", async () => {
    const { result } = await summarize({
      entries: entries(complaintEntry({ sha1: null })),
      pages: ["\f"],
    });

    expect(result.ai_complaint_summary).toBeNull();
    expect(result.complaint_summary_unavailability?.reason).toBe(
      "available_unsummarized",
    );
    expect(result.findings.map(({ code, type }) => ({ code, type }))).toEqual([
      { code: "complaint-no-check", type: "warning" },
      { code: "complaint-no-text", type: "warning" },
    ]);
  });
});

describe("a PDF program that runs past its time limit", () => {
  test("gives complaint-no-text for that case, and the run goes on to summarize the next case", async () => {
    const h = await harness();
    const stuck = outside(h.deps, {
      programFailure: (command) =>
        new ProgramRunFailure(
          `${command} ran past its time limit of 300 seconds`,
        ),
    });
    const first = await summarizeComplaint({
      docketUrl: DOCKET_URL,
      docketId: "12",
      sourceNamespace: NAMESPACE,
      clients: stuck.clients,
    });
    if (first.status !== "done") throw new Error("The complaint was skipped.");
    expect(first.ai_complaint_summary).toBeNull();
    expect(first.complaint_summary_unavailability).toMatchObject({
      reason: "available_unsummarized",
      detail: `We could not summarize the complaint in this case because its text could not be read. The complaint: ${COMPLAINT_PAGE}`,
    });
    expect(first.findings.map(({ code, type }) => ({ code, type }))).toEqual([
      { code: "complaint-no-text", type: "warning" },
    ]);
    expect(stuck.work()).toMatchObject({ model: 0 });
    expect(stuck.clients.skips()).toEqual([]);

    // The next case of the same command, whose file the programs can read.
    const other = Buffer.from("%PDF-1.7 another synthetic complaint");
    const next = outside(h.deps, {
      entries: entries(
        complaintEntry({
          filepath_local: "recap/other.pdf",
          sha1: createHash("sha1").update(other).digest("hex"),
        }),
      ),
      file: {
        status: 200,
        headers: { "content-type": "application/pdf" },
        body: other,
      },
    });
    const second = await summarizeComplaint({
      docketUrl: "https://www.courtlistener.com/docket/13/roe-v-city/",
      docketId: "13",
      sourceNamespace: NAMESPACE,
      clients: next.clients,
    });
    if (second.status !== "done") throw new Error("The complaint was skipped.");
    expect(second.findings).toEqual([]);
    expect(second.ai_complaint_summary?.summary).toContain("unlawful arrest");
  });
});

describe("the address a message gives", () => {
  test.each([
    ["has no page of its own", ""],
    ["has a page on another host", "https://files.example/docket/12/1/"],
  ])("is the docket's when the complaint %s", async (_case, absolute_url) => {
    const { result } = await summarize({
      entries: entries(complaintEntry({ absolute_url })),
      file: { status: 404 },
    });

    expect(result.findings[0].message).toBe(
      `We could not summarize the complaint in this case because we could not download it. The complaint: ${DOCKET_URL}`,
    );
    expect(result.complaint_summary_unavailability?.sourceUrl).toBe(DOCKET_URL);
    expect(JSON.stringify(result)).not.toContain("files.example");
  });
});

describe("when a problem is tried again", () => {
  test("a download that answered 404 is requested again after 24 hours, not before", async () => {
    const first = await summarize({ file: { status: 404 } });
    first.h.advance(DAY_MS / 2);
    const second = await summarize({}, { h: first.h, next: true });

    expect(second.world.work()).toMatchObject({ entries: 0, files: 0 });
    expect(second.result).toEqual(first.result);

    first.h.advance(DAY_MS);
    const third = await summarize({}, { h: first.h, next: true });
    expect(third.world.work()).toMatchObject({ entries: 0, files: 1 });
    expect(third.result.findings).toEqual([]);
  });

  test("the entries are fetched again after 120 days, and a complaint they now identify is summarized", async () => {
    const first = await summarize({ entries: entries() });
    expect(first.result.findings.map((finding) => finding.code)).toEqual([
      "complaint-not-found",
    ]);

    first.h.advance(119 * DAY_MS);
    const within = await summarize({}, { h: first.h, next: true });
    expect(within.world.work()).toMatchObject({ entries: 0 });
    expect(within.result).toEqual(first.result);

    first.h.advance(2 * DAY_MS);
    const after = await summarize({}, { h: first.h, next: true });
    expect(after.world.work()).toMatchObject({
      entries: 1,
      files: 1,
      model: 1,
    });
    expect(after.result.findings).toEqual([]);
    expect(after.result.ai_complaint_summary?.summary).toContain(
      "unlawful arrest",
    );
  });
});

describe("an outage during the run", () => {
  test("of CourtListener's docket entries stops the import, naming the case (owner, 2026-12-22)", async () => {
    const h = await harness();
    const world = outside(h.deps, { entries: { status: 503 } });
    await expect(
      summarizeComplaint({
        docketUrl: DOCKET_URL,
        docketId: "12",
        sourceNamespace: NAMESPACE,
        clients: world.clients,
      }),
    ).rejects.toThrow(
      `complaint summary of ${DOCKET_URL}: CourtListener's docket entries were skipped, so the import stops (owner, 2026-12-22).`,
    );
  });

  test.each<[string, Outside]>([
    ["the file host", { file: { status: 503 } }],
    [
      "the model service",
      {
        model: modelAnswer(undefined, {
          is_error: true,
          api_error_status: 429,
        }),
      },
    ],
  ])("of %s skips the case and reports nothing", async (_service, answers) => {
    const h = await harness();
    const world = outside(h.deps, answers);
    expect(
      await summarizeComplaint({
        docketUrl: DOCKET_URL,
        docketId: "12",
        sourceNamespace: NAMESPACE,
        clients: world.clients,
      }),
    ).toEqual({ status: "skipped" });
    expect(world.clients.skips()).toHaveLength(1);
  });
});

test("a saved entries answer that cannot be read, then an outage on the forced request, stops the import naming the case (owner, 2026-12-22)", async () => {
  const h = await harness();
  await expect(
    summarize(
      { entries: entries({ entry_number: 1, description: "COMPLAINT" }) },
      { h },
    ),
  ).rejects.toThrow(/docket entries do not have the expected shape/);
  const world = outside(h.nextCommand(), { entries: { status: 503 } });
  await expect(
    summarizeComplaint({
      docketUrl: DOCKET_URL,
      docketId: "12",
      sourceNamespace: NAMESPACE,
      clients: world.clients,
    }),
  ).rejects.toThrow(/CourtListener's docket entries were skipped/);
  expect(world.work()).toMatchObject({ entries: 1 });
});

describe("the complaint picked for the summary", () => {
  const TEXT = "The plaintiff sues the Irving Police Department.";

  test("a case with only complaints without text gives complaint-no-copy when the latest has no PDF", async () => {
    const { result, world } = await summarize({
      entries: entries(complaintEntry({ plain_text: "" }), {
        ...complaintEntry({ id: 124, plain_text: null, is_available: false }),
        entry_number: 5,
        description: "AMENDED COMPLAINT",
      }),
    });
    expect(result.findings.map((finding) => finding.code)).toEqual([
      "complaint-no-copy",
    ]);
    expect(world.work()).toMatchObject({ files: 0, model: 0 });
  });

  test("a case with only complaints without text downloads the latest when it has a PDF", async () => {
    const { result, world } = await summarize({
      entries: entries(complaintEntry({ plain_text: "  " })),
    });
    expect(result.findings).toEqual([]);
    expect(result.ai_complaint_summary?.source.documentId).toBe(123);
    expect(world.work()).toMatchObject({ files: 1, model: 1 });
  });

  test("a case with a complaint with text gets that complaint's summary, not a newer one without text", async () => {
    const { result } = await summarize({
      entries: entries(complaintEntry({ plain_text: TEXT }), {
        ...complaintEntry({ id: 124, document_number: "5" }),
        entry_number: 5,
        description: "AMENDED COMPLAINT",
      }),
    });
    expect(result.ai_complaint_summary?.source).toMatchObject({
      documentId: 123,
      documentNumber: "1",
    });
  });

  test("a complaint entry with no number does not stop the summary", async () => {
    const { result } = await summarize({
      entries: entries({ ...complaintEntry(), entry_number: null }),
    });
    expect(result.findings).toEqual([]);
    expect(result.ai_complaint_summary?.source.documentId).toBe(123);
  });
});

describe("the complaint-summary resolvers of a civil case", () => {
  async function resolveBoth(
    primarySourceUrl: unknown,
    answers: Outside = {},
    referenceNamespace?: string,
  ) {
    const h = await harness();
    const world = outside(h.deps, answers);
    const reported: Finding[] = [];
    let kept = 0;
    let urlReads = 0;
    const raw: Record<string, unknown> = {
      primary_source_url: primarySourceUrl,
      ai_complaint_summary: "from the source",
      complaint_summary_unavailability: "also from the source",
    };
    const context = {
      facade: {
        value: async (property: string) => {
          if (property === "primary_source_url") urlReads += 1;
          return raw[property];
        },
        raw: (property: string) => raw[property],
      },
      source: {
        namespace: NAMESPACE,
        name: "case-1",
        ...(referenceNamespace === undefined ? {} : { referenceNamespace }),
      },
      backend: { serviceClients: () => world.clients },
      report: (finding: Finding) => reported.push(finding),
      keepFindings: () => {
        kept += 1;
      },
    };
    const resolvers = complaintSummaryResolvers();
    const locate = () => "case-1";
    const [summary, unavailability] = await Promise.all([
      resolvers.ai_complaint_summary.resolve(context, locate),
      resolvers.complaint_summary_unavailability.resolve(context, locate),
    ]);
    return { summary, unavailability, reported, kept, urlReads, world };
  }

  test("keep the source's values of a case whose URL is not a CourtListener docket, and ask nothing", async () => {
    const { summary, unavailability, reported, kept, world } =
      await resolveBoth("https://example.com/docket/12/doe-v-city/");
    expect(summary).toBe("from the source");
    expect(unavailability).toBe("also from the source");
    expect(reported).toEqual([]);
    expect(kept).toBe(1);
    expect(world.work()).toEqual({
      entries: 0,
      files: 0,
      model: 0,
      pdfTools: 0,
    });
  });

  test("stop the import, naming the case, when CourtListener's docket entries are skipped (owner, 2026-12-22)", async () => {
    await expect(
      resolveBoth(DOCKET_URL, { entries: { status: 503 } }),
    ).rejects.toThrow(/CourtListener's docket entries were skipped/);
  });

  test("leave both fields unset and keep the earlier findings when the complaint is skipped", async () => {
    const { summary, unavailability, reported, kept } = await resolveBoth(
      DOCKET_URL,
      { file: { status: 503 } },
    );
    expect(summary).toBeUndefined();
    expect(unavailability).toBeUndefined();
    expect(reported).toEqual([]);
    expect(kept).toBe(1);
  });

  test("fill both fields from one summary of the complaint", async () => {
    const { summary, unavailability, kept, urlReads, world } =
      await resolveBoth(DOCKET_URL);
    // One resolution of the case, so one summarizeComplaint call.
    expect(urlReads).toBe(1);
    expect(summary).toMatchObject({ model: "claude-opus-5-5-20261001" });
    expect(unavailability).toBeNull();
    expect(kept).toBe(0);
    expect(world.work()).toMatchObject({ entries: 1, files: 1, model: 1 });
  });

  test.each([
    ["null", null],
    ["missing", undefined],
  ])(
    "keep the source's values of a case whose URL is %s, and ask nothing",
    async (_label, url) => {
      const { summary, unavailability, reported, kept, world } =
        await resolveBoth(url);
      expect(summary).toBe("from the source");
      expect(unavailability).toBe("also from the source");
      expect(reported).toEqual([]);
      expect(kept).toBe(1);
      expect(world.work()).toEqual({
        entries: 0,
        files: 0,
        model: 0,
        pdfTools: 0,
      });
    },
  );

  test("report the complaint's finding once when both fields are filled", async () => {
    const { summary, unavailability, reported } = await resolveBoth(
      DOCKET_URL,
      { entries: json({}, 404) },
    );
    expect(summary).toBeNull();
    expect(unavailability).toMatchObject({ reason: "retrieval_failed" });
    expect(reported).toEqual([
      expect.objectContaining({
        code: "complaint-entries",
        source_namespace: NAMESPACE,
      }),
    ]);
  });

  test("name the reference namespace of the record in its finding when it has one", async () => {
    const { reported } = await resolveBoth(
      DOCKET_URL,
      { entries: json({}, 404) },
      "org/policeconduct/manual",
    );
    expect(reported).toEqual([
      expect.objectContaining({
        code: "complaint-entries",
        source_namespace: "org/policeconduct/manual",
      }),
    ]);
  });
});
