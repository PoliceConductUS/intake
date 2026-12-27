import { describe, expect, test } from "vitest";
import { z } from "zod";
import {
  arrestOfficerMatchRequest,
  matchRequest,
} from "../../../src/cli/transform/personnel-resolver.js";
import { callRequestFingerprint } from "../../../src/shared/io/CallResult.js";
import { typedInputFingerprint } from "../../../src/shared/io/fingerprint.js";
import { savedRequest } from "../../../src/shared/names/person-name-reader.js";
import { claudeCodeRequest } from "../../../src/shared/services/claude-code-client.js";
import {
  docketEntriesRequest,
  docketPartiesRequest,
  docketRequest,
  searchComplaintsRequest,
} from "../../../src/shared/services/courtlistener-client.js";
import { downloadRequest } from "../../../src/shared/services/download-client.js";
import { structuredAnswerRequest } from "../../../src/shared/services/inference-client.js";
import {
  pdfPageCountRequest,
  pdfPageTextRequest,
} from "../../../src/shared/services/pdf-text-client.js";

const SHA256 =
  "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";
const modelCall = {
  model: "claude-opus-5-5",
  prompt: "Summarize the complaint.",
  text: "The plaintiff alleges ...",
  inputName: "complaint-text",
  schema: z
    .object({ summary: z.string(), parties: z.array(z.string()) })
    .strict(),
  maxTokens: 4096,
  effort: "high" as const,
  runId: "run-1",
};

// A cache entry is found by the fingerprint of its request. A runtime, locale
// or SDK change that moves one of these would miss every saved entry, so each
// is pinned here (cache-call-results-and-files, design: risks).
describe("request fingerprints", () => {
  test("typedInputFingerprint of a known value", () => {
    expect(
      typedInputFingerprint({
        b: [1, "two", null, { z: true, a: false }],
        a: "é",
        Z: 1.5,
        _: { "a-b": 1, a_b: 2, aB: 3, ab: 4 },
      }),
    ).toBe("d05a1031a3c624ea1f285ed310d63d0bdc92610922451a30b583d812c0d9552a");
  });

  test.each([
    [
      "searchComplaintsRequest",
      searchComplaintsRequest({
        names: ["Example Police Department", "City of Example"],
        courts: ["txnd", "txed"],
        filedAfter: "2016-01-01",
      }),
      "ee0ef97768737d491e16c134ee51b59b919ac486c5690146d8ac1b2f24388e8e",
    ],
    [
      "docketRequest",
      docketRequest("4214664"),
      "fb604f1d93d8d773b9e2e20fb0777c17e54a6fa6ec868088c3feca17c10c2d1b",
    ],
    [
      "docketPartiesRequest",
      docketPartiesRequest("4214664"),
      "2137622c892c2011626244d763e2ea1bbe9773037159231c4d4ebb0ad22ef871",
    ],
    [
      "docketEntriesRequest",
      docketEntriesRequest("4214664"),
      "4645368dd3a6f9eec07d6b8286e5324e041598efb8bb5350806ededf801b6746",
    ],
    [
      "structuredAnswerRequest",
      structuredAnswerRequest(modelCall),
      "f761cc1643464de500bdac66c89bf996cf24bb03fa259976b141b03a577206e6",
    ],
    [
      "claudeCodeRequest",
      claudeCodeRequest(modelCall),
      "204ee778c625985787d1053cdb8fd3a942ba23abf2b36b5deb3eddd08eb077c9",
    ],
    [
      "downloadRequest",
      downloadRequest("https://example.org/files/complaint.pdf"),
      "a549d1cf683197a34681a6ccbfb5425abc2aeeb967b3a1a6f9dd99a9d66aaf4b",
    ],
    [
      "pdfPageCountRequest",
      pdfPageCountRequest(SHA256),
      "0c29f70308ac9649880216e03b5fdfb7282182a20d81658cb71dd34c8f04b879",
    ],
    [
      "pdfPageTextRequest",
      pdfPageTextRequest(SHA256, 3),
      "25f1c986432748788bb7fae81856f53cecf7734a275a9e95c35804ff135a9c08",
    ],
    [
      "savedRequest (a text's names)",
      savedRequest(SHA256),
      "2113ec81329c0b99d6f4f6c9dff49b5dfcfd990cc1a9aeb7b344ad1c0c31bd42",
    ],
    [
      "matchRequest (a saved officer match)",
      matchRequest("docket-4214664", "Officer John Q. Smith, Jr."),
      "9ad31b832b181048f7e5cc8aff810dd9341dd11945bdad565f77d0ed4755b4e8",
    ],
    [
      "arrestOfficerMatchRequest (a saved arrest officer match)",
      arrestOfficerMatchRequest("agency-1", "1257", "TORRES,ARTURO"),
      "b016eb35972fb21ab02ebf005c8bd7089d1ca863b1d123cd8662a84baab71c13",
    ],
    [
      "arrestOfficerMatchRequest (an entry with no name)",
      arrestOfficerMatchRequest("agency-1", "1257", null),
      "c5f687f04b79f60e4e8e1a9b081d53fa1e0e4ef0862913f1f15a28b292d605c1",
    ],
  ])("%s", (_name, request, fingerprint) => {
    expect(callRequestFingerprint(request)).toBe(fingerprint);
  });
});
