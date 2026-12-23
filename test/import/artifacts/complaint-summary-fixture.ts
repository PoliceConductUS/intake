import { createHash } from "node:crypto";
import {
  createServiceClients,
  type ServiceClients,
} from "../../../src/shared/services/index.js";
import type { ClientDeps } from "../../../src/shared/services/client-base.js";
import { fakeFetch, type FakeAnswer } from "../../shared/services/harness.js";

export const NAMESPACE = "com/courtlistener/www/api";
export const DOCKET_URL = "https://www.courtlistener.com/docket/12/doe-v-city/";
export const COMPLAINT_PAGE =
  "https://www.courtlistener.com/docket/12/1/doe-v-city/";
export const FILE_URL = "https://storage.courtlistener.com/recap/example.pdf";
export const PDF = Buffer.from("%PDF-1.7 synthetic complaint");
export const PDF_SHA1 = createHash("sha1").update(PDF).digest("hex");
export const PDF_SHA256 = createHash("sha256").update(PDF).digest("hex");
export const PAGES = [
  "The plaintiff alleges that the defendant officer arrested him unlawfully.\f",
  "The plaintiff seeks damages from the officer and from the city he serves.\f",
];
export const PARAGRAPHS = [
  { text: "The plaintiff alleges an unlawful arrest.", pages: [1, 2] },
  { text: "He seeks damages.", pages: [2] },
];

export const complaintDocument = {
  id: 123,
  document_number: "1",
  attachment_number: null,
  description: "COMPLAINT",
  is_available: true,
  filepath_local: "recap/example.pdf",
  sha1: PDF_SHA1,
  absolute_url: "/docket/12/1/doe-v-city/",
};

export function complaintEntry(document: Record<string, unknown> = {}) {
  return {
    entry_number: 1,
    date_filed: "2025-01-01",
    description: "COMPLAINT",
    recap_documents: [{ ...complaintDocument, ...document }],
  };
}

export const json = (body: unknown, status = 200): FakeAnswer => ({
  status,
  headers: { "content-type": "application/json", "request-id": "req_1" },
  body: JSON.stringify(body),
});

/** What the `claude` program prints for one complaint. */
export function modelAnswer(
  answer: unknown = { paragraphs: PARAGRAPHS },
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    subtype: "success",
    is_error: false,
    structured_output: answer,
    usage: { input_tokens: 120, output_tokens: 30 },
    modelUsage: { "claude-opus-5-5-20261001": {} },
    ...overrides,
  };
}

export type Outside = {
  entries?: FakeAnswer;
  file?: FakeAnswer;
  pages?: string[];
  ocr?: string;
  model?: Record<string, unknown>;
  /** What a run of this PDF program throws in place of its output. */
  programFailure?: (command: string) => Error | undefined;
};

/** The service clients over one fake of every outside service. */
export function outside(deps: ClientDeps, answers: Outside = {}) {
  const pages = answers.pages ?? PAGES;
  // A service whose answer is a 5xx is down: it answers its first check only.
  const checked = new Set<string>();
  const check = (
    host: string,
    work: FakeAnswer | undefined,
    up: FakeAnswer,
  ) => {
    const again = checked.has(host);
    checked.add(host);
    const down = work !== undefined && "status" in work && work.status >= 500;
    return again && down ? new Error("no answer") : up;
  };
  const web = fakeFetch((url) => {
    const { host, pathname } = new URL(url);
    if (host === "www.courtlistener.com")
      return pathname === "/api/rest/v4/courts/"
        ? check(host, answers.entries, json({ results: [] }))
        : (answers.entries ??
            json({ results: [complaintEntry()], next: null }));
    if (host === "storage.courtlistener.com")
      return pathname === "/"
        ? check(host, answers.file, { status: 200 })
        : (answers.file ?? {
            status: 200,
            headers: { "content-type": "application/pdf" },
            body: PDF,
          });
    throw new Error(`A request left for an unexpected host: ${url}`);
  });
  const commands: string[] = [];
  let summaries = 0;
  const clients: ServiceClients = createServiceClients({
    ...deps,
    maxRetries: 0,
    requestIntervalMs: 0,
    fetch: web.fetch,
    env: { COURTLISTENER_API_TOKEN: "fixture" },
    runClaude: async (args) => {
      if (args[0] === "auth")
        return JSON.stringify({ loggedIn: true, authMethod: "claude.ai" });
      summaries += 1;
      return JSON.stringify(answers.model ?? modelAnswer());
    },
    runCommand: async (command, args) => {
      if (args[0] === "-v") return `${command} version 26.12.0`;
      if (args[0] === "--version") return "tesseract 5.5.5";
      commands.push(command);
      const failure = answers.programFailure?.(command);
      if (failure !== undefined) throw failure;
      if (command === "pdfinfo") return `Pages:           ${pages.length}`;
      if (command === "pdftotext")
        return pages[Number(args[args.indexOf("-f") + 1]) - 1];
      if (command === "pdftoppm") return "";
      if (command === "tesseract") return answers.ocr ?? "";
      throw new Error(`unexpected ${command}`);
    },
  });
  const requests = (host: string, pathname?: string) =>
    web.calls
      .map((call) => new URL(call.url))
      .filter(
        (url) =>
          url.host === host &&
          (pathname === undefined || url.pathname === pathname),
      );
  return {
    clients,
    commands,
    /** Requests that did work, leaving out each service's check. */
    work: () => ({
      entries: requests("www.courtlistener.com", "/api/rest/v4/docket-entries/")
        .length,
      files: requests("storage.courtlistener.com").filter(
        (url) => url.pathname !== "/",
      ).length,
      model: summaries,
      pdfTools: commands.length,
    }),
  };
}
