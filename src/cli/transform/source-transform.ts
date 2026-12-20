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
    metadata?: (
      | { action: "PATCH"; selector: Record<string, unknown> }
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
export type ResolvedPersonnel = { agencyPersonnelId: string };
// An existing agency's own address, carried so a report with a too-vague incident
// location can anchor to its resolved officer's agency (ADR 0030). Geocoding this
// address hits the same cached point the agency already resolved to; the importer
// re-geocodes the address (it ignores raw coordinates), so only these fields are
// needed.
export type ResolvedAgencyLocation = {
  address: string;
  city: string;
  state: string;
  zipCode: string;
};
// A resolved agency is a namespace-local source id (ADR 0023), which
// resolvePersonnel then takes as its agencyId to scope the officer match, plus
// the agency's location when it is fully populated (a geocode fallback).
export type ResolvedAgency = {
  agencyId: string;
  location?: ResolvedAgencyLocation;
};

// An intake-owned resolver injected into a source's transform phase (ADR 0023). The
// source calls it with source ids only; match, gate, and mint happen inside, and
// it returns a namespace-local personnel source id or null — a canonical id never
// crosses the boundary.
export type TransformDataContext = {
  resolvePersonnel(input: {
    agencyId: string;
    personnelName: string;
    /** YYYY-MM-DD: a job at the agency that started after this date cannot match. */
    startedBy?: string;
  }): Promise<ResolvedPersonnel | null>;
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
// so the deterministic `transform` (produce) phase can then read them. Network and
// non-determinism live here, never in `transform`.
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
  // The earliest start_date among the agency's Current agency_personnel rows on
  // the run date; null when it has none.
  earliestCurrentStart: string | null;
};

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
