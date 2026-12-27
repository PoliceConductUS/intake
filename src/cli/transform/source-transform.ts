import { assertValidSourceId } from "./load-source-module.js";
import { Artifacts } from "../../shared/io/index.js";
import type {
  ArtifactsEnvelope,
  ImportArtifactKind,
} from "../../shared/io/index.js";
import type { Finding } from "../../shared/data-annotations.js";
import type { ServiceClients } from "../../shared/services/index.js";
import type { EmitRefItem } from "./emit-sink.js";
import type { readXlsx } from "./read-xlsx.js";
import type { InputAccounting } from "./accounting.js";

export type EmittedRecords = Record<
  string,
  {
    metadata?: // Without a selector, the record's own name names the row (ADR 0034).
    (
      | { action: "PATCH"; selector?: Record<string, unknown> }
      | { action?: undefined; selector?: undefined }
    ) & { defects?: Finding[] };
    spec: unknown;
  }
>;
export function recordOrigin(spec: Record<string, unknown>) {
  const namespace = spec.source_namespace;
  const name = spec.source_id;
  if (namespace == null && name == null) return undefined;
  if (
    typeof namespace !== "string" ||
    !namespace.trim() ||
    typeof name !== "string" ||
    !name.trim()
  )
    throw new Error(
      "Source namespace and source ID must be supplied together.",
    );
  assertValidSourceId(namespace);
  return { namespace, name };
}
export type SourceManifest = {
  artifacts: Array<{ kind: ImportArtifactKind; records: EmittedRecords }>;
  accounting: InputAccounting[];
};
/** A text that can name officers of the agencies given. */
export type PersonnelQuery = {
  /** The source's key of the record the text is in (design decision 19). */
  record: string;
  /**
   * The agencies to look in. A person is linked only when officers fit at one
   * of them and no other. With none, only a saved match is returned (design
   * decision 24).
   */
  agencyIds: readonly string[];
  /** Never blank. */
  text: string;
  /**
   * The record's date as the source has it, with whether it is the date a case
   * was `filed` or the date of an `event`; null when the record has none.
   */
  recordDate: { value: string; kind: "filed" | "event" } | null;
};
/**
 * What became of one person a text names: the officer's agency_personnel row, or why nobody is
 * linked. `name` is the person's name when it is known.
 */
export type PersonnelResult =
  | { agencyPersonnelId: string }
  | {
      reason: "no-officer" | "not-a-person" | "name-unknown" | "ai-not-reached";
      name?: string;
    };
// A resolved agency is a namespace-local source id (ADR 0023), which
// resolvePersonnel then takes among its agencyIds to scope the officer match.
export type ResolvedAgency = {
  agencyId: string;
};

/** The role of an officer on an arrest: the source's column, as a word. */
export type ArrestOfficerRole =
  "arresting" | "assisting" | "transporting" | "booking";

/** One officer in one role on one booking, as an arrest file gives it. */
export type ArrestOfficerEntry = {
  booking: string;
  role: ArrestOfficerRole;
  /** The badge as the source wrote it; empty when the entry has none. */
  badge: string;
  /** The name as the source wrote it; null when the entry has none. */
  name: string | null;
  /** The arrest date, `YYYY-MM-DD`. */
  date: string;
  /** How many rows of the file hold the entry. */
  cells: number;
  /** The TCOLE ID a person gave the entry in the placed file, or null. */
  tcolePublicGuid: string | null;
};

/** How an officer entry got its TCOLE ID. */
export type ArrestOfficerFill =
  "file" | "badge and name" | "badge alone" | "name alone" | "saved name match";

/** What became of one officer entry. */
export type ArrestOfficerLink = {
  /** The officer's TCOLE `PUBLIC_GUID`; null when the entry has none. */
  tcolePublicGuid: string | null;
  filledBy: ArrestOfficerFill | null;
  /**
   * The source's own ID of the agency_personnel row the link is on; null with
   * no TCOLE ID. It is the person's row that started last, unless a link of
   * this booking and role is loaded on another row of the same person: then
   * it is that row, so the loaded link is the run's link and nothing is added.
   */
  agencyPersonnelId: string | null;
  /**
   * The source's own ID of the person's agency_personnel row that started
   * last, which an arrest profile and the badge number are on; null with no
   * TCOLE ID.
   */
  currentAgencyPersonnelId: string | null;
};

export type ArrestOfficerLinks = {
  /** One for each entry, in order. */
  links: ArrestOfficerLink[];
  /**
   * The plain-case badge of each officer whose agency_personnel row has an
   * empty `badge_number`, by the source's own ID of the row.
   */
  badgeNumbers: { agencyPersonnelId: string; badgeNumber: string }[];
};

// An intake-owned resolver injected into a source's transform phase (ADR 0023). The
// source calls it with its own IDs and text; matching and minting happen inside,
// and it returns the source's own IDs: a canonical id never crosses the boundary.
export type TransformDataContext = {
  /**
   * The results for each query, in order: one for each person its text names,
   * and at least one. A source gives all its texts in one call, because AI is
   * asked about many at a time.
   */
  resolvePersonnel(
    queries: readonly PersonnelQuery[],
  ): Promise<PersonnelResult[][]>;
  /**
   * The source's own ID of the agency of a matched agency_personnel row,
   * read-only: it reads the recorded ID and writes no ledger record.
   * Optional: PSV needs it, so its mapping report names the linked row's own
   * agency (ruling P, owner, 2026-12-22), and CourtListener, so a left-out
   * record's finding names the agency of each linked officer (owner,
   * 2026-12-22). Its throws are the design's checks.
   */
  agencyOfPersonnel?(agencyPersonnelId: string): Promise<string>;
  /**
   * An opaque value for the person of a matched agency_personnel row, the
   * same for every row of one person, to tell whether two rows are one
   * person. It is never a canonical ID. Read-only: it writes no ledger record.
   * Optional: only submissions needs it, to stop when two entries link two
   * rows of one person (owner, 2026-12-22).
   */
  personOfPersonnel?(agencyPersonnelId: string): Promise<string>;
  /**
   * The text as the matcher compares it (`textKey`), so a source can tell
   * when two of its texts are one to the matcher without matching rules of
   * its own. Optional: only submissions needs it, to stop on two entries at
   * one agency with the same `textKey` (owner, 2026-12-22). That compare
   * replaced the exact-text compare of ruling 53.
   */
  textKey?(text: string): string;
  /**
   * Links the officers of an agency's arrests by TCOLE ID (ADR 0051;
   * `link-arrests-by-badge` decisions 1 to 3). An entry with a TCOLE ID is
   * linked to that person's agency_personnel row at the agency, the row that
   * started last; a TCOLE ID of nobody at the agency throws, naming the
   * booking, the role and the ID, before anything is saved. An entry with
   * none gets the TCOLE ID of its saved match, or is filled when its badge or
   * its name names one officer of the agency and the other names no other
   * officer; a filled match is saved and never worked out again.
   * `agency_personnel.badge_number` is never read to link. The source gives
   * every officer entry of the file in one call, because a badge is read from
   * all its cells. Optional: only an arrest source needs it.
   */
  linkArrestOfficers?(input: {
    agencyId: string;
    /** The number of bookings of the file. */
    bookings: number;
    entries: readonly ArrestOfficerEntry[];
  }): Promise<ArrestOfficerLinks>;
  // Resolve an agency name to an EXISTING agency's source id, or null (no unique
  // match). Optional: only sources that name agencies as free text need it.
  resolveAgency?(input: {
    agencyName: string;
    /** Two-letter code: only an agency in this state can match. */
    state?: string;
  }): Promise<ResolvedAgency | null>;
};

export type TransformDeps = {
  /** UTC clock supplied by the runner for date-sensitive sources. */
  validationDate?: Date;
  paths: string[];
  readXlsx: typeof readXlsx;
  state: string;
  emit: (kind: string, key: string, spec: unknown) => Promise<void>;
  env?: Record<string, string | undefined>;
  data?: TransformDataContext;
  logger?: { info: (message: string) => void };
};
export type SourceTransform = (deps: TransformDeps) => Promise<SourceManifest>;

// The optional acquire phase: a source downloads/scrapes its raw inputs into
// `sourceDir` (preserving the original format — html/csv/json, no transforms),
// so the `transform` (produce) phase can then read them. A source uses the network
// only here; in `transform` only intake does, to ask AI which persons a text names.
// The acquire context returns only the smallest set of fields a source needs
// today, and never a canonical id or foreign key (ADR 0023/0015): a source id
// stands in for the agency's identity, name and location context drive the
// source's own queries.
export type AcquireAgencyRecord = {
  agencyId: string;
  name: string;
  state: string;
  county: string | null;
  place: string | null;
  // The earliest start among all the agency's agency_personnel rows, current or
  // former: `start_date`, else the `start_date` value in `data_source_values`
  // when it is a full valid date; null when no row has one.
  earliestStart: string | null;
  // The agency's names in `agency_alternate_name`, sorted; empty when none.
  alternateNames: string[];
};

/** Another agency's names, for a source that compares agency names. */
export type AcquireAgencyNames = { name: string; alternateNames: string[] };

export type AcquireAgencyPage = {
  items: AcquireAgencyRecord[];
  nextCursor?: string;
};

// A standard search result the acquire data context returns for a reference: a
// human `label` to pick by, and the record's namespace-local `sourceId` — minted
// from its canonical id inside the data context (ADR 0023), so a canonical id
// never leaves. The source stores the sourceId; import resolves it back through
// the ledger.
export type AcquireSearchResult = { sourceId: string; label: string };

// A read-only facade over already-imported data an acquire may need to decide
// what to download (e.g. which agencies to search). Sources ask the facade;
// they never touch the database directly.
export type AcquireDataContext = {
  agencies(query: {
    states?: string[];
    selectedOn: string;
    cursor?: string;
    limit?: number;
  }): Promise<AcquireAgencyPage>;
  /**
   * Search already-imported records of `kind` for `query`, returning candidates a
   * human picks a reference from (ADR 0023/0031). Each candidate's `sourceId` is
   * namespace-local — minted from its canonical id via the ledger, except
   * LocationPath (not ledger-mapped), whose `path` is its source id. Optional so a
   * source that never resolves references need not implement it.
   */
  search?(kind: string, query: string): Promise<AcquireSearchResult[]>;
  /**
   * The stored name and alternate names of every agency in `state` other than
   * `agencyId` (the calling namespace's source id), whether or not it is
   * selected. Another agency with the same stored name stays in the list. It
   * returns no agency IDs.
   */
  agencyNamesInState(
    state: string,
    agencyId: string,
  ): Promise<AcquireAgencyNames[]>;
};

export type AcquireDeps = {
  sourceDir: string;
  /** Read-only inputs from the preceding interrupted/completed acquisitions. */
  previousSourceDirs?: readonly string[];
  state: string;
  env: Record<string, string | undefined>;
  data: AcquireDataContext;
  logger?: { info: (message: string) => void };
  /** The command's clients for outside services (ADR 0039). */
  clients: ServiceClients;
};
export type SourceAcquire = (deps: AcquireDeps) => Promise<void>;

export function buildArtifactsEnvelope(
  sourceId: string,
  digest: string,
  manifest: SourceManifest,
  refItems: EmitRefItem[] = [],
): ArtifactsEnvelope {
  return Artifacts.new({
    metadata: { name: `${sourceId}-${digest}`, namespace: sourceId },
    spec: {
      artifacts: [
        ...manifest.artifacts.map((artifact) => ({
          kind: artifact.kind,
          spec: { records: artifact.records },
        })),
        ...refItems,
      ],
    },
  }) as ArtifactsEnvelope;
}
