import {
  expandAgencyAbbreviations,
  normalizedAgencyName,
} from "../import/artifacts/case-normalization.js";
import { rowsFromResult, type DatabaseClient } from "../database/index.js";
import type { SourceNameToCanonicalIdLedger } from "../state/source-name-to-canonical-id/index.js";
import type {
  TransformDataContext,
  ResolvedAgencyLocation,
} from "./source-transform.js";
import {
  normalizeName,
  officerNameConfidence,
} from "../import/artifacts/name-similarity.js";

// Acceptance bars for a civil-case → agency_personnel match (ADR 0023). The
// agency is known exactly (scoped by its source id), so the personnel name is the
// only scored dimension and it is gated on the name confidence.
const NAME_FLOOR = 0.85;
// Two personnel in the agency whose confidences sit within this band — and whom
// the fuller-name variant (lower uncertainty) cannot separate — are an
// unresolvable tie: attach to neither rather than guess wrong.
const AMBIGUITY_BAND = 0.03;

// Stored names write "Sanger ISD Police Department" and "Harris County
// Constable Precinct 7"; sources also write "Independent School District",
// "Precinct 7 Constable" and "Constable Precinct No. 7's Office".
function storedAgencySpelling(normalized: string): string {
  return normalized
    .replace(/\bindependent school district\b/, "isd")
    .replace(
      /^(.+) county (?:constable precinct(?: no)? (\d+)|precinct (\d+) constable)(?: s)?(?: office)?$/,
      (_match, county: string, after?: string, before?: string) =>
        `${county} county constable precinct ${after ?? before}`,
    );
}

// An agency's address for a report's geocode fallback — only when every field is
// present (a partial address cannot anchor a point).
function agencyLocation(
  row: Record<string, unknown>,
): ResolvedAgencyLocation | undefined {
  const text = (value: unknown): string | undefined =>
    typeof value === "string" && value.trim() !== "" ? value : undefined;
  const address = text(row.address);
  const city = text(row.city);
  const state = text(row.state);
  const zipCode = text(row.zip_code);
  if (
    address === undefined ||
    city === undefined ||
    state === undefined ||
    zipCode === undefined
  ) {
    return undefined;
  }
  return { address, city, state, zipCode };
}

/**
 * The intake-owned resolver injected into a source's transform phase (ADR 0023). It
 * resolves a personnel name to a namespace-local source id — matching, gating, and
 * minting happen here, where the canonical id is known; only the source id
 * crosses back to the source.
 */

export function createTransformDataContext(
  client: DatabaseClient,
  ledger: SourceNameToCanonicalIdLedger,
  namespace: string,
): TransformDataContext {
  const rosterCache = new Map<string, Promise<Record<string, unknown>[]>>();
  const roster = (
    canonicalAgencyId: string,
  ): Promise<Record<string, unknown>[]> => {
    const cached = rosterCache.get(canonicalAgencyId);
    if (cached !== undefined) return cached;
    const loaded = client
      .query(
        `select row_to_json(o.*) as personnel, row_to_json(ao.*) as agency_personnel
         from agency_personnel ao
         join personnel o on o.id = ao.personnel_id
         where ao.agency_id = $1`,
        [canonicalAgencyId],
      )
      .then(rowsFromResult);
    rosterCache.set(canonicalAgencyId, loaded);
    return loaded;
  };

  return {
    async resolvePersonnel({ agencyId, personnelName, startedBy }) {
      // agencyId is the agency's namespace-local source id; resolve it to the
      // canonical agency the ordinary way. A source id with no agency is a broken
      // reference — fail loud (ADR 0023).
      const canonicalAgencyId = await ledger.read(
        namespace,
        "Agency",
        agencyId,
      );
      if (canonicalAgencyId === undefined) {
        throw new Error(
          `Agency source id ${agencyId} resolves to no canonical agency in ${namespace} (ADR 0023).`,
        );
      }
      const name = personnelName.trim();
      const tokens = normalizeName(name)
        .split(" ")
        .filter((token) => token.length >= 2);
      if (tokens.length === 0) return null;

      // Pre-filter the roster to personnel sharing a name token whose job had
      // started by the given date, then score.
      const candidates = (await roster(canonicalAgencyId)).filter((row) => {
        const job = (row.agency_personnel ?? {}) as Record<string, unknown>;
        if (
          startedBy !== undefined &&
          typeof job.start_date === "string" &&
          job.start_date > startedBy
        )
          return false;
        const personnel = (row.personnel ?? {}) as Record<string, unknown>;
        const haystack = `${normalizeName(String(personnel.first_name ?? ""))} ${normalizeName(String(personnel.last_name ?? ""))}`;
        return tokens.some((token) => haystack.includes(token));
      });
      const scored = candidates
        .map((row) => {
          const personnel = (row.personnel ?? {}) as Record<string, unknown>;
          const { confidence, uncertainty } = officerNameConfidence(
            name,
            personnel,
          );
          return {
            confidence,
            uncertainty,
            agencyPersonnel: (row.agency_personnel ?? {}) as Record<
              string,
              unknown
            >,
          };
        })
        // Rank by confidence, then lowest uncertainty (fullest matching form).
        .sort(
          (left, right) =>
            right.confidence - left.confidence ||
            left.uncertainty - right.uncertainty,
        );

      const best = scored[0];
      const second = scored[1];
      const ambiguous =
        best !== undefined &&
        second !== undefined &&
        second.confidence >= NAME_FLOOR &&
        best.confidence - second.confidence < AMBIGUITY_BAND &&
        best.uncertainty >= second.uncertainty;
      if (best === undefined || ambiguous || best.confidence < NAME_FLOOR) {
        return null;
      }

      // Mint (or reuse) the source id for the matched person-at-agency and hand
      // back only that — the canonical never crosses the boundary.
      const agencyPersonnelId = await ledger.sourceIdFor(
        namespace,
        "AgencyPersonnel",
        String(best.agencyPersonnel.id),
      );
      return { agencyPersonnelId };
    },

    async resolveAgency({ agencyName, state }) {
      // Match an agency by name, normalizing both sides (lowercase, non-alnum →
      // single space) so punctuation/casing never blocks a hit. A unique match
      // mints (or reuses) its source id (ADR 0023); anything else — no match or
      // more than one agency sharing the name — is null.
      const normalized = normalizedAgencyName(
        expandAgencyAbbreviations(agencyName),
      );
      if (normalized.length < 3) return null;
      // Stored names use either spelling, so look for both; alternate names
      // also hold the spelling the source uses.
      const spellings = [
        ...new Set([
          normalized,
          storedAgencySpelling(normalized),
          normalizedAgencyName(agencyName),
        ]),
      ];
      const rows = rowsFromResult(
        await client.query(
          `select id, address, city, state, zip_code
             from agency
            where ($2::text is null or state = $2)
              and (
                trim(regexp_replace(lower(name), '[^a-z0-9]+', ' ', 'g')) = any($1::text[])
                or exists (
                  select 1
                    from agency_alternate_name as alternate
                   where alternate.agency_id = agency.id
                     and trim(regexp_replace(lower(alternate.name), '[^a-z0-9]+', ' ', 'g')) = any($1::text[])
                )
              )`,
          [spellings, state ?? null],
        ),
      );
      if (rows.length !== 1) return null;
      const agencyId = await ledger.sourceIdFor(
        namespace,
        "Agency",
        String(rows[0].id),
      );
      return { agencyId, location: agencyLocation(rows[0]) };
    },
  };
}
