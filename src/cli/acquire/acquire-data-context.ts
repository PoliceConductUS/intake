import { z } from "zod";
import { rowsFromResult, type DatabaseClient } from "../database/index.js";
import type {
  AcquireAgencyPage,
  AcquireDataContext,
  AcquireSearchResult,
} from "../transform/source-transform.js";
import type { SourceNameToCanonicalIdLedger } from "../state/source-name-to-canonical-id/index.js";
import { zodProblems } from "../../shared/zod-problems.js";

const DEFAULT_LIMIT = 100;
// An agency_personnel row's start: `start_date`, else the `start_date` value in
// `data_source_values` when it is a full valid date (shared-officer-matching
// decision 2).
const AGENCY_PERSONNEL_START = `coalesce(
  ap.start_date,
  case
    when ap.data_source_values -> 'start_date' ->> 'effective_value' ~ '^\\d{4}-\\d{2}-\\d{2}$'
     and pg_input_is_valid(ap.data_source_values -> 'start_date' ->> 'effective_value', 'date')
      then (ap.data_source_values -> 'start_date' ->> 'effective_value')::date
  end
)`;
const SEARCH_LIMIT = 20;

const alternateNames = z.array(z.string());
const agencyInState = z.object({
  id: z.string(),
  name: z.string(),
  alternate_names: alternateNames,
});

const selectedAgencyPage = z.object({
  id: z.string(),
  name: z.string(),
  state: z.string(),
  county: z.string().nullable(),
  place: z.string().nullable(),
  officer_count: z.number(),
  earliest_start: z.string().nullable(),
  alternate_names: alternateNames,
});
const selectedAgencyId = z.object({ id: z.string() });

/** The row read by the schema; a row that does not fit stops the run. */
function readRow<T>(schema: z.ZodType<T>, value: unknown, about: string): T {
  const read = schema.safeParse(value);
  if (!read.success)
    throw new Error(`Cannot read ${about}: ${zodProblems(read.error)}`, {
      cause: read.error,
    });
  return read.data;
}

// The cursor holds the last agency's officer count and its source ID in the
// calling namespace, never its canonical ID (owner, 2026-12-22).
function encodeCursor(officerCount: number, id: string): string {
  return Buffer.from(`${officerCount}:${id}`, "utf8").toString("base64");
}

function decodeCursor(cursor: string): { officerCount: number; id: string } {
  const decoded = Buffer.from(cursor, "base64").toString("utf8");
  const parts = /^(\d+):(.+)$/s.exec(decoded);
  const officerCount = parts?.[1];
  const id = parts?.[2];
  // The count is compared as a Postgres int4.
  if (
    officerCount === undefined ||
    id === undefined ||
    Number(officerCount) > 2_147_483_647
  )
    throw new Error(
      `Cannot read the cursor ${JSON.stringify(cursor)}: it is not an officer count and an agency id.`,
    );
  return { officerCount: Number(officerCount), id };
}

/**
 * Agencies selected for the run date (public.selected_agency), ordered by
 * officer count (largest first), with their location context from
 * location_path, keyset-paginated on (officer_count desc, id desc). The
 * selected ids are read once per date and sent with the query of each page. Each
 * agency's canonical id is exchanged for the calling namespace's own source id
 * (ADR 0023) so the acquire never sees a canonical id or foreign key.
 */
export function createAcquireDataContext(
  client: DatabaseClient,
  ledger: SourceNameToCanonicalIdLedger,
  namespace: string,
): AcquireDataContext {
  const namesByState = new Map<
    string,
    Promise<{ id: string; name: string; alternateNames: string[] }[]>
  >();
  // The ids of public.selected_agency for each date, read once per date, and
  // again after a failed read.
  const selectedByDate = new Map<string, Promise<string[]>>();
  function selectedIds(selectedOn: string): Promise<string[]> {
    const cached = selectedByDate.get(selectedOn);
    if (cached !== undefined) return cached;
    const ids: Promise<string[]> = client
      .query(`select id from public.selected_agency($1::date)`, [selectedOn])
      .then((result) =>
        rowsFromResult(result).map(
          (row) =>
            readRow(selectedAgencyId, row, `a selected agency on ${selectedOn}`)
              .id,
        ),
      )
      .catch((error: unknown) => {
        selectedByDate.delete(selectedOn);
        throw error;
      });
    selectedByDate.set(selectedOn, ids);
    return ids;
  }
  return {
    async agencies({
      states,
      selectedOn,
      cursor,
      limit,
    }): Promise<AcquireAgencyPage> {
      const pageSize = Math.max(1, limit ?? DEFAULT_LIMIT);
      const params: unknown[] = [
        states !== undefined && states.length > 0 ? states : null,
        await selectedIds(selectedOn),
      ];
      let afterCursor = "";
      if (cursor !== undefined && cursor !== "") {
        const { officerCount, id: sourceId } = decodeCursor(cursor);
        const id = await ledger.read(namespace, "Agency", sourceId);
        if (id === undefined)
          throw new Error(
            `The cursor names the agency source ID ${JSON.stringify(sourceId)}, which has no agency in ${namespace}.`,
          );
        params.push(officerCount, id);
        afterCursor =
          "and (coalesce(people.officer_count, 0), a.id) < ($3::int, $4::text)";
      }
      params.push(pageSize + 1);
      const limitParam = `$${params.length}`;

      const rows = rowsFromResult(
        await client.query(
          `select a.id as id, a.name as name, a.state as state,
                  parent.display_name as county, lp.display_name as place,
                  coalesce(people.officer_count, 0) as officer_count,
                  to_char(people.earliest_start, 'YYYY-MM-DD') as earliest_start,
                  (select coalesce(array_agg(an.name order by an.name), '{}')
                     from agency_alternate_name an
                    where an.agency_id = a.id) as alternate_names
           from agency a
           left join location_path lp on lp.location_path_id = a.location_path_id
           left join location_path parent
             on parent.location_path_id = lp.parent_location_path_id
           left join (
             -- Each agency's people, reduced to one narrow row per agency
             -- before the join, so the wide agency_personnel rows are never
             -- sorted.
             select ap.agency_id,
                    count(ap.id)::int as officer_count,
                    min(${AGENCY_PERSONNEL_START}) as earliest_start
               from agency_personnel ap
              where ap.agency_id = any($2::text[])
              group by ap.agency_id
           ) people on people.agency_id = a.id
           where a.id = any($2::text[])
             and ($1::text[] is null or a.state = any($1))
           ${afterCursor}
           order by officer_count desc, a.id desc
           limit ${limitParam}`,
          params,
        ),
      );

      const hasMore = rows.length > pageSize;
      // The error label takes the id from the row as the database gave it,
      // because it is the row that failed to read.
      const page = rows
        .slice(0, pageSize)
        .map((row) =>
          readRow(selectedAgencyPage, row, `agency ${String(row.id)}`),
        );
      const items = await Promise.all(
        page.map(async (read) => ({
          agencyId: await ledger.sourceIdFor(namespace, "Agency", read.id),
          name: read.name,
          state: read.state,
          county: read.county,
          place: read.place,
          earliestStart: read.earliest_start,
          alternateNames: read.alternate_names,
        })),
      );
      const last = page.at(-1);
      const lastItem = items.at(-1);
      return {
        items,
        nextCursor:
          hasMore && last !== undefined && lastItem !== undefined
            ? encodeCursor(last.officer_count, lastItem.agencyId)
            : undefined,
      };
    },

    async agencyNamesInState(state, agencyId) {
      const id = await ledger.read(namespace, "Agency", agencyId);
      if (id === undefined)
        throw new Error(
          `Agency source id ${agencyId} in ${namespace} has no canonical id in the ledger.`,
        );
      // A state's agencies are read once, and again after a failed read; each
      // call leaves out its own agency by database ID, so a same-named agency
      // stays.
      let inState = namesByState.get(state);
      if (inState === undefined) {
        inState = client
          .query(
            `select a.id as id, a.name as name,
                    (select coalesce(array_agg(an.name order by an.name), '{}')
                       from agency_alternate_name an
                      where an.agency_id = a.id) as alternate_names
               from agency a
              where a.state = $1
              order by a.id`,
            [state],
          )
          .then((result) =>
            rowsFromResult(result).map((row) => {
              const read = readRow(
                agencyInState,
                row,
                `agency ${String(row.id)} in ${state}`,
              );
              return {
                id: read.id,
                name: read.name,
                alternateNames: read.alternate_names,
              };
            }),
          )
          .catch((error: unknown) => {
            namesByState.delete(state);
            throw error;
          });
        namesByState.set(state, inState);
      }
      return (await inState)
        .filter((agency) => agency.id !== id)
        .map(({ name, alternateNames }) => ({ name, alternateNames }));
    },

    async search(kind, query): Promise<AcquireSearchResult[]> {
      const like = `%${query.trim()}%`;
      // LocationPath is not ledger-mapped: its `path` IS the reference the import
      // resolves by (ADR 0031). Every other kind exchanges its canonical id for a
      // namespace-local source id via the ledger, so no canonical id leaves.
      if (kind === "LocationPath") {
        return rowsFromResult(
          await client.query(
            `select path, display_name, level from location_path
              where display_name ilike $1 or path ilike $1
              order by level, path limit ${SEARCH_LIMIT}`,
            [like],
          ),
        ).map((row) => ({
          sourceId: String(row.path),
          label: `${String(row.display_name)} — ${String(row.path)} [${String(row.level)}]`,
        }));
      }
      if (kind === "Agency") {
        return Promise.all(
          rowsFromResult(
            await client.query(
              `select id, name, state from agency where name ilike $1
                order by name limit ${SEARCH_LIMIT}`,
              [like],
            ),
          ).map(async (row) => ({
            sourceId: await ledger.sourceIdFor(
              namespace,
              "Agency",
              String(row.id),
            ),
            label: `${String(row.name)}, ${String(row.state)}`,
          })),
        );
      }
      if (kind === "AgencyPersonnel") {
        return Promise.all(
          rowsFromResult(
            await client.query(
              `select ap.id as id, p.first_name as first_name, p.last_name as last_name,
                      a.name as agency, a.state as state, ap.badge_number as badge_number
                 from agency_personnel ap
                 join personnel p on p.id = ap.personnel_id
                 join agency a on a.id = ap.agency_id
                where (p.first_name || ' ' || p.last_name) ilike $1
                   or p.last_name ilike $1
                order by p.last_name, p.first_name limit ${SEARCH_LIMIT}`,
              [like],
            ),
          ).map(async (row) => {
            const badge = String(row.badge_number ?? "").trim();
            return {
              sourceId: await ledger.sourceIdFor(
                namespace,
                "AgencyPersonnel",
                String(row.id),
              ),
              label: `${String(row.first_name)} ${String(row.last_name)} — ${String(row.agency)}, ${String(row.state)}${badge === "" ? "" : ` (#${badge})`}`,
            };
          }),
        );
      }
      if (kind === "Review") {
        // Review is natural-key, not ledger-mapped (ADR 0028/0030): its `id` IS the
        // reference the import resolves by — like CivilCase and LocationPath.
        return rowsFromResult(
          await client.query(
            `select id, title, city, state from reviews
              where title ilike $1
              order by title limit ${SEARCH_LIMIT}`,
            [like],
          ),
        ).map((row) => {
          const place = [
            String(row.city ?? "").trim(),
            String(row.state ?? "").trim(),
          ]
            .filter((part) => part !== "")
            .join(", ");
          return {
            sourceId: String(row.id),
            label: `${String(row.title)}${place === "" ? "" : ` — ${place}`}`,
          };
        });
      }
      if (kind === "CivilCase") {
        // CivilCase is natural-key, not ledger-mapped (ADR 0028): its `id` (court:
        // docket) IS the reference the import resolves by — like LocationPath's path.
        return rowsFromResult(
          await client.query(
            `select id, title, cause_number, court from civil_cases
              where title ilike $1 or cause_number ilike $1
              order by filed_date desc nulls last limit ${SEARCH_LIMIT}`,
            [like],
          ),
        ).map((row) => {
          const court = String(row.court ?? "").trim();
          return {
            sourceId: String(row.id),
            label: `${String(row.title)} — ${String(row.cause_number)}${court === "" ? "" : ` [${court}]`}`,
          };
        });
      }
      throw new Error(
        `AcquireDataContext.search does not support kind ${kind} yet.`,
      );
    },
  };
}
