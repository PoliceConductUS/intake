import { assertValidSourceId } from "../../../shared/source-namespace.js";
import { mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { createId } from "@paralleldrive/cuid2";
import { SourceNameToCanonicalId } from "./SourceNameToCanonicalId.js";
import { CanonicalIdToSourceName } from "./CanonicalIdToSourceName.js";
import { ledgerRecordPath } from "./ledger-record-path.js";
import { intakeStateRoot } from "../../../shared/workspace-layout.js";

export type AgencyMapping = {
  kind?: "Agency";
  canonicalId?: string;
};

export type PersonnelMapping = {
  kind?: "Personnel";
  canonicalId?: string;
};

export type AgencyPersonnelMapping = {
  kind?: "AgencyPersonnel";
  canonicalId?: string;
};

export type LocationPathMapping = {
  kind?: "LocationPath";
  canonicalId?: string;
};

export type LicensingAuthorityMapping = {
  kind?: "LicensingAuthority";
  canonicalId?: string;
};

export type LicenseMapping = {
  kind?: "License";
  canonicalId?: string;
};

export type LicenseActionMapping = {
  kind?: "LicenseAction";
  canonicalId?: string;
};

export type SourceNameToCanonicalIds = {
  locationPaths: Record<string, LocationPathMapping>;
  agencies: Record<string, AgencyMapping>;
  personnel: Record<string, PersonnelMapping>;
  agencyPersonnel: Record<string, AgencyPersonnelMapping>;
  licensingAuthorities?: Record<string, LicensingAuthorityMapping>;
  licenses?: Record<string, LicenseMapping>;
  licenseActions?: Record<string, LicenseActionMapping>;
};

type MappingPathOptions = {
  rootDir: string;
};

const sourceNameKinds = {
  locationPath: "LocationPath",
  agency: "Agency",
  personnel: "Personnel",
  personnelPhoto: "PersonnelPhoto",
  agencyPersonnel: "AgencyPersonnel",
  licensingAuthority: "LicensingAuthority",
  license: "License",
  authorityLicense: "AuthorityLicense",
  arrestProfile: "ArrestProfile",
  licenseAction: "LicenseAction",
  discipline: "Discipline",
  disciplineAgencyOfficer: "DisciplineAgencyPersonnel",
  coverageLink: "CoverageLink",
  coverageLinkAgencyOfficer: "CoverageLinkAgencyPersonnel",
  agencyPhoneNumber: "AgencyPhoneNumber",
  federalAgency: "FederalAgency",
  civilCase: "CivilCase",
  civilCaseOfficer: "CivilCasePersonnel",
  civilCaseLink: "CivilCaseLink",
} as const;

/**
 * The entity kinds the ledger tracks. Each kind is also its per-record
 * subdirectory name under the namespace's ledger directory.
 */
export type LedgerEntityKind =
  (typeof sourceNameKinds)[keyof typeof sourceNameKinds];

export function sourceLedgerRoot(options: MappingPathOptions): string {
  return intakeStateRoot(options.rootDir);
}

export function resolveSourceNameToCanonicalIdPath(
  namespace: string,
  options: MappingPathOptions,
): string {
  assertValidSourceId(namespace);
  return path.join(sourceLedgerRoot(options), namespace);
}

async function mappingRecordExists(filePath: string): Promise<boolean> {
  try {
    const fileStat = await stat(filePath);
    if (!fileStat.isFile()) {
      throw new Error(
        `SourceNameToCanonicalId path is not a file: ${filePath}`,
      );
    }
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

/**
 * A stateless accessor over the durable `SourceNameToCanonicalId` ledger (the
 * Identity Map's durable half — ADR 0017). Every lookup derives the single
 * record's file path from the in-memory `(namespace, kind, sourceName)` and reads
 * that one file — there is NO bulk directory scan and NO in-memory cache. A prior
 * design bulk-loaded every ledger file up front (`readdir` + parse of hundreds of
 * thousands of files); that is deliberately gone and must never return.
 *
 * `namespace` is per call, not per accessor: a record's identity lives under its
 * own source namespace (`state/<namespace>/`), which is not
 * necessarily the running command's namespace — e.g. a `gov/texas/tcole` agency
 * resolves a `LocationPath` id owned by the census namespace (ADR 0015).
 */
export type SourceNameToCanonicalIdLedger = {
  /** The canonical id for a source key, or `undefined` if none is recorded yet. */
  read(
    namespace: string,
    kind: LedgerEntityKind,
    sourceName: string,
  ): Promise<string | undefined>;
  /** The recorded reverse source name, without creating a missing mapping. */
  readSourceName(
    namespace: string,
    kind: LedgerEntityKind,
    canonicalId: string,
  ): Promise<string | undefined>;
  /**
   * The canonical id for a source key: the recorded id if present, otherwise a
   * freshly minted `cuid2` that is durably written to its own record file before
   * returning (find-or-create — "get-or-materialize in the Identity Map").
   * An optional resolver recovers an established ID before minting; its result
   * is persisted through the same canonical IO. It runs only on a cache miss.
   */
  findOrCreate(
    namespace: string,
    kind: LedgerEntityKind,
    sourceName: string,
    resolve?: () => Promise<string>,
  ): Promise<string>;
  /**
   * The namespace-local source id for a canonical id (ADR 0023): the recorded id
   * if a reverse record exists, otherwise a freshly minted `cuid2` written to its
   * forward and reverse records before returning. Lets a context hand a source
   * back its own id for an entity it references but did not create — resolved at
   * run through the ordinary forward path — without a directory scan.
   */
  sourceIdFor(
    namespace: string,
    kind: LedgerEntityKind,
    canonicalId: string,
  ): Promise<string>;
};

export function createSourceNameToCanonicalIdLedger(
  options: MappingPathOptions,
): SourceNameToCanonicalIdLedger {
  // Reverse cache only (ADR 0023): forward reads stay uncached to keep the
  // no-bulk-load rule above. Keyed by (namespace, kind, canonicalId).
  const reverseCache = new Map<string, string>();
  const reverseKey = (
    namespace: string,
    kind: LedgerEntityKind,
    canonicalId: string,
  ): string => `${namespace}\0${kind}\0${canonicalId}`;

  const directoryFor = (namespace: string, kind: LedgerEntityKind): string =>
    path.join(resolveSourceNameToCanonicalIdPath(namespace, options), kind);

  // The one place a mapping is written: both directions and the cache, always
  // together (ADR 0023), so the forward and reverse records cannot drift and a
  // source id round-trips whether its entity was created here or only referenced.
  async function writeMapping(
    namespace: string,
    kind: LedgerEntityKind,
    sourceName: string,
    canonicalId: string,
  ): Promise<void> {
    const directory = directoryFor(namespace, kind);
    await SourceNameToCanonicalId.write(
      directory,
      SourceNameToCanonicalId.new({
        metadata: { name: sourceName, namespace },
        spec: { kind, canonicalId },
      }),
    );
    await CanonicalIdToSourceName.write(
      directory,
      CanonicalIdToSourceName.new({
        metadata: { name: canonicalId, namespace },
        spec: { kind, sourceName },
      }),
    );
    reverseCache.set(reverseKey(namespace, kind, canonicalId), sourceName);
  }

  async function read(
    namespace: string,
    kind: LedgerEntityKind,
    sourceName: string,
  ): Promise<string | undefined> {
    const filePath = await ledgerRecordPath(
      directoryFor(namespace, kind),
      sourceName,
      "SourceNameToCanonicalId",
    );
    if (!(await mappingRecordExists(filePath))) {
      return undefined;
    }
    const envelope = await SourceNameToCanonicalId.read(filePath, {
      expectedNamespace: namespace,
    });
    if (envelope.spec.kind !== kind) {
      throw new Error(
        `SourceNameToCanonicalId kind ${envelope.spec.kind} does not match expected kind ${kind}: ${filePath}`,
      );
    }
    return envelope.spec.canonicalId;
  }

  async function readReverse(
    namespace: string,
    kind: LedgerEntityKind,
    canonicalId: string,
  ): Promise<string | undefined> {
    const cached = reverseCache.get(reverseKey(namespace, kind, canonicalId));
    if (cached !== undefined) {
      return cached;
    }
    const filePath = await ledgerRecordPath(
      directoryFor(namespace, kind),
      canonicalId,
      "CanonicalIdToSourceName",
    );
    if (!(await mappingRecordExists(filePath))) {
      return undefined;
    }
    const envelope = await CanonicalIdToSourceName.read(filePath, {
      expectedNamespace: namespace,
    });
    if (envelope.spec.kind !== kind) {
      throw new Error(
        `CanonicalIdToSourceName kind ${envelope.spec.kind} does not match expected kind ${kind}: ${filePath}`,
      );
    }
    reverseCache.set(
      reverseKey(namespace, kind, canonicalId),
      envelope.spec.sourceName,
    );
    return envelope.spec.sourceName;
  }

  async function findOrCreate(
    namespace: string,
    kind: LedgerEntityKind,
    sourceName: string,
    resolve?: () => Promise<string>,
  ): Promise<string> {
    const existing = await read(namespace, kind, sourceName);
    if (existing !== undefined) {
      return existing;
    }

    const canonicalId = resolve === undefined ? createId() : await resolve();
    await writeMapping(namespace, kind, sourceName, canonicalId);
    return canonicalId;
  }

  async function sourceIdFor(
    namespace: string,
    kind: LedgerEntityKind,
    canonicalId: string,
  ): Promise<string> {
    const existing = await readReverse(namespace, kind, canonicalId);
    if (existing !== undefined) {
      return existing;
    }

    const sourceName = createId();
    await writeMapping(namespace, kind, sourceName, canonicalId);
    return sourceName;
  }

  return { read, readSourceName: readReverse, findOrCreate, sourceIdFor };
}

export async function persistSourceNameToCanonicalIds(
  namespace: string,
  mappings: SourceNameToCanonicalIds,
  options: MappingPathOptions,
): Promise<void> {
  const mappingDirectory = resolveSourceNameToCanonicalIdPath(
    namespace,
    options,
  );

  for (const [entityDirectory, expectedKind, records] of [
    ["LocationPath", sourceNameKinds.locationPath, mappings.locationPaths],
    ["Agency", sourceNameKinds.agency, mappings.agencies],
    ["Personnel", sourceNameKinds.personnel, mappings.personnel],
    [
      "AgencyPersonnel",
      sourceNameKinds.agencyPersonnel,
      mappings.agencyPersonnel,
    ],
    [
      "LicensingAuthority",
      sourceNameKinds.licensingAuthority,
      mappings.licensingAuthorities ?? {},
    ],
    ["License", sourceNameKinds.license, mappings.licenses ?? {}],
    [
      "LicenseAction",
      sourceNameKinds.licenseAction,
      mappings.licenseActions ?? {},
    ],
  ] as const) {
    await mkdir(path.join(mappingDirectory, entityDirectory), {
      recursive: true,
    });
    for (const [sourceName, record] of Object.entries(records)) {
      await SourceNameToCanonicalId.write(
        path.join(mappingDirectory, entityDirectory),
        SourceNameToCanonicalId.new({
          metadata: {
            name: sourceName,
            namespace,
          },
          spec: {
            ...record,
            kind: expectedKind,
          },
        }),
      );
    }
  }
}
