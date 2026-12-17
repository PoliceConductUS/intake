import { z } from "zod";

const nonBlank = z.string().trim().min(1);

// A label a source sets on a record it writes (source-set-labels): text is
// shown to readers, tone is warning (the only tone), explanation_id names the
// licensing authority explanation the label links to. The source writes
// explanation_id as the explanation's source name; the import resolves it to
// the canonical id. Matches public.labels_valid.
export const Label = z
  .object({
    text: nonBlank,
    tone: z.literal("warning"),
    explanation_id: nonBlank.optional(),
  })
  .strict();
export type Label = z.infer<typeof Label>;

export const Labels = z.array(Label);

// A law or rule an explanation rests on, with its official https:// page.
// Matches public.citations_valid.
export const Citation = z
  .object({
    citation: nonBlank,
    url: z.string().regex(/^https:\/\/.+/, "url must start with https://"),
  })
  .strict();
export type Citation = z.infer<typeof Citation>;

export const Citations = z.array(Citation).min(1);

const DAY_MS = 24 * 60 * 60 * 1000;
const dayCount = new Intl.NumberFormat("en-US");

// Days a source allows between an assignment's start and the grant of its entry
// license before the assignment is labeled.
export const WAIT_LABEL_DAYS = 30;

/**
 * The label a source sets on an assignment that started more than
 * WAIT_LABEL_DAYS days before its entry license was granted, linked to the
 * source's explanation of working before licensing; otherwise none. Dates are
 * ISO calendar dates (YYYY-MM-DD).
 */
export function waitLabels(
  startDate: string | null | undefined,
  licenseGranted: string | null | undefined,
  explanationId: string,
): Label[] {
  if (!startDate || !licenseGranted) return [];
  const days = Math.round(
    (Date.parse(`${licenseGranted}T00:00:00Z`) -
      Date.parse(`${startDate}T00:00:00Z`)) /
      DAY_MS,
  );
  if (!(days > WAIT_LABEL_DAYS)) return [];
  return [
    {
      text: `Started ${dayCount.format(days)} days before license granted`,
      tone: "warning",
      explanation_id: explanationId,
    },
  ];
}
