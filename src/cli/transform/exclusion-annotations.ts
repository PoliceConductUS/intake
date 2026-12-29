import { importTypeMetadata } from "../../shared/io/import-type-metadata.js";
import { SourceExclusions } from "../../shared/data-annotations.js";
import type {
  ExcludedRecord,
  ExcludedRecords,
} from "../../shared/io/excluded-records.js";
import type { SourceManifest } from "./source-transform.js";

/**
 * Keep the explicit decision even though its subject is removed from the corpus.
 * A source that no authority names has no authority to keep it on: the log has it.
 */
export function attachExclusionEvidence(
  manifest: SourceManifest,
  excluded: ExcludedRecords,
  namespace: string,
): SourceManifest {
  const authorities = manifest.artifacts
    .flatMap((artifact) =>
      artifact.kind === "LicensingAuthorities"
        ? Object.values(artifact.records)
        : [],
    )
    .map((record) => {
      const spec = record.spec as Record<string, unknown>;
      const assigned = SourceExclusions.parse(spec.source_exclusions ?? {});
      return {
        record,
        mapped:
          Array.isArray(spec.source_namespaces) &&
          spec.source_namespaces.includes(namespace),
        assigned,
        incoming: [] as ExcludedRecord[],
      };
    });
  const mapped = authorities.filter((authority) => authority.mapped);
  if (mapped.length > 1)
    throw new Error(
      `Exclusion evidence for ${namespace} requires exactly one explicitly mapped licensing authority.`,
    );
  if (
    !authorities.some(
      (authority) =>
        authority.mapped || Object.hasOwn(authority.assigned, namespace),
    )
  )
    return manifest;
  for (const exclusion of excluded.values()) {
    const owners = authorities.filter(
      (authority) =>
        authority.mapped ||
        authority.assigned[namespace]?.some(
          (entry) =>
            entry.kind === exclusion.kind && entry.key === exclusion.key,
        ),
    );
    if (owners.length !== 1)
      throw new Error(
        `Exclusion evidence for ${namespace} requires exactly one explicitly mapped licensing authority for ${exclusion.kind}:${exclusion.key}.`,
      );
    const sourceRecord = manifest.artifacts.find(
      (artifact) =>
        importTypeMetadata[artifact.kind].recordKind === exclusion.kind &&
        Object.hasOwn(artifact.records, exclusion.key),
    )?.records[exclusion.key];
    const sourceName = (
      sourceRecord?.spec as Record<string, unknown> | undefined
    )?.name;
    owners[0].incoming.push({
      kind: exclusion.kind,
      key: exclusion.key,
      reason: exclusion.reason,
      ...(exclusion.name === undefined ? {} : { name: exclusion.name }),
      ...(typeof sourceName === "string" && sourceName.trim()
        ? { name: sourceName }
        : {}),
    });
  }
  const replacements = new Map(
    authorities
      .filter(
        (authority) =>
          authority.mapped || Object.hasOwn(authority.assigned, namespace),
      )
      .map((authority) => [
        authority.record,
        {
          ...authority.record,
          spec: {
            ...(authority.record.spec as Record<string, unknown>),
            source_exclusions: SourceExclusions.parse({
              [namespace]: authority.incoming,
            }),
          },
        },
      ]),
  );
  return {
    ...manifest,
    artifacts: manifest.artifacts.map((artifact) => ({
      ...artifact,
      records: Object.fromEntries(
        Object.entries(artifact.records).map(([key, record]) => [
          key,
          replacements.get(record) ?? record,
        ]),
      ),
    })),
  };
}
