import {
  childPathResolver,
  establishedParentResolver,
  pathSegmentResolver,
} from "./path-resolver.js";
import {
  ANNOTATION_ATTACHMENT_COLUMNS,
  annotationDisplayValue,
  annotationPage,
  type AnnotationPage,
} from "./annotation-page.js";
import { z } from "zod";
import * as entitySpecs from "../../../../shared/io/entity-specs.js";
import {
  FK_REFERENCES,
  RESOLVED_PROPERTIES,
  BUSINESS_KEYS,
  PRIMARY_KEY_BY_KIND,
  RECORD_KINDS_IN_DEPENDENCY_ORDER,
} from "../../../../shared/io/entity-specs.js";
import { importMutationEnvelopeTypes } from "../io/index.js";
import {
  Resolver,
  resolveReference,
  valueAsString,
  facadeCanonicalIdResolver,
  facadeComposedIdResolver,
  facadeBusinessKeyIdResolver,
  facadeForeignKeyResolver,
  facadeNullableForeignKeyResolver,
  facadeLedgerForeignKeyResolver,
  facadeStateLocationPathResolver,
  facadeStatePathResolver,
  facadeLabelsResolver,
  textWhitespaceResolver,
  agencyNameResolver,
  titleCaseResolver,
  titleCaseResolverNullable,
  nameCaseResolver,
  nameCaseResolverNullable,
  nameSuffixResolverNullable,
  lowerCaseEmailResolverNullable,
  facadeSelectorOrIdResolver,
  type FacadeSource,
  type PropertyCache,
  type ResolverContext,
} from "../resolver-kit.js";
import {
  personnelSlugResolver,
  agencySlugResolver,
  entitySlugResolver,
} from "./agency-personnel-resolvers.js";
import { latLngFromAddress } from "./geocode-resolvers.js";
import { coverageLinkIdResolver } from "./coverage-resolvers.js";
import { complaintSummaryResolvers } from "./complaint-summary-resolvers.js";
import {
  EntityFacade,
  type EntityFacadeBackend,
  type EntityResolvers,
  type MutationConstructors,
} from "./entity-facade.js";

// The builder composes a heterogeneous map of resolvers keyed by column name; a
// facade's row is a plain string-keyed record at this layer, and the value/context
// generics are erased on purpose.
type Row = Record<string, unknown>;
// Backend context must remain erased here: slug and location resolvers require
// different capabilities not present on EntityFacadeBackend. Replacing it with
// that base context fails TS2352; using unknown rejects the narrower callbacks.
// Removing this exception requires a kind-indexed registry/backend contract.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Heterogeneous resolver contexts cannot share the base backend type.
type AnyResolver = Resolver<unknown, any>;

/**
 * The per-kind resolution nuance that is NOT derivable from the schema. A kind
 * absent from this registry is fully generic: its identity is a minted canonical
 * `id`, its foreign keys are same-source finds, every other column passes
 * through, and it plans a create-or-update. Only the exceptions live here.
 */
type KindConfig = {
  /** Whether the identity is a minted canonical id (default) or a source natural key. */
  identityKind?: "canonical" | "natural";
  /**
   * Per-column resolvers that replace the derived default (a plain FK find, or
   * pass-through). Keyed by column: a location_path that resolves by state
   * rather than a same-run find, a cross-source ledger FK, a nullable FK.
   */
  overrides?: Record<string, AnyResolver>;
  /** A public URL must belong to one resolved entity across canonical and alias records. */
  urlOwnership?: { property: string; owner: string };
};

// Structured text only: identifiers, URLs, slugs, prose, and JSON pass through.
const STRUCTURED_TEXT_PROPERTIES = new Set([
  "name",
  "first_name",
  "middle_name",
  "last_name",
  "prefix",
  "suffix",
  "title",
  "address",
  "city",
  "contact_name",
  "display_name",
  "abbreviation",
  "source_name",
  "phone_number",
  "status",
  "court",
  "action",
]);

/** Resolve the effective polymorphic reference, including a PATCH's stored half. */
function annotationSubjectResolver(
  property: "subject_kind" | "subject_id",
): AnyResolver {
  return new Resolver(
    async (context: ResolverContext<Row, EntityFacadeBackend>) => {
      const rawKind = context.facade.raw("subject_kind");
      const rawId = context.facade.raw("subject_id");
      const current =
        rawKind === undefined || rawId === undefined
          ? await context.backend.existingRow(
              String(await context.facade.value("id")),
            )
          : undefined;
      const kind = valueAsString(
        rawKind === undefined ? current?.subject_kind : rawKind,
      );
      const id = valueAsString(
        rawId === undefined ? current?.subject_id : rawId,
      );
      if (
        kind === undefined ||
        PRIMARY_KEY_BY_KIND[kind] === undefined ||
        id === undefined
      )
        throw new Error(
          "Annotation requires a known subject kind and subject identity.",
        );
      const pending = context.backend.findForeignKeyTarget({
        kind,
        namespace: context.source.namespace,
        sourceId: id,
      });
      const canonicalId =
        pending === undefined
          ? await resolveReference(
              kind,
              { [PRIMARY_KEY_BY_KIND[kind]!]: id },
              context,
            )
          : await pending.value("id");
      return property === "subject_kind" ? kind : canonicalId;
    },
  ) as AnyResolver;
}

/** The annotation resolvers' backend: the entity backend plus the rows of a
 * kind matching columns, including rows emitted earlier in this run. */
export type AnnotationBackend = EntityFacadeBackend & {
  findRowsByColumnsWithEmitted(
    kind: string,
    columnValues: Record<string, string>,
  ): Promise<Row[]>;
};

// One attachment-and-links computation per annotation facade; every derived
// column of the annotation reads it.
const annotationPages = new WeakMap<object, Promise<AnnotationPage>>();

function annotationPageFor(
  context: ResolverContext<Row, AnnotationBackend>,
): Promise<AnnotationPage> {
  const existing = annotationPages.get(context.facade);
  if (existing !== undefined) return existing;
  const page = (async () => {
    const kind = valueAsString(await context.facade.value("subject_kind"));
    const id = valueAsString(await context.facade.value("subject_id"));
    if (kind === undefined || id === undefined)
      throw new Error(
        "Annotation requires a known subject kind and subject identity.",
      );
    return annotationPage(
      kind,
      id,
      async (rowKind, rowId) => {
        const rows = await context.backend.findRowsByColumns(rowKind, {
          [identityColumnForKind(rowKind)]: rowId,
        });
        if (rows.length !== 1)
          throw new Error(
            `Annotation on ${kind} ${id}: expected one ${rowKind} ${rowId}, found ${rows.length}.`,
          );
        return rows[0]!;
      },
      (rowKind, column, value) =>
        context.backend.findRowsByColumnsWithEmitted(rowKind, {
          [column]: value,
        }),
    );
  })();
  annotationPages.set(context.facade, page);
  return page;
}

// Intake derives an annotation's attachment, links and shown values when the
// producer supplies none: the attachment and links from the subject and the
// connected records' stored paths and slugs, so an annotation regenerated by
// data generate follows a changed path. A supplied value, including an
// explicit null, is kept.
function derivedAnnotationColumn(
  column: string,
  derive: (
    context: ResolverContext<Row, AnnotationBackend>,
  ) => Promise<unknown>,
): [string, AnyResolver] {
  return [
    column,
    new Resolver(async (context: ResolverContext<Row, AnnotationBackend>) => {
      const supplied = context.facade.raw(column);
      return supplied === undefined ? derive(context) : supplied;
    }) as AnyResolver,
  ];
}

async function shownAnnotationValue(
  context: ResolverContext<Row, AnnotationBackend>,
  valueColumn: "value" | "replacement_value",
): Promise<string | null> {
  const field = valueAsString(await context.facade.value("field"));
  const value = await context.facade.value(valueColumn);
  if (field === undefined || value === undefined)
    throw new Error(`Annotation display requires field and ${valueColumn}.`);
  return annotationDisplayValue(field, value);
}

const annotationPageResolvers = Object.fromEntries([
  ...ANNOTATION_ATTACHMENT_COLUMNS.map((column) =>
    derivedAnnotationColumn(
      column,
      async (context) => (await annotationPageFor(context)).attachment[column],
    ),
  ),
  derivedAnnotationColumn(
    "links",
    async (context) => (await annotationPageFor(context)).links,
  ),
  derivedAnnotationColumn("display_value", (context) =>
    shownAnnotationValue(context, "value"),
  ),
  derivedAnnotationColumn("display_replacement_value", async (context) =>
    (await context.facade.value("type")) === "correction"
      ? shownAnnotationValue(context, "replacement_value")
      : null,
  ),
]) as Record<string, AnyResolver>;

const REGISTRY: Record<string, KindConfig> = {
  DataAnnotation: {
    overrides: {
      ...annotationPageResolvers,
      type: new Resolver(
        async (context: ResolverContext<Row, EntityFacadeBackend>) => {
          const type = context.facade.raw("type");
          if (
            type === "correction" &&
            context.facade.raw("replacement_value") === undefined
          ) {
            throw new Error(
              "Supplying annotation type correction requires an explicit replacement_value, including null when intended.",
            );
          }
          return type;
        },
      ) as AnyResolver,
      subject_kind: annotationSubjectResolver("subject_kind"),
      subject_id: annotationSubjectResolver("subject_id"),
    },
  },
  Personnel: {
    overrides: {
      slug: personnelSlugResolver() as AnyResolver,
      first_name: nameCaseResolver<Row, EntityFacadeBackend>(
        "first_name",
      ) as AnyResolver,
      last_name: nameCaseResolverNullable<Row, EntityFacadeBackend>(
        "last_name",
      ) as AnyResolver,
      middle_name: nameCaseResolverNullable<Row, EntityFacadeBackend>(
        "middle_name",
      ) as AnyResolver,
      prefix: nameCaseResolverNullable<Row, EntityFacadeBackend>(
        "prefix",
      ) as AnyResolver,
      suffix: nameSuffixResolverNullable<Row, EntityFacadeBackend>(
        "suffix",
      ) as AnyResolver,
    },
  },
  Agency: {
    // slug/location_path_id/latitude/longitude are cache-backed
    // (RESOLVED_PROPERTIES.Agency); id is auto-canonical; state and zip_code are
    // plain codes and pass through uncased.
    overrides: {
      slug: agencySlugResolver() as AnyResolver,
      name: agencyNameResolver<Row, EntityFacadeBackend>("name") as AnyResolver,
      city: titleCaseResolver<Row, EntityFacadeBackend>("city") as AnyResolver,
      address: titleCaseResolver<Row, EntityFacadeBackend>(
        "address",
      ) as AnyResolver,
      contact_name: nameCaseResolverNullable<Row, EntityFacadeBackend>(
        "contact_name",
      ) as AnyResolver,
      contact_email: lowerCaseEmailResolverNullable<Row, EntityFacadeBackend>(
        "contact_email",
      ) as AnyResolver,
      // Share address geocoding; resolve place containment separately (ADR 0019).
      ...(latLngFromAddress({
        entityType: "agency",
        requirePlace: true,
        from: {
          state: "state",
          place: "city",
          zipCode: "zip_code",
          address: "address",
          name: "name",
          location: "location",
        },
        set: {
          latitude: "latitude",
          longitude: "longitude",
          locationPathId: "location_path_id",
        },
      }) as Record<string, AnyResolver>),
    },
  },
  LocationPath: {
    urlOwnership: { property: "path", owner: "location_path_id" },
    overrides: {
      path: childPathResolver({
        property: "path",
        parent: {
          kind: "LocationPath",
          reference: "parent_location_path_id",
          property: "path",
        },
        label: "display_name",
        establishedBy: "location_path_id",
      }),
      segment: pathSegmentResolver({
        path: "path",
        parent: {
          kind: "LocationPath",
          reference: "parent_location_path_id",
          property: "path",
        },
      }),
      parent_location_path_id: establishedParentResolver({
        identity: "location_path_id",
        property: "parent_location_path_id",
        source: facadeNullableForeignKeyResolver<Row>(
          "LocationPath",
          "parent_location_path_id",
          "LocationPath",
        ),
      }) as AnyResolver,
    },
  },
  LocationPathAlias: {
    urlOwnership: { property: "alias_path", owner: "location_path_id" },
    identityKind: "natural",
    overrides: {
      alias_path: childPathResolver({
        property: "alias_path",
        parent: {
          kind: "LocationPath",
          reference: "parent_location_path_id",
          property: "path",
        },
        label: {
          kind: "LocationPath",
          reference: "location_path_id",
          property: "display_name",
        },
      }),
    },
    // location_path_id needs no override: the derived FK chain resolves a
    // LocationPath reference same-run (census emits the path + alias together) or,
    // when only the alias is emitted (a curated manual alias), by the target's path
    // against the DB (ADR 0031/0023). Resolve-or-fail; never mints.
  },
  StateFilingPeriod: {
    // The key is the state's location_path_id.
    identityKind: "natural",
    overrides: {
      location_path_id: facadeStatePathResolver<Row>(
        "StateFilingPeriod",
      ) as AnyResolver,
    },
  },
  LicensingAuthority: {
    overrides: {
      location_path_id: facadeStateLocationPathResolver<Row>(
        "LicensingAuthority",
      ) as AnyResolver,
    },
  },
  AgencyPersonnel: {
    // An officer may hold no license.
    overrides: {
      license_id: facadeNullableForeignKeyResolver<Row>(
        "AgencyPersonnel",
        "license_id",
        "License",
      ) as AnyResolver,
      labels: facadeLabelsResolver<Row>("AgencyPersonnel") as AnyResolver,
    },
  },
  LicenseAction: {
    overrides: {
      labels: facadeLabelsResolver<Row>("LicenseAction") as AnyResolver,
    },
  },
  AuthorityLicense: {
    // A license type scoped by its authority. Identity is find-or-mint by the
    // (licensing_authority_id, name) business key; the source emits the name already
    // canonicalized (ADR 0031).
    identityKind: "natural",
    overrides: {
      id: facadeBusinessKeyIdResolver<Row>(
        "AuthorityLicense",
        BUSINESS_KEYS.AuthorityLicense,
      ) as AnyResolver,
    },
  },
  License: {
    // The officer's holding of an authority_license. Identity is find-or-mint by the
    // (personnel_id, authority_license_id) business key, so re-imports and same-type
    // variants converge on one row.
    identityKind: "natural",
    overrides: {
      id: facadeBusinessKeyIdResolver<Row>(
        "License",
        BUSINESS_KEYS.License,
      ) as AnyResolver,
      status: titleCaseResolverNullable<Row, EntityFacadeBackend>(
        "status",
      ) as AnyResolver,
    },
  },
  CivilCase: {
    // An established ledger identity wins; otherwise retain the source's natural
    // key (ADR 0028). Never mint a replacement for an existing case.
    identityKind: "natural",
    overrides: {
      id: new Resolver<string, ResolverContext<Row, EntityFacadeBackend>>(
        async ({ source, facade, backend }) =>
          (await backend.findCanonicalId({
            namespace: source.namespace,
            kind: "CivilCase",
            sourceId: source.name,
          })) ?? valueAsString(facade.raw("id")),
      ) as AnyResolver,
      location_path_id: facadeStateLocationPathResolver<Row>(
        "CivilCase",
      ) as AnyResolver,
      ...(complaintSummaryResolvers() as Record<string, AnyResolver>),
    },
  },
  CivilCasePersonnel: {
    // Identity is composed from the two resolved FKs (ADR 0028), so the same
    // officer named in the same case by two sources converges on one row. Both
    // halves are canonical: civil_case_id resolves to the case's established ID,
    // agency_personnel_id through the ledger to the roster's canonical id.
    identityKind: "natural",
    overrides: {
      id: facadeComposedIdResolver<Row>([
        "civil_case_id",
        "agency_personnel_id",
      ]) as AnyResolver,
      // The agency_personnel was created by a roster source, so it resolves through
      // the ledger, not a same-run facade (ADR 0023).
      agency_personnel_id: facadeLedgerForeignKeyResolver<Row>(
        "CivilCasePersonnel",
        "agency_personnel_id",
        "AgencyPersonnel",
      ) as AnyResolver,
    },
  },
  CoverageLink: {
    // Identity is the normalized URL (ADR 0028): a URL is unique in coverage_links.
    identityKind: "natural",
    overrides: {
      id: coverageLinkIdResolver() as AnyResolver,
    },
  },
  CoverageLinkAgencyPersonnel: {
    // The officer belongs to a roster source, so agency_personnel_id resolves
    // through the ledger, not a same-run facade (ADR 0023) — this holds whether
    // the coverage source produced the roster (com/site/my/mnitservices/post-license-search) or only references it
    // via resolvePersonnel (com/youtube/policeactivity).
    overrides: {
      agency_personnel_id: facadeLedgerForeignKeyResolver<Row>(
        "CoverageLinkAgencyPersonnel",
        "agency_personnel_id",
        "AgencyPersonnel",
      ) as AnyResolver,
    },
  },
  Review: {
    // A published report (ADR 0030). id is the submission's natural id.
    identityKind: "natural",
    overrides: {
      ...(latLngFromAddress({
        entityType: "review",
        from: {
          state: "state",
          place: "city",
          zipCode: "zip_code",
          address: "address",
          name: "title",
        },
        set: {
          latitude: "latitude",
          longitude: "longitude",
          locationPathId: "location_path_id",
        },
      }) as Record<string, AnyResolver>),
    },
  },
  ReviewPersonnel: {
    // The report's link to one resolved officer@agency (ADR 0030). Composed natural
    // id from (review_id, agency_personnel_id), unless a historical identity is
    // recorded in the ledger. The officer resolves through the
    // ledger (run matched it against a roster). review_id resolves same-run.
    identityKind: "natural",
    overrides: {
      id: new Resolver(
        async (context: ResolverContext<Row, EntityFacadeBackend>) =>
          (await context.backend.findCanonicalId({
            namespace: context.source.namespace,
            kind: "ReviewPersonnel",
            sourceId: context.source.name,
          })) ??
          (await facadeComposedIdResolver<Row>([
            "review_id",
            "agency_personnel_id",
          ]).resolve(
            context,
            () => "Cannot resolve ReviewPersonnel identity.",
          )),
      ) as AnyResolver,
      agency_personnel_id: facadeLedgerForeignKeyResolver<Row>(
        "ReviewPersonnel",
        "agency_personnel_id",
        "AgencyPersonnel",
      ) as AnyResolver,
    },
  },
  // A manual-records kind keyed by its natural key: an annotation type's
  // public label.
  DataAnnotationType: { identityKind: "natural" },
  AgencyAlternateName: {
    // One row per agency and name, so a name two sources give is one row.
    identityKind: "natural",
    overrides: {
      id: facadeBusinessKeyIdResolver<Row>(
        "AgencyAlternateName",
        BUSINESS_KEYS.AgencyAlternateName,
      ) as AnyResolver,
    },
  },
  AgencyArrestProfile: {
    identityKind: "natural",
    overrides: {
      id: facadeBusinessKeyIdResolver<Row>(
        "AgencyArrestProfile",
        BUSINESS_KEYS.AgencyArrestProfile,
      ) as AnyResolver,
      agency_id: facadeLedgerForeignKeyResolver<Row>(
        "AgencyArrestProfile",
        "agency_id",
        "Agency",
      ) as AnyResolver,
    },
  },
  ArrestProfile: {
    // A per-officer arrest profile (ADR 0032). Identity is find-or-mint by the
    // unique agency_personnel_id business key, so a re-run updates the one row in
    // place (the summary is recomputed each run). The
    // officer resolves cross-source through the ledger; coverage/breakdowns jsonb
    // pass through unresolved.
    identityKind: "natural",
    overrides: {
      id: facadeBusinessKeyIdResolver<Row>(
        "ArrestProfile",
        BUSINESS_KEYS.ArrestProfile,
      ) as AnyResolver,
      agency_personnel_id: facadeLedgerForeignKeyResolver<Row>(
        "ArrestProfile",
        "agency_personnel_id",
        "AgencyPersonnel",
      ) as AnyResolver,
    },
  },
};

export function urlOwnershipForKind(kind: string) {
  return REGISTRY[kind]?.urlOwnership;
}

/** The identity/primary-key column a kind resolves and keys existing rows on. */
export function identityColumnForKind(kind: string): string {
  return PRIMARY_KEY_BY_KIND[kind] ?? "id";
}

/** True when the generic builder can construct this kind. */
export function isRegistryKind(kind: string): boolean {
  return SUPPORTED_KINDS.has(kind);
}

// Kinds persisted by a side channel rather than the generic facade builder:
// LocationPathGeometry is streamed straight to the geometry writer, so it has no
// facade. Every other entity kind resolves through the registry.
const STREAM_ONLY_KINDS = new Set<string>(["LocationPathGeometry"]);

// Every persisted entity kind the generic builder owns — all model kinds except
// the stream-only ones, derived from the generated model so a new entity is
// covered automatically (never silently dropped for want of a hand-list entry).
const SUPPORTED_KINDS = new Set<string>(
  RECORD_KINDS_IN_DEPENDENCY_ORDER.filter(
    (kind) => !STREAM_ONLY_KINDS.has(kind),
  ),
);

function createSpecForKind(kind: string) {
  const spec = (entitySpecs as Record<string, unknown>)[`${kind}CreateSpec`];
  if (!(spec instanceof z.ZodObject)) {
    throw new Error(
      `No CreateSpec for kind ${kind}; cannot derive its columns.`,
    );
  }
  return spec;
}

function mutationsForKind(kind: string): MutationConstructors<unknown> {
  const all = importMutationEnvelopeTypes as Record<
    string,
    MutationConstructors<unknown>["create"]
  >;
  const create = all[`${kind}Create`];
  const update = all[`${kind}Update`];
  if (create === undefined) {
    throw new Error(`No Create mutation for kind ${kind}.`);
  }
  return { create, update } as MutationConstructors<unknown>;
}

/** The derived resolvers: identity (canonical mint) plus a find per foreign key. */
function derivedResolvers(
  kind: string,
  identity: string,
  identityKind: "canonical" | "natural",
): Record<string, AnyResolver> {
  const resolvers: Record<string, AnyResolver> = {};
  if (identityKind === "canonical") {
    resolvers[identity] = facadeCanonicalIdResolver<Row>(kind) as AnyResolver;
  }
  const spec = createSpecForKind(kind);
  for (const fk of FK_REFERENCES[kind] ?? []) {
    const resolver = spec.shape[fk.field].isNullable()
      ? facadeNullableForeignKeyResolver<Row>
      : facadeForeignKeyResolver<Row>;
    resolvers[fk.field] = resolver(
      kind,
      fk.field,
      fk.targetKind,
    ) as AnyResolver;
  }
  return resolvers;
}

type FacadeConfiguration = {
  identity: string;
  columns: readonly string[];
  resolvers: EntityResolvers<Row>;
  mutations: MutationConstructors<unknown>;
};

// Generated columns, stateless resolvers, and mutation constructors depend only
// on the kind. Source records and their resolution state belong to each facade.
const CONFIGURATIONS = new Map<string, FacadeConfiguration>();

function configurationForKind(kind: string): FacadeConfiguration {
  const existing = CONFIGURATIONS.get(kind);
  if (existing !== undefined) return existing;

  const config = REGISTRY[kind] ?? {};
  const identity = identityColumnForKind(kind);
  const identityKind = config.identityKind ?? "canonical";
  const columns = Object.keys(createSpecForKind(kind).shape).filter(
    (column) => column !== identity,
  );
  const resolvers = {
    ...Object.fromEntries(
      columns
        .filter((column) => STRUCTURED_TEXT_PROPERTIES.has(column))
        .map((column) => [
          column,
          textWhitespaceResolver<Row, EntityFacadeBackend>(column),
        ]),
    ),
    ...derivedResolvers(kind, identity, identityKind),
    ...(columns.includes("slug")
      ? {
          slug: entitySlugResolver(
            kind,
            columns.includes("title") ? "title" : "name",
          ),
        }
      : {}),
    ...config.overrides,
  } as EntityResolvers<Row>;

  // Identity is scalar-or-selector (ADR 0034): wrap the kind's normal id resolver
  // so a selector object rooted at this table resolves to an existing row, while a
  // scalar defers to the unchanged ledger path. Only kinds with an id resolver
  // (canonical identity) can be selector-targeted; natural-key kinds pass through.
  const identityResolvers = resolvers as Record<string, AnyResolver>;
  const baseIdentityResolver = identityResolvers[identity];
  if (baseIdentityResolver !== undefined) {
    identityResolvers[identity] = facadeSelectorOrIdResolver<
      Row,
      EntityFacadeBackend
    >(
      kind,
      identity,
      baseIdentityResolver as Resolver<
        string,
        ResolverContext<Row, EntityFacadeBackend>
      >,
    ) as AnyResolver;
  }

  const configuration = {
    identity,
    columns,
    resolvers,
    mutations: mutationsForKind(kind),
  };
  CONFIGURATIONS.set(kind, configuration);
  return configuration;
}

/** Build a fresh facade over the immutable registry-derived kind configuration. */
export function buildFacadeForKind(
  kind: string,
  options: {
    current?: Record<string, unknown>;
    source: FacadeSource;
    backend: EntityFacadeBackend;
    cache?: PropertyCache;
  },
): EntityFacade<Row, unknown> {
  const { identity, columns, resolvers, mutations } =
    configurationForKind(kind);
  return new EntityFacade<Row, unknown>(kind, columns, resolvers, mutations, {
    current: options.current,
    source: options.source,
    backend: options.backend,
    identity,
    cache: options.cache,
    cacheableProperties: RESOLVED_PROPERTIES[kind],
  });
}
