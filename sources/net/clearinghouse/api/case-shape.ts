import { z } from "zod";

// The shape of every Clearinghouse field intake reads. The acquire checks each
// answer against it, so a changed shape fails that agency's search; the
// transform reads its files through it, so a wrong type there means the
// acquire's check was bypassed (owner, 2026-12-22: response shapes are
// validated with zod; a changed shape never fails silently). A field that is
// missing or null holds no data; a field of another type is a changed shape.

/** One docket of a case, from cases/<id>/dockets/. */
export const docketShape = z
  .object({
    court: z.string().nullish(),
    is_main_docket: z.boolean().nullish(),
    docket_number_manual: z.string().nullish(),
    recap_docket_number: z.string().nullish(),
  })
  .passthrough();

/** One defendant of a case. */
export const defendantShape = z
  .object({
    name: z.string().nullish(),
    institution: z.string().nullish(),
    institution_city: z.string().nullish(),
    institution_county: z.string().nullish(),
  })
  .passthrough();

/** One case of a search page, before its dockets are added. */
export const searchCaseShape = z
  .object({
    id: z.union([z.string(), z.number()]).nullish(),
    name: z.string().nullish(),
    court: z.string().nullish(),
    filing_date: z.string().nullish(),
    filing_year: z.number().nullish(),
    terminating_date: z.string().nullish(),
    summary: z.string().nullish(),
    summary_short: z.string().nullish(),
    prevailing_party: z.string().nullish(),
    clearinghouse_link: z.string().nullish(),
    case_defendants: z.array(defendantShape).nullish(),
  })
  .passthrough();

/** One case as the acquire writes it: the search fields plus its dockets. */
export const caseShape = searchCaseShape.extend({
  dockets: z.array(docketShape).nullish(),
});

export type Case = z.infer<typeof caseShape>;
export type Defendant = z.infer<typeof defendantShape>;
export type Docket = z.infer<typeof docketShape>;
