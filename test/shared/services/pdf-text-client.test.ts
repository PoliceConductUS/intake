import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ServiceUnavailableError } from "../../../src/shared/services/client-base.js";
import {
  createPdfTextClient,
  extractDocumentText,
  needsOcr,
  parsePageCount,
  pdfPageCountRequest,
  pdfPageTextRequest,
  ProgramRunFailure,
  runCommand,
} from "../../../src/shared/services/pdf-text-client.js";
import { harness } from "./harness.js";

const PDFINFO = [
  "Creator:         TOSHIBA e-STUDIO4525AC",
  "Pages:           3",
  "Page size:       612 x 792 pts (letter)",
].join("\n");

describe("parsePageCount", () => {
  it("reads the page count out of pdfinfo output", () => {
    expect(parsePageCount(PDFINFO)).toBe(3);
  });

  it("fails loud when pdfinfo reports no page count", () => {
    expect(() => parsePageCount("Creator: x")).toThrow(/page count/);
  });
});

describe("needsOcr", () => {
  it("treats a page with no usable text layer as a scan", () => {
    expect(needsOcr("\f")).toBe(true);
    expect(needsOcr("PB 25-141\n\n\n")).toBe(true);
    expect(
      needsOcr("Tracy and the committee enter into this stipulation"),
    ).toBe(false);
  });
});

describe("needsOcr with a court header stamp", () => {
  it("treats a page whose text layer is only the court's header stamp as a scan", () => {
    expect(
      needsOcr(
        "Case 3:25-cv-03329-S-BN   Document 3   Filed 12/04/25   Page 1 of 32   PageID 5\n\f",
      ),
    ).toBe(true);
    expect(
      needsOcr(
        "CASE 0:25-cv-00536-DWF-SGE Doc. 1 Filed 02/10/25 Page 2 of 24\n",
      ),
    ).toBe(true);
    expect(
      needsOcr(
        "Case 4:22-cv-02653 Document 1 Filed on 08/08/22 in TXSD Page 2 of 14\n",
      ),
    ).toBe(true);
  });

  it("keeps the text layer of a stamped page that has text of its own", () => {
    expect(
      needsOcr(
        "Case 3:23-cv-02271-S Document 27 Filed 03/04/24 Page 2 of 43 PageID 404\nI. NATURE OF THE ACTION\n1. Plaintiff brings this civil rights action.",
      ),
    ).toBe(false);
  });
});

describe("extractDocumentText", () => {
  it("keeps a page's text layer and OCRs only the pages without one", async () => {
    const textLayers: Record<string, string> = {
      "1": "PB 25-141 STATE OF MINNESOTA BOARD OF PEACE OFFICER STANDARDS",
      "2": "\f",
      "3": "Findings of Fact 1. Tracy holds an active peace officer license",
    };
    const run = vi.fn(async (command: string, args: readonly string[]) => {
      if (command === "pdfinfo") return PDFINFO;
      const page = args[args.indexOf("-f") + 1];
      if (command === "pdftotext") return textLayers[page];
      if (command === "pdftoppm") return "";
      if (command === "tesseract") return `OCR of ${args[0]}`;
      throw new Error(`unexpected ${command}`);
    });

    const text = await extractDocumentText("/orders/order.pdf", run);

    expect(text.pages).toEqual([
      { page: 1, method: "text", text: textLayers["1"] },
      {
        page: 2,
        method: "ocr",
        text: expect.stringMatching(/^OCR of .*page-2\.png$/),
      },
      { page: 3, method: "text", text: textLayers["3"] },
    ]);
    const rendered = run.mock.calls.filter(
      ([command]) => command === "pdftoppm",
    );
    expect(rendered).toHaveLength(1);
    expect(rendered[0][1]).toEqual(
      expect.arrayContaining([
        "-r",
        "300",
        "-f",
        "2",
        "-l",
        "2",
        "/orders/order.pdf",
      ]),
    );
  });
});

describe("the folder a page's image is written to", () => {
  it("is named by its real path, which tesseract can read when the temporary folder is a link", async () => {
    const images: string[] = [];
    await extractDocumentText("/orders/order.pdf", async (command, args) => {
      if (command === "pdfinfo") return "Pages:           1";
      if (command === "pdftotext") return "\f";
      if (command === "tesseract") images.push(args[0]!);
      return "";
    });
    expect(images).toHaveLength(1);
    expect(path.dirname(path.dirname(images[0]!))).toBe(realpathSync(tmpdir()));
  });
});

describe("PdfTextClient", () => {
  const LAYERS: Record<string, string> = {
    "1": "The plaintiff alleges that the defendant officer detained him.",
    "2": "\f",
  };

  function tools(failing?: string) {
    return vi.fn(async (command: string, args: readonly string[]) => {
      if (args[0] === "-v") return `${command} version 26.12.0`;
      if (args[0] === "--version") return "tesseract 5.5.5\n leptonica-1.87.0";
      if (command === failing)
        throw Object.assign(new Error("Syntax Error: not a PDF"), { code: 1 });
      if (command === "pdfinfo") return "Pages:           2";
      const page = args[args.indexOf("-f") + 1];
      if (command === "pdftotext") return LAYERS[page];
      if (command === "pdftoppm") return "";
      if (command === "tesseract")
        return `OCR of page ${/page-(\d+)\.png$/.exec(args[0])?.[1]}`;
      throw new Error(`unexpected ${command}`);
    });
  }

  async function stored(h: Awaited<ReturnType<typeof harness>>) {
    return h.deps.cache.writeBinaryFile({
      bytes: Buffer.from("%PDF-1.7 fixture"),
      contentType: "application/pdf",
      extension: "pdf",
      origin: {
        kind: "download",
        url: "https://example.org/complaint.pdf",
        retrievedAt: "2026-11-17T12:00:00.000Z",
        httpStatus: 200,
      },
    });
  }

  const work = (run: ReturnType<typeof tools>) =>
    run.mock.calls.filter(([, args]) => !/^(-v|--version)$/.test(args[0]));

  it("reads each page once and keeps the result by the file's SHA-256", async () => {
    const h = await harness();
    const file = await stored(h);
    const run = tools();
    const result = await createPdfTextClient({
      ...h.deps,
      runCommand: run,
    }).extractText(file);
    expect(result).toMatchObject({
      status: "succeeded",
      text: {
        pages: [
          { page: 1, method: "text", text: LAYERS["1"] },
          { page: 2, method: "ocr", text: "OCR of page 2" },
        ],
      },
    });
    const sha256 = file.envelope.spec.sha256;
    expect(await h.outcomes(pdfPageCountRequest(sha256))).toMatchObject([
      { status: "succeeded", response: { pages: 2 } },
    ]);
    expect(await h.outcomes(pdfPageTextRequest(sha256, 2))).toMatchObject([
      { status: "succeeded", response: { page: 2, method: "ocr" } },
    ]);

    const again = tools();
    const second = await createPdfTextClient({
      ...h.nextCommand(),
      runCommand: again,
    }).extractText(file);
    expect(second).toMatchObject({
      status: "succeeded",
      text: result.status === "succeeded" ? result.text : undefined,
    });
    expect(again).not.toHaveBeenCalled();
  });

  it.each(["pdftotext", "pdftoppm", "tesseract"])(
    "a page that %s cannot read is a failure that names that program",
    async (program) => {
      const h = await harness();
      const file = await stored(h);
      const result = await createPdfTextClient({
        ...h.deps,
        runCommand: tools(program),
      }).extractText(file);
      expect(result).toMatchObject({
        status: "failed",
        error: {
          kind: "item",
          message: `${program} could not read the file: Syntax Error: not a PDF`,
        },
      });
    },
  );

  it.each([
    [
      "page count",
      (sha256: string) => pdfPageCountRequest(sha256),
      { pages: "two" },
      { pages: 2 },
      [["pdfinfo"]],
    ],
    [
      "page text, for another page",
      (sha256: string) => pdfPageTextRequest(sha256, 2),
      { page: 1, method: "ocr", text: "x" },
      { page: 2, method: "ocr", text: "OCR of page 2" },
      [["pdftotext"], ["pdftoppm"], ["tesseract"]],
    ],
    [
      "page text",
      (sha256: string) => pdfPageTextRequest(sha256, 2),
      { page: 2, method: "scan", text: "x" },
      { page: 2, method: "ocr", text: "OCR of page 2" },
      [["pdftotext"], ["pdftoppm"], ["tesseract"]],
    ],
  ])(
    "reads the PDF again once for a saved %s that cannot be used, saves the fresh answer and uses it (owner, 2026-12-21)",
    async (_kind, requestOf, broken, fresh, programs) => {
      const h = await harness();
      const file = await stored(h);
      await createPdfTextClient({
        ...h.deps,
        runCommand: tools(),
      }).extractText(file);
      const request = requestOf(file.envelope.spec.sha256);
      const saved = (await h.deps.cache.readCallResult(request))?.spec
        .outcomes[0];
      await h.deps.cache.appendOutcome(request, {
        ...saved!,
        response: broken,
      });
      const again = tools();
      const result = await createPdfTextClient({
        ...h.nextCommand(),
        runCommand: again,
      }).extractText(file);
      expect(result).toMatchObject({
        status: "succeeded",
        text: {
          pages: [
            { page: 1, method: "text", text: LAYERS["1"] },
            { page: 2, method: "ocr", text: "OCR of page 2" },
          ],
        },
      });
      expect(work(again).map(([program]) => [program])).toEqual(programs);
      expect(
        (await h.outcomes(request)).map(({ response }) => response),
      ).toEqual([expect.anything(), broken, fresh]);
    },
  );

  it("a saved page count whose bytes are not JSON is read again once (owner, 2026-12-21)", async () => {
    const h = await harness();
    const file = await stored(h);
    await createPdfTextClient({ ...h.deps, runCommand: tools() }).extractText(
      file,
    );
    const request = pdfPageCountRequest(file.envelope.spec.sha256);
    const saved = (await h.deps.cache.readCallResult(request))?.spec
      .outcomes[0];
    const bytes = await h.deps.cache.writeBinaryFile({
      bytes: Buffer.from("not json"),
      contentType: "application/json",
      extension: "json",
      origin: {
        kind: "download",
        url: "https://example.org/answer.json",
        retrievedAt: "2026-11-17T12:00:00.000Z",
        httpStatus: 200,
      },
    });
    const { response: _response, ...rest } = saved!;
    await h.deps.cache.appendOutcome(request, {
      ...rest,
      file: bytes.envelope.spec.sha256,
    });
    const again = tools();
    const result = await createPdfTextClient({
      ...h.nextCommand(),
      runCommand: again,
    }).extractText(file);
    expect(result.status).toBe("succeeded");
    expect(
      work(again).filter(([program]) => program === "pdfinfo"),
    ).toHaveLength(1);
  });

  it("a broken saved page count whose fresh answer cannot be read either stops the run after one re-read", async () => {
    const h = await harness();
    const file = await stored(h);
    await createPdfTextClient({ ...h.deps, runCommand: tools() }).extractText(
      file,
    );
    const request = pdfPageCountRequest(file.envelope.spec.sha256);
    const saved = (await h.deps.cache.readCallResult(request))?.spec
      .outcomes[0];
    await h.deps.cache.appendOutcome(request, {
      ...saved!,
      response: { pages: "two" },
    });
    const working = tools();
    const broken = vi.fn(async (command: string, args: readonly string[]) =>
      command === "pdfinfo" && args[0] !== "-v"
        ? "Pages:           two"
        : working(command, args),
    );
    await expect(
      createPdfTextClient({
        ...h.nextCommand(),
        runCommand: broken,
      }).extractText(file),
    ).rejects.toThrow("pdfinfo did not report a page count");
    expect(work(broken).map(([program]) => program)).toEqual(["pdfinfo"]);
    expect((await h.outcomes(request)).map(({ response }) => response)).toEqual(
      [{ pages: 2 }, { pages: "two" }],
    );
  });

  it("a fresh answer that cannot be used is not read again", async () => {
    const h = await harness();
    const file = await stored(h);
    const run = tools();
    const client = createPdfTextClient({ ...h.deps, runCommand: run });
    await client.extractText(file);
    const request = pdfPageCountRequest(file.envelope.spec.sha256);
    const saved = (await h.deps.cache.readCallResult(request))?.spec
      .outcomes[0];
    // An answer of this command that cannot be used.
    await h.deps.cache.appendOutcome(request, {
      ...saved!,
      response: { pages: "two" },
    });
    await expect(client.extractText(file)).rejects.toThrow(
      /^pdf-text: the page count of [0-9a-f]{64} cannot be read \(pages: .*\)\.$/,
    );
    expect(work(run).filter(([program]) => program === "pdfinfo")).toHaveLength(
      1,
    );
  });

  it("a file the tools cannot read is a failure of that file, kept in the cache", async () => {
    const h = await harness();
    const file = await stored(h);
    const result = await createPdfTextClient({
      ...h.deps,
      runCommand: tools("pdfinfo"),
    }).extractText(file);
    expect(result).toMatchObject({
      status: "failed",
      error: {
        kind: "item",
        message: "pdfinfo could not read the file: Syntax Error: not a PDF",
      },
    });
    const again = tools("pdfinfo");
    await createPdfTextClient({
      ...h.nextCommand(),
      runCommand: again,
    }).extractText(file);
    expect(work(again)).toEqual([]);
  });

  it.each([
    [
      ["tesseract"],
      "pdf-text is not available: tesseract cannot be run; `mise install` provides the PDF tools (tesseract: tesseract is not installed). No work that needs it was started.",
    ],
    [
      ["pdfinfo", "pdftotext", "pdftoppm", "tesseract"],
      "pdf-text is not available: pdfinfo, pdftotext, pdftoppm, and tesseract cannot be run; `mise install` provides the PDF tools (pdfinfo: pdfinfo is not installed; pdftotext: pdftotext is not installed; pdftoppm: pdftoppm is not installed; tesseract: tesseract is not installed). No work that needs it was started.",
    ],
  ])(
    "stops before any work and names every tool that cannot be run: %s",
    async (missing, message) => {
      const h = await harness();
      const file = await stored(h);
      const run = vi.fn(async (command: string) => {
        if (missing.includes(command))
          throw new Error(`${command} is not installed`);
        return command === "tesseract"
          ? "tesseract 5.5.5"
          : `${command} version 26.12.0`;
      });
      const stopped = createPdfTextClient({
        ...h.deps,
        runCommand: run,
      }).extractText(file);
      await expect(stopped).rejects.toThrow(ServiceUnavailableError);
      await expect(stopped).rejects.toThrow(message);
      expect(work(run as never)).toEqual([]);
      expect(await h.callResultCount()).toBe(0);
    },
  );
  it("records the poppler and tesseract versions that ran on every outcome", async () => {
    const h = await harness();
    const file = await stored(h);
    await createPdfTextClient({ ...h.deps, runCommand: tools() }).extractText(
      file,
    );
    const sha256 = file.envelope.spec.sha256;
    const toolVersions = { poppler: "26.12.0", tesseract: "5.5.5" };
    expect(await h.outcomes(pdfPageCountRequest(sha256))).toMatchObject([
      { status: "succeeded", toolVersions },
    ]);
    expect(await h.outcomes(pdfPageTextRequest(sha256, 2))).toMatchObject([
      { status: "succeeded", toolVersions },
    ]);

    const other = await harness();
    const unreadable = await stored(other);
    await createPdfTextClient({
      ...other.deps,
      runCommand: tools("pdfinfo"),
    }).extractText(unreadable);
    expect(await other.outcomes(pdfPageCountRequest(sha256))).toMatchObject([
      { status: "failed", toolVersions },
    ]);
  });

  it("stops before any work when a program does not report its version", async () => {
    const h = await harness();
    const file = await stored(h);
    const run = vi.fn(async (command: string) =>
      command === "tesseract" ? "" : `${command} version 26.12.0`,
    );
    const stopped = createPdfTextClient({
      ...h.deps,
      runCommand: run,
    }).extractText(file);
    await expect(stopped).rejects.toThrow(ServiceUnavailableError);
    await expect(stopped).rejects.toThrow(
      "tesseract cannot be run; `mise install` provides the PDF tools (tesseract: tesseract did not report its version)",
    );
    expect(await h.callResultCount()).toBe(0);
  });

  it("gives every program run the time limit", async () => {
    const h = await harness();
    const file = await stored(h);
    const run = tools();
    await createPdfTextClient({ ...h.deps, runCommand: run }).extractText(file);
    expect(run.mock.calls.map(([program]) => program)).toEqual([
      "pdfinfo",
      "pdftotext",
      "pdftoppm",
      "tesseract",
      "pdfinfo",
      "pdftotext",
      "pdftotext",
      "pdftoppm",
      "tesseract",
    ]);
    for (const call of run.mock.calls)
      expect((call as unknown[])[2]).toMatchObject({ timeoutMs: 300_000 });
  });

  it.each(["pdfinfo", "pdftotext", "pdftoppm", "tesseract"])(
    "a %s run past its time limit is a failure of that file, and the next file is read",
    async (program) => {
      const h = await harness();
      const file = await stored(h);
      const working = tools();
      let hang = true;
      const run = vi.fn(async (command: string, args: readonly string[]) => {
        if (hang && command === program && !/^(-v|--version)$/.test(args[0]))
          throw new ProgramRunFailure(
            `${program} ran past its time limit of 300 seconds`,
          );
        return working(command, args);
      });
      const client = createPdfTextClient({ ...h.deps, runCommand: run });

      const result = await client.extractText(file);

      expect(result).toMatchObject({
        status: "failed",
        error: {
          kind: "item",
          message: `${program} ran past its time limit of 300 seconds`,
        },
        outcome: { status: "failed", retryAfter: "2026-11-18T12:00:00.000Z" },
      });
      expect(client.skips()).toEqual([]);

      hang = false;
      const next = await h.deps.cache.writeBinaryFile({
        bytes: Buffer.from("%PDF-1.7 another fixture"),
        contentType: "application/pdf",
        extension: "pdf",
        origin: {
          kind: "download",
          url: "https://example.org/another.pdf",
          retrievedAt: "2026-11-17T12:00:00.000Z",
          httpStatus: 200,
        },
      });
      expect((await client.extractText(next)).status).toBe("succeeded");
    },
  );
});

describe("runCommand", () => {
  it("kills a program that runs past its time limit and says so", async () => {
    const stopped = runCommand("sleep", ["30"], { timeoutMs: 100 });
    await expect(stopped).rejects.toBeInstanceOf(ProgramRunFailure);
    await expect(stopped).rejects.toThrow(
      "sleep ran past its time limit of 0.1 seconds",
    );
  });

  it("returns what a program writes to standard error only when asked", async () => {
    const script = "process.stdout.write('out'); process.stderr.write('err');";
    expect(await runCommand(process.execPath, ["-e", script])).toBe("out");
    expect(
      await runCommand(process.execPath, ["-e", script], { stderr: true }),
    ).toBe("outerr");
  });

  it("a program that writes more output than is kept fails", async () => {
    const stopped = runCommand(process.execPath, [
      "-e",
      "process.stdout.write('x'.repeat(65 * 1024 * 1024));",
    ]);
    await expect(stopped).rejects.toBeInstanceOf(ProgramRunFailure);
    await expect(stopped).rejects.toThrow(/wrote more output than is kept/);
  });
});
