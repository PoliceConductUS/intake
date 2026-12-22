import { z } from "zod";
import { describe, expect, test } from "vitest";
import {
  calendarDate,
  isComplaintText,
  latestComplaint,
} from "../../src/shared/courtlistener-complaint.js";

const doc = {
  id: 123,
  document_number: "1",
  attachment_number: null,
  description: "",
  is_available: true,
  filepath_local: "recap/example.pdf",
  sha1: "a".repeat(40),
  absolute_url: "/docket/12/1/doe-v-city/",
  plain_text: "",
};
const TEXT = "The plaintiff sues the Irving Police Department.";

function entry(
  number: number | null,
  description: string,
  documents: Record<string, unknown>[],
  date: string | null = "2025-01-01",
) {
  return {
    entry_number: number,
    date_filed: date,
    description,
    recap_documents: documents.map((document) => ({ ...doc, ...document })),
  };
}

const pickedId = (entries: Record<string, unknown>[]) =>
  latestComplaint(entries)?.doc.id;

describe("which documents are complaints", () => {
  test.each([
    "COMPLAINT WITH JURY DEMAND against City of Irving",
    "Complaint - Prisoner Civil Rights",
    "Plaintiff's FIRST AMENDED COMPLAINT against Stephanie Barnes",
    "Plaintiffs' Second Amended Complaint",
    "Plaintiff Amended Complaint",
    "Corrected Complaint",
    "2nd AMENDED COMPLAINT",
  ])("%s counts, as the entry's or the document's description", (label) => {
    expect(pickedId([entry(1, label, [{ plain_text: TEXT }])])).toBe(123);
    expect(
      pickedId([entry(1, "", [{ description: label, plain_text: TEXT }])]),
    ).toBe(123);
  });

  test.each([
    "ANSWER to 1 Complaint with Jury Demand",
    "ANSWER to Complaint",
    "MOTION to Amend Complaint",
    "Amended Answer",
    "Plaintiffs Amended Complaint",
  ])("%s does not count", (label) => {
    expect(
      latestComplaint([
        entry(1, label, [{ description: label, plain_text: TEXT }]),
      ]),
    ).toBeUndefined();
  });

  test("an attachment Exhibit A-First Amended Complaint does not count", () => {
    expect(
      latestComplaint([
        entry(7, "MOTION for Leave to File", [
          { description: "Motion" },
          {
            id: 124,
            attachment_number: 1,
            description: "Exhibit A-First Amended Complaint",
            plain_text: TEXT,
          },
        ]),
      ]),
    ).toBeUndefined();
  });

  test("a labelled attachment of a complaint entry is picked over its main document", () => {
    expect(
      pickedId([
        entry(7, "AMENDED COMPLAINT filed by Plaintiff", [
          { id: 200, description: "Amended Document", plain_text: TEXT },
          {
            id: 202,
            attachment_number: 1,
            description: "Plaintiff's First Amended Complaint",
            plain_text: TEXT,
          },
        ]),
      ]),
    ).toBe(202);
  });

  test('a "Plaintiffs\' First Amended Complaint" attachment is picked', () => {
    expect(
      pickedId([
        entry(7, "AMENDED COMPLAINT filed by Plaintiffs", [
          { id: 200, description: "Amended Document", plain_text: TEXT },
          {
            id: 202,
            attachment_number: 1,
            description: "Plaintiffs' First Amended Complaint",
            plain_text: TEXT,
          },
        ]),
      ]),
    ).toBe(202);
  });

  test('a "Plaintiffs Amended Complaint" attachment is not picked', () => {
    expect(
      pickedId([
        entry(7, "AMENDED COMPLAINT filed by Plaintiffs", [
          { id: 200, description: "Amended Document", plain_text: TEXT },
          {
            id: 202,
            attachment_number: 1,
            description: "Plaintiffs Amended Complaint",
            plain_text: TEXT,
          },
        ]),
      ]),
    ).toBe(200);
  });
});

describe("the latest complaint", () => {
  test("a malformed complaint that is not chosen makes the answer unreadable", () => {
    expect(() =>
      latestComplaint([
        entry(14, "AMENDED COMPLAINT", [{ id: 2, plain_text: TEXT }]),
        entry(1, "COMPLAINT", [{ id: 1, document_number: null }]),
      ]),
    ).toThrow(z.ZodError);
  });

  test("a malformed chosen complaint makes the answer unreadable", () => {
    expect(() =>
      latestComplaint([
        entry(14, "AMENDED COMPLAINT", [
          { id: 2, plain_text: TEXT, document_number: null },
        ]),
      ]),
    ).toThrow(z.ZodError);
  });

  test("the one in entry 14 is used over entry 12, compared as integers", () => {
    expect(
      pickedId([
        entry(14, "AMENDED COMPLAINT", [{ id: 2, plain_text: TEXT }]),
        entry(12, "COMPLAINT", [{ id: 9, plain_text: TEXT }]),
        entry(9, "COMPLAINT", [{ id: 10, plain_text: TEXT }]),
      ]),
    ).toBe(2);
  });

  test("a newer complaint with blank text gives way to the original that has text", () => {
    const picked = latestComplaint([
      entry(1, "COMPLAINT", [{ id: 1, plain_text: TEXT }]),
      entry(5, "AMENDED COMPLAINT", [{ id: 5, plain_text: " \n\t " }]),
    ]);
    expect(picked).toMatchObject({ doc: { id: 1 }, hasText: true });
  });

  test("with no complaint text, the latest complaint without text is given", () => {
    expect(
      latestComplaint([
        entry(1, "COMPLAINT", [{ id: 1 }]),
        entry(5, "AMENDED COMPLAINT", [{ id: 5, plain_text: null }]),
      ]),
    ).toMatchObject({ doc: { id: 5 }, hasText: false });
  });

  test("two complaints with the same number: the higher document ID", () => {
    expect(
      pickedId([
        entry(3, "COMPLAINT", [{ id: 30, plain_text: TEXT }]),
        entry(3, "COMPLAINT", [{ id: 31, plain_text: TEXT }]),
      ]),
    ).toBe(31);
  });

  test("an entry with no number comes after every numbered one and does not stop the pick", () => {
    expect(
      pickedId([
        entry(null, "AMENDED COMPLAINT", [{ id: 99, plain_text: TEXT }]),
        entry(1, "COMPLAINT", [{ id: 1, plain_text: TEXT }]),
      ]),
    ).toBe(1);
    expect(
      pickedId([
        entry(null, "AMENDED COMPLAINT", [{ id: 99, plain_text: TEXT }]),
        entry(1, "COMPLAINT", [{ id: 1 }]),
      ]),
    ).toBe(99);
  });

  test("an amended complaint is known by its entry despite a generic document label", () => {
    expect(
      pickedId([
        entry(1, "COMPLAINT", [{ plain_text: TEXT }]),
        entry(12, "FIRST AMENDED COMPLAINT by Plaintiff", [
          {
            id: 124,
            document_number: "12",
            description: "Amended Document (NOT Motion)",
            plain_text: TEXT,
          },
        ]),
      ]),
    ).toBe(124);
  });

  test('an attachment labelled "Additional Page(s)" and a complaint name is picked, not the generic main document or a parties list', () => {
    expect(
      pickedId([
        entry(7, "AMENDED COMPLAINT filed by Plaintiff", [
          {
            id: 200,
            description: "Amended Document (NOT Motion)",
            plain_text: TEXT,
          },
          {
            id: 201,
            attachment_number: 2,
            description:
              "Additional Page(s) Plaintiff's First Amended Complaint - Parties to Suit",
            plain_text: TEXT,
          },
          {
            id: 202,
            attachment_number: 1,
            description:
              "Additional Page(s) Plaintiff's First Amended Complaint",
            plain_text: TEXT,
          },
        ]),
      ]),
    ).toBe(202);
  });

  test("an exhibit attachment does not take the complaint entry's label", () => {
    expect(
      latestComplaint([
        entry(7, "COMPLAINT", [
          { attachment_number: 1, description: "Exhibit A", plain_text: TEXT },
        ]),
      ]),
    ).toBeUndefined();
  });

  test("a proposed amended complaint attached to a motion for leave is not picked", () => {
    expect(
      pickedId([
        entry(1, "COMPLAINT", [{ plain_text: TEXT }]),
        entry(7, "MOTION for Leave to File Amended Complaint", [
          {
            id: 202,
            attachment_number: 1,
            description: "Amended Complaint",
            plain_text: TEXT,
          },
        ]),
      ]),
    ).toBe(123);
  });

  test("a blank document number is a complaint all the same", () => {
    expect(
      latestComplaint([
        entry(1, "COMPLAINT", [{ document_number: "", plain_text: TEXT }]),
      ]),
    ).toMatchObject({ doc: { id: 123, document_number: "" } });
  });

  test("a complaint entry with no date, or a date that is not a calendar date, has the date null", () => {
    for (const date of [null, "", "2023-02-30", "soon"])
      expect(
        latestComplaint([entry(1, "COMPLAINT", [{ plain_text: TEXT }], date)]),
      ).toMatchObject({ doc: { id: 123 }, date: null });
    expect(
      latestComplaint([entry(1, "COMPLAINT", [{ plain_text: TEXT }])]),
    ).toMatchObject({ date: "2025-01-01" });
  });

  test.each([
    ["entry_number", { entry_number: 1.5 }],
    ["entry_number", { entry_number: true }],
    ["entry_number", { entry_number: { n: 1 } }],
    ["date_filed", { date_filed: 20250101 }],
    ["description", { description: { text: "COMPLAINT" } }],
  ])(
    "an entry whose %s has the wrong type throws a ZodError (owner, 2026-12-22)",
    (_field, change) => {
      expect(() =>
        latestComplaint([
          { ...entry(1, "COMPLAINT", [{ plain_text: TEXT }]), ...change },
        ]),
      ).toThrow(z.ZodError);
    },
  );

  test.each([
    ["attachment_number", { attachment_number: "1" }],
    ["description", { description: 7 }],
  ])(
    "a document whose %s has the wrong type throws a ZodError (owner, 2026-12-22)",
    (_field, change) => {
      expect(() =>
        latestComplaint([
          entry(1, "COMPLAINT", [{ plain_text: TEXT, ...change }]),
        ]),
      ).toThrow(z.ZodError);
    },
  );

  test("entries without the expected shape throw a ZodError", () => {
    expect(() =>
      latestComplaint([{ entry_number: 1, description: "COMPLAINT" }]),
    ).toThrow(/expected array/);
  });

  const complaintEvent = {
    docket: 12,
    date_filed: "2025-01-01",
    time_filed: "16:07:05",
    recap_sequence_number: "2025-01-01.001",
  };
  const duplicateStub = {
    ...complaintEvent,
    entry_number: null,
    description: "",
    recap_documents: [
      {
        ...doc,
        id: 124,
        description: "COMPLAINT",
        document_number: "",
        is_available: false,
        filepath_local: null,
        sha1: "",
        absolute_url: "",
        pacer_doc_id: "",
        plain_text: TEXT,
      },
    ],
  };
  const numbered = {
    ...complaintEvent,
    entry_number: 1,
    description: "COMPLAINT",
    recap_documents: [{ ...doc, plain_text: TEXT }],
  };

  test("a duplicate stub of the numbered complaint's own event is not counted", () => {
    expect(pickedId([duplicateStub])).toBe(124);
    expect(
      pickedId([duplicateStub, { ...numbered, recap_documents: [doc] }]),
    ).toBe(123);
  });

  test.each([[""], ["abc"], [" "]])(
    "an entry number %j that is not digits is a changed shape and throws a ZodError (owner, 2026-12-22)",
    (entryNumber) => {
      expect(() =>
        pickedId([
          { ...duplicateStub, entry_number: entryNumber },
          { ...numbered, recap_documents: [doc] },
        ]),
      ).toThrow(z.ZodError);
    },
  );

  test("an entry number that is a digit string is read as that number", () => {
    expect(
      pickedId([
        {
          ...numbered,
          entry_number: "2",
          recap_documents: [{ ...doc, id: 9, plain_text: TEXT }],
        },
        { ...numbered, recap_documents: [{ ...doc, plain_text: TEXT }] },
      ]),
    ).toBe(9);
  });

  test.each([
    { time_filed: "16:08:05" },
    { docket: 13 },
    { date_filed: "2025-01-02" },
    { recap_sequence_number: "2025-01-01.002" },
    { time_filed: "" },
  ])(
    "a stub with a distinct or incomplete event identity %j is an unnumbered complaint",
    (change) => {
      expect(
        pickedId([
          { ...duplicateStub, ...change },
          { ...numbered, recap_documents: [doc] },
        ]),
      ).toBe(124);
    },
  );
});

describe("helpers", () => {
  test("calendarDate accepts only a real YYYY-MM-DD date", () => {
    expect(calendarDate("2024-02-29")).toBe("2024-02-29");
    for (const value of ["2023-02-30", "2023-13-01", "2023-1-01", "", null, 5])
      expect(calendarDate(value)).toBeUndefined();
  });

  test("text that is blank after trimming spaces and line breaks is no text", () => {
    expect(isComplaintText(" \r\n ")).toBe(false);
    expect(isComplaintText(null)).toBe(false);
    expect(isComplaintText(TEXT)).toBe(true);
  });
});
