import { z } from "zod";
import { isRealDay } from "./names/agency-personnel-on-date.js";

// One rule, for the CourtListener acquire and for the complaint summary of
// `data generate`, of which documents in a `docket-entries` answer are
// complaints and which is the latest (courtlistener-agency-search decision 4).

const documentSchema = z.object({
  id: z.number().int().positive(),
  document_number: z.string(),
  attachment_number: z.number().int().nullish(),
  description: z.string().nullish(),
  is_available: z.boolean(),
  filepath_local: z.string().nullish(),
  sha1: z.string().nullish(),
  absolute_url: z.string(),
  plain_text: z.string().nullish(),
});
export type ComplaintDocument = z.infer<typeof documentSchema>;

export type Complaint = {
  doc: ComplaintDocument;
  /** The entry's `date_filed` when it is a calendar date, else null. */
  date: string | null;
  /** CourtListener has the document's text. */
  hasText: boolean;
};

// Each field the ranking reads is checked before ranking: a field of the
// wrong type is a changed shape, never a null or "[object Object]" (owner,
// 2026-12-22).
const entryShape = z
  .object({
    // An integer or a digit string. Blank text is a changed shape (owner,
    // 2026-12-22); any other non-digit text too (the design's reading of the 2026-12-22 zod rule).
    entry_number: z
      .union([z.number().int(), z.string().regex(/^\s*\d+\s*$/)])
      .nullish(),
    date_filed: z.string().nullish(),
    description: z.string().nullish(),
    recap_documents: z.array(
      z
        .object({
          attachment_number: z.number().int().nullish(),
          description: z.string().nullish(),
        })
        .passthrough(),
    ),
  })
  .passthrough();
// "Plaintiff", "Plaintiff's" or "Plaintiffs'", then an optional ordinal and
// any of amended, corrected or supplemental, then "complaint".
const COMPLAINT_NAME = String.raw`(?:Plaintiff(?:['’]s|s['’])?\s+)?(?:(?:first|second|third|fourth|fifth|\d+(?:st|nd|rd|th))\s+)?(?:(?:amended|corrected|supplemental)\s+)*complaint`;
const COMPLAINT_LABEL = new RegExp(String.raw`^${COMPLAINT_NAME}\b`, "i");
// The "Additional Page(s)" prefix predates this branch: main has it in
// `complaint-summary-resolvers.ts` (28f6ddd).
const COMPLAINT_ATTACHMENT_LABEL = new RegExp(
  String.raw`^(?:Additional Page\(s\)\s+)?${COMPLAINT_NAME}\s*$`,
  "i",
);
const EVENT_KEYS = [
  "docket",
  "date_filed",
  "time_filed",
  "recap_sequence_number",
];
const STUB_KEYS = [
  "document_number",
  "pacer_doc_id",
  "filepath_local",
  "sha1",
  "absolute_url",
];

function label(value: unknown): string {
  return String(value ?? "").trim();
}

/** The value when it is a real calendar date in `YYYY-MM-DD` form. */
export function calendarDate(value: unknown): string | undefined {
  return typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    isRealDay(value)
    ? value
    : undefined;
}

/** Text that is not blank after trimming spaces and line breaks. */
export function isComplaintText(value: unknown): boolean {
  return typeof value === "string" && value.trim() !== "";
}

/** An entry number as an integer; null when there is none. */
function entryNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "string" && /^\d+$/.test(value.trim()))
    return Number(value.trim());
  return null;
}

/**
 * The latest complaint whose text CourtListener has: the highest entry number
 * (an entry with no number after every numbered one), then a labelled
 * attachment before its main document, then the highest document ID. When no
 * complaint has text, the latest complaint without text by the same order.
 * Undefined when the entries have no complaint. Throws a ZodError when the
 * entries do not have the expected shape.
 */
export function latestComplaint(
  entries: Record<string, unknown>[],
): Complaint | undefined {
  const parsed = entries.map((raw) => {
    const entry: Record<string, unknown> = entryShape.parse(raw);
    return {
      entry,
      documents: entry.recap_documents as Record<string, unknown>[],
    };
  });
  const candidates = parsed.flatMap(({ entry, documents }) =>
    documents.flatMap((raw) => {
      const explicitAttachment =
        raw.attachment_number != null &&
        COMPLAINT_LABEL.test(label(entry.description)) &&
        COMPLAINT_ATTACHMENT_LABEL.test(label(raw.description));
      if (
        !explicitAttachment &&
        (raw.attachment_number != null ||
          ![raw.description, entry.description].some((value) =>
            COMPLAINT_LABEL.test(label(value)),
          ))
      )
        return [];
      // Some RECAP events keep an empty, unnumbered duplicate beside the
      // numbered complaint. Only a proven exact-event stub is left out.
      const isDuplicateStub =
        entryNumber(entry.entry_number) === null &&
        raw.attachment_number == null &&
        raw.is_available === false &&
        STUB_KEYS.every((key) => raw[key] == null || raw[key] === "") &&
        EVENT_KEYS.every(
          (key) => entry[key] != null && String(entry[key]).trim() !== "",
        ) &&
        parsed.some(
          ({ entry: other, documents: otherDocuments }) =>
            entryNumber(other.entry_number) !== null &&
            EVENT_KEYS.every((key) => other[key] === entry[key]) &&
            otherDocuments.some(
              (otherDoc) =>
                otherDoc.attachment_number == null &&
                [otherDoc.description, other.description].some((value) =>
                  COMPLAINT_LABEL.test(label(value)),
                ),
            ),
        );
      if (isDuplicateStub) return [];
      // Every complaint is checked in full: one of the wrong shape makes the
      // answer unreadable, chosen or not (courtlistener-agency-search,
      // "Docket entries that cannot be read").
      const doc = documentSchema.parse(raw);
      return [
        {
          doc,
          id: doc.id,
          date: calendarDate(entry.date_filed) ?? null,
          hasText: isComplaintText(doc.plain_text),
          number: entryNumber(entry.entry_number),
          explicitAttachment,
        },
      ];
    }),
  );
  const [latest] = candidates.sort(
    (a, b) =>
      Number(b.hasText) - Number(a.hasText) ||
      compareNumbers(a.number, b.number) ||
      Number(b.explicitAttachment) - Number(a.explicitAttachment) ||
      b.id - a.id,
  );
  return latest === undefined
    ? undefined
    : {
        doc: latest.doc,
        date: latest.date,
        hasText: latest.hasText,
      };
}

/** Higher numbers first; no number after every number. */
function compareNumbers(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}
