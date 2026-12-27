import type { Finding } from "../../../shared/data-annotations.js";
import { normalizeTextWhitespace } from "../../../shared/text.js";
import { Labels, type Label } from "../../../shared/labels.js";
import {
  expandAgencyAbbreviations,
  lowerCaseEmail,
  nameCase,
  nameSuffix,
  titleCase,
} from "./case-normalization.js";
import {
  resolveIdBySelector,
  type Selector,
} from "./facades/selector-resolver.js";

// --- ADR 0016: composable per-property resolvers — generic kit ---------------
//
// The entity-agnostic core of the resolver mechanism: a `Resolver` derives one
// property before a database write, handed a context (the source facade to
// `await` sibling properties, the source identity, and the injected backend it
// needs) and returning a `Promise` typed to its target column. Per-entity row
// shapes, backends, and resolvers live in the individual facade modules; only
// the shared primitives live here so every facade composes from the same kit.

/** A facade that exposes its properties through the generic async accessor. */
export interface PropertyResolutionFacade<Row> {
  value<K extends keyof Row>(property: K): Promise<Row[K]>;
  raw(property: keyof Row): unknown;
  correction?(property: keyof Row): unknown;
}

/**
 * A minimal id-resolvable reference returned by the DataContext same-source
 * foreign-key find (ADR 0016 #4). A FK resolver locates the target facade for a
 * source id and `await`s its `id`; a missing target is a forward-reference
 * violation that fails fast and loud (never a minted stub).
 */
export interface ForeignKeyIdSource {
  value(property: string): Promise<string>;
}

type ResolverPolicy<T> =
  | { readonly defaultValue: T }
  | { readonly exception: Error }
  | Record<string, never>;

/**
 * A per-property resolver. Constructed with **exactly one** unresolved-policy —
 * a default value OR an exception — or neither. Behavior: resolves → return the
 * value; else throw the configured exception; else return the configured
 * default; else fail fast and loud with a message that locates the record in
 * the source data (`namespace`, `kind`, `source-id`, `property`, offending
 * value), supplied by the caller's `locate` closure.
 */
export class Resolver<T, Ctx> {
  constructor(
    private readonly resolveFn: (context: Ctx) => Promise<T | undefined>,
    private readonly policy: ResolverPolicy<T> = {},
    /**
     * The normalized input this resolver derives its value from — the only thing
     * that knows what the value depends on is the resolver itself (ADR 0019). The
     * cache keys entries by a fingerprint of this object, so an unchanged input
     * serves the cached value and a changed one re-resolves. Absent ⇒ the property
     * is cached by `(subject, property)` alone (a single legacy value).
     */
    private readonly cacheInputFn?: (
      context: Ctx,
    ) => Promise<unknown> | unknown,
    private readonly validateFn?: (
      value: unknown,
      context: Ctx,
    ) => Promise<void>,
  ) {
    if (Object.keys(policy).length > 1) {
      throw new Error(
        "A resolver is constructed with at most one of defaultValue or exception.",
      );
    }
  }

  get cachesByInput(): boolean {
    return this.cacheInputFn !== undefined;
  }

  async cacheInput(context: Ctx): Promise<unknown | undefined> {
    return this.cacheInputFn === undefined
      ? undefined
      : await this.cacheInputFn(context);
  }

  async validate(value: T, context: Ctx): Promise<void> {
    await this.validateFn?.(value, context);
  }

  async resolve(context: Ctx, locate: () => string): Promise<T> {
    const value = await this.resolveFn(context);
    if (value !== undefined) {
      await this.validate(value, context);
      return value;
    }
    if ("exception" in this.policy) {
      throw this.policy.exception;
    }
    if ("defaultValue" in this.policy) {
      return this.policy.defaultValue;
    }
    throw new Error(locate());
  }
}

/** Identity of the source record a facade resolves for (error context + FK keys). */
export type FacadeSource = {
  referenceNamespace?: string;
  namespace: string;
  name: string;
  canonicalId?: string;
  commandName?: string;
  /** Absolute path of the file this record was read from (for error context). */
  sourceFile?: string;
  // The identity disposition (ADR 0034), from the record's metadata — never its
  // spec (the payload). Default PUT: upsert by the source-id `name`. PATCH: address
  // an existing row by `name` or `selector` and write only the provided fields.
  // POST: create + return the mapping. The addressing is name xor selector.
  action?: "PUT" | "PATCH" | "POST";
  // The raw selector from the record's metadata (loosely typed as it crosses the
  // artifact boundary); the resolver treats it as a Selector when it resolves.
  selector?: Record<string, unknown>;
};

/**
 * The uniform interface a resolver uses to reach the facade it is attached to,
 * the source identity, and the injected backend. Backend is a parameter so each
 * entity's resolvers carry exactly the capabilities they reach through.
 */
export type ResolverContext<Row, Backend> = {
  facade: PropertyResolutionFacade<Row>;
  source: FacadeSource;
  backend: Backend;
  /** Canonical property storage for resolvers that own their cache flow. */
  cache?: PropertyCache;
  current?: Record<string, unknown>;
  /** Report a problem with this record without stopping the command (ADR 0040). */
  report(finding: Finding): void;
  /**
   * Leave the findings this record's resolvers reported on earlier runs as they
   * are: the resolver could not decide this time, as when a service is down.
   */
  keepFindings(): void;
};

/**
 * A persistent, resolver-agnostic property cache keyed by `(entity kind, subject
 * id, property)`. It backs both seeding and geocode reuse: a resolver-backed
 * property whose source value is absent is read from here before it is resolved
 * live, and a live resolution is written back. Source-provided values are never
 * written (the source is authoritative and re-read each run). Seed files are the
 * same cache under version control.
 */
export interface PropertyCache {
  read(key: {
    kind: string;
    id: string;
    property: string;
    inputFingerprint?: string;
  }): Promise<unknown | undefined>;
  write(
    key: {
      kind: string;
      id: string;
      property: string;
      inputFingerprint?: string;
      /** The source record that resolved this value (per-entry provenance). */
      source?: { namespace: string; name: string };
    },
    value: unknown,
  ): Promise<void>;
}

/**
 * The durable-ledger capability the resolution chain reaches through: a find-only
 * read (the "db source" link — resolve-or-fail, never mints) and a find-or-create
 * (the "mint" terminal link, used only when resolving an entity's own identity).
 * Backend-generic so any entity's facade can reuse it.
 */
export type CanonicalIdBackend = {
  /** The recorded canonical id for a source id, or undefined — never mints. */
  findCanonicalId(input: {
    namespace: string;
    kind: string;
    sourceId: string;
  }): Promise<string | undefined>;
  findOrCreateCanonicalId(input: {
    resolve?: () => Promise<string>;
    namespace: string;
    kind: string;
    sourceId: string;
  }): Promise<string>;
};

/** The atomic tiers a business-key identity stacks over (the backend is per-kind). */
export type BusinessKeyIdBackend = {
  /** Same-run memoization over durable identity lookup/persistence. */
  businessKeyId(key: string, resolve: () => Promise<string>): Promise<string>;
  /** Mint terminal: a fresh canonical id. */
  mintId(): string;
};

type BusinessKeyContext = {
  backend: BusinessKeyIdBackend;
  key: string;
};

/** One link in the identity chain of responsibility: resolve the id or defer to `next`. */
type BusinessKeyIdLink = (
  context: BusinessKeyContext,
  next: () => Promise<string>,
) => Promise<string>;

// The standard identity chain, in order (ADR 0043): same run and the source-name
// mapping, then mint. ID assignment never queries the database.
const CACHE_LINK: BusinessKeyIdLink = (context, next) =>
  context.backend.businessKeyId(context.key, next);
const MINT_LINK: BusinessKeyIdLink = (context) =>
  Promise.resolve(context.backend.mintId());
const BUSINESS_KEY_ID_CHAIN: readonly BusinessKeyIdLink[] = [
  CACHE_LINK,
  MINT_LINK,
];

function runBusinessKeyIdChain(
  context: BusinessKeyContext,
  index = 0,
): Promise<string> {
  const link = BUSINESS_KEY_ID_CHAIN[index];
  if (link === undefined) {
    throw new Error(`Business-key id chain exhausted for ${context.key}.`);
  }
  return link(context, () => runBusinessKeyIdChain(context, index + 1));
}

/**
 * An entity's own id, keyed by its business key (its unique columns from the
 * model): resolve the key columns, then walk the identity chain (same run →
 * durable mapping → mint) so records with the same business key converge
 * on one persisted id across commands and resets.
 */
export function facadeBusinessKeyIdResolver<Row>(
  kind: string,
  columns: ReadonlyArray<keyof Row & string>,
): Resolver<string, ResolverContext<Row, BusinessKeyIdBackend>> {
  return new Resolver(async ({ facade, source, backend }) => {
    const values: Record<string, string> = {};
    for (const column of columns) {
      const value = valueAsString(await facade.value(column));
      if (value === undefined) {
        throw new Error(
          `Cannot resolve ${kind} id for ${source.namespace}/${source.name}; business-key column ${String(column)} resolved to no value.`,
        );
      }
      values[column] = value;
    }
    const key = [
      kind,
      ...columns.map((column) => `${column}=${values[column]}`),
    ].join("\n");
    return runBusinessKeyIdChain({ backend, key });
  });
}

/**
 * The minimal capability a foreign-key resolver reaches through: locate an
 * already-emitted target facade by `(kind, namespace, source-id)` so it can
 * await the target's `id`. Backend-generic — a facade's fuller backend (which
 * also has canonical-id and current-row lookups) satisfies it structurally.
 */
export type ForeignKeyBackend = {
  findForeignKeyTarget(input: {
    kind: string;
    namespace: string;
    sourceId: string;
  }): ForeignKeyIdSource | undefined;
};

/** The read a selector resolver reaches through: rows of a kind matching columns
 * (a value by equality, or a candidate set by membership). */
export type SelectorBackend = {
  findRowsByColumns(
    kind: string,
    columnConstraints: Record<string, string | readonly string[]>,
  ): Promise<Array<Record<string, unknown>>>;
};

/**
 * The identity resolver honoring the metadata disposition (ADR 0034), named for the
 * HTTP verbs. PUT (default) defers to the kind's normal identity resolver — the
 * ledger mint/find, byte-for-byte unchanged. PATCH with a `selector` addresses an
 * existing row (resolved through the standard chain — same links every reference
 * uses) and never mints. PATCH without a selector addresses the row the record's
 * own name is mapped to in the source-name mapping; an unmapped name throws and
 * nothing is minted. POST is not implemented and throws. The disposition lives
 * in metadata; the spec is only the payload.
 */
export function facadeSelectorOrIdResolver<Row, B extends ReferenceBackend>(
  kind: string,
  identity: keyof Row & string,
  fallback: Resolver<string, ResolverContext<Row, B>>,
): Resolver<string, ResolverContext<Row, B>> {
  return new Resolver(async (context) => {
    const { source } = context;
    const action = source.action ?? "PUT";
    if (action === "PATCH" && source.selector !== undefined) {
      const selected = await resolveReference(
        kind,
        source.selector as Selector,
        context,
      );
      if (context.facade.raw("source_namespace" as keyof Row) != null) {
        const mapped = await context.backend.findOrCreateCanonicalId({
          kind,
          namespace: source.namespace,
          sourceId: source.name,
          resolve: async () => selected,
        });
        if (mapped !== selected)
          throw Error(
            "Source identity conflicts with selected " + kind + " row.",
          );
      }
      return selected;
    }
    if (action === "PATCH") {
      // By name: the row the record's own name is mapped to. Never mints.
      const named = await context.backend.findCanonicalId({
        namespace: source.namespace,
        kind,
        sourceId: source.name,
      });
      if (named === undefined)
        throw new Error(
          `${kind} PATCH by name: ${source.namespace}/${source.name} is mapped to no ${kind} in namespace ${source.namespace}.`,
        );
      return named;
    }
    if (action === "POST") {
      throw new Error(
        `${kind} POST by ${source.selector ? "selector" : "name"} is not yet implemented; use PATCH.`,
      );
    }
    return fallback.resolve(context, () => `${kind}.${identity}`);
  });
}

/** Coerce a spec value to a non-blank string, else undefined. */
export function valueAsString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0
    ? value
    : undefined;
}

/**
 * A resolver composed from sibling properties (ADR 0016): it `await`s the already-
 * resolved values of `from` through the facade — which memoizes, so a shared
 * upstream resolver (e.g. a geocode that sets both `latitude` and `longitude`)
 * runs once — and applies `build` to transform them. This is how one property
 * delegates to another's output (e.g. a GeoJSON point built from resolved
 * coordinates) without recomputing it. Missing sibling values remain omitted
 * instead of being passed to a delegate that might turn them into null.
 */
export function composedResolver<T, Row>(
  from: ReadonlyArray<keyof Row & string>,
  build: (values: unknown[]) => T | undefined,
): Resolver<T | undefined, ResolverContext<Row, unknown>> {
  return new Resolver<T | undefined, ResolverContext<Row, unknown>>(
    async ({ facade }) => {
      const values = await Promise.all(
        from.map((property) => facade.value(property)),
      );
      return values.some((value) => value === undefined)
        ? undefined
        : build(values);
    },
    { defaultValue: undefined },
  );
}

/**
 * The capability a location_path chain link reaches through: resolve an existing
 * location_path by its path, then alias (resolve-or-fail, never mints).
 */
type LocationPathByPathBackend = {
  getLocationPathByPath(
    path: string,
  ): Promise<{ location_path_id: string; level: string } | undefined>;
};

// --- The reference-resolution chain (Chain of Responsibility, ADR 0016/0023) --
//
// Every foreign key and identity resolves a source-supplied REFERENCE to a
// canonical id by walking one standard, ordered chain of links. Each link either
// resolves the reference or defers to the next; a kind differs only in which links
// it composes (config), never in hand-rolled ordering. The chain terminates in
// EITHER a mint link (an entity's own identity — always resolves) OR nothing (a
// foreign key — resolve-or-fail: an unresolved reference throws, never mints).

/** The union backend the standard links reach through. */
type ReferenceBackend = CanonicalIdBackend &
  ForeignKeyBackend &
  LocationPathByPathBackend &
  SelectorBackend;

// A reference is scalar-or-selector (ADR 0034): a source-id string resolved through
// the same-run/ledger links, or a selector object resolved by the selector link.
// String links defer on a selector and vice-versa, so one chain carries both.
type Reference = string | Selector;

/**
 * One link in the chain: resolve `reference` to a canonical id, or `undefined` to
 * defer to the next link.
 */
type ReferenceLink<Row> = (
  reference: Reference,
  context: ResolverContext<Row, ReferenceBackend>,
) => Promise<string | undefined>;

/** Same-run link: a target facade emitted this run resolves to its id. */
function sameRunLink<Row>(targetKind: string): ReferenceLink<Row> {
  return async (reference, { source, backend }) => {
    if (typeof reference !== "string") return undefined;
    const target = backend.findForeignKeyTarget({
      kind: targetKind,
      namespace: source.referenceNamespace ?? source.namespace,
      sourceId: reference,
    });
    return target === undefined ? undefined : target.value("id");
  };
}

/** Db-source link: an existing durable ledger mapping (find-only, never mints). */
function ledgerFindLink<Row>(targetKind: string): ReferenceLink<Row> {
  return (reference, { source, backend }) =>
    typeof reference !== "string"
      ? Promise.resolve(undefined)
      : backend.findCanonicalId({
          namespace: source.referenceNamespace ?? source.namespace,
          kind: targetKind,
          sourceId: reference,
        });
}

/** Db-source link for LocationPath: resolve the reference by path, then alias. */
function locationPathByPathLink<Row>(): ReferenceLink<Row> {
  return async (reference, { backend }) =>
    typeof reference !== "string"
      ? undefined
      : (await backend.getLocationPathByPath(reference))?.location_path_id;
}

/**
 * Selector link (ADR 0034): resolve a selector object to an existing row's id by
 * the model-walk — a foreign-key hop resolves *through this same chain* (recursion),
 * a scalar column is a literal constraint, the terminal query is resolve-or-fail
 * (exactly one, never mints). Defers on a scalar reference. This is the natural-key
 * terminal, the general form of locationPathByPathLink.
 */
function selectorLink<Row>(targetKind: string): ReferenceLink<Row> {
  return async (reference, context) => {
    if (typeof reference === "string") return undefined;
    return resolveIdBySelector(targetKind, reference, (kind, columns) =>
      context.backend.findRowsByColumns(kind, columns),
    );
  };
}

/** Terminal mint link: the durable find-or-create. Only an identity may mint. */
function ledgerMintLink<Row>(targetKind: string): ReferenceLink<Row> {
  return (reference, { source, backend }) =>
    typeof reference !== "string"
      ? Promise.resolve(undefined)
      : backend.findOrCreateCanonicalId({
          namespace: source.namespace,
          kind: targetKind,
          sourceId: reference,
        });
}

/**
 * The durable "db source" link for a foreign-key target: by path (then alias) for
 * a LocationPath — which is not ledger-mapped — else the ledger find. This is why
 * a plain FK to a LocationPath composes [same-run, by-path] with no bespoke code.
 */
function foreignKeyDbSourceLink<Row>(targetKind: string): ReferenceLink<Row> {
  return targetKind === "LocationPath"
    ? locationPathByPathLink<Row>()
    : ledgerFindLink<Row>(targetKind);
}

// The one standard chain, in order: same-run co-emitted facade, then the durable
// db source (ledger, or by-path for a LocationPath), then the selector terminal
// (natural-key query). Every link defers on a reference it doesn't handle (string
// links on a selector, the selector link on a string), so one chain carries both.
function standardChain<Row>(targetKind: string): ReferenceLink<Row>[] {
  return [
    sameRunLink<Row>(targetKind),
    foreignKeyDbSourceLink<Row>(targetKind),
    selectorLink<Row>(targetKind),
  ];
}

/** Run the standard chain for a reference; first hit wins, else fail loud. */
export async function resolveReference<Row>(
  targetKind: string,
  reference: Reference,
  context: ResolverContext<Row, ReferenceBackend>,
): Promise<string> {
  for (const link of standardChain<Row>(targetKind)) {
    const resolved = await link(reference, context);
    if (resolved !== undefined) {
      return resolved;
    }
  }
  throw new Error(
    `Cannot resolve ${targetKind} reference ${JSON.stringify(reference)}.`,
  );
}

/**
 * A reference resolver over the standard chain (ADR 0016/0023): derive the
 * reference (`referenceFrom`), run the chain, first hit wins. Required absence
 * fails loudly; optional references preserve omission and explicit null.
 * Present-but-unresolved fails loudly. Never mints.
 */
export function referenceResolver<
  Row,
  T extends string | null | undefined = string,
>(
  entityKind: string,
  property: string,
  targetKind: string,
  referenceFrom: (
    context: ResolverContext<Row, ReferenceBackend>,
  ) => string | undefined,
  options: { optional?: boolean } = {},
): Resolver<T, ResolverContext<Row, ReferenceBackend>> {
  const links = standardChain<Row>(targetKind);
  return new Resolver(
    async (context) => {
      const { source } = context;
      const reference = referenceFrom(context);
      if (reference === undefined) {
        if (options.optional === true) {
          return (
            context.facade.raw(property as keyof Row) === undefined
              ? undefined
              : null
          ) as T;
        }
        throw new Error(
          `Cannot resolve ${entityKind}.${property} for ${source.namespace}/${source.name}; source ${property} is missing.`,
        );
      }
      for (const link of links) {
        const resolved = await link(reference, context);
        if (resolved !== undefined) {
          return resolved as T;
        }
      }
      throw new Error(
        [
          `${entityKind} ${source.namespace}/${source.name} references ${targetKind} ${JSON.stringify(
            reference,
          )}, which does not exist in namespace ${source.namespace}.`,
          source.sourceFile && `Source: ${source.sourceFile}.`,
        ]
          .filter(Boolean)
          .join(" "),
      );
    },
    options.optional ? { defaultValue: undefined as T } : {},
  );
}

/**
 * A record's labels (source-set-labels): each label's explanation_id is the
 * explanation's source name, resolved through the standard chain to the
 * canonical LicensingAuthorityExplanation id. Resolve-or-fail; never mints.
 * text and tone pass through; omission is preserved for a partial update.
 */
export function facadeLabelsResolver<Row>(
  entityKind: string,
): Resolver<Label[] | undefined, ResolverContext<Row, ReferenceBackend>> {
  return new Resolver(
    async (context) => {
      const raw = context.facade.raw("labels" as keyof Row);
      if (raw === undefined) return undefined;
      const labels = Labels.parse(raw);
      const resolved: Label[] = [];
      for (const label of labels) {
        if (label.explanation_id === undefined) {
          resolved.push(label);
          continue;
        }
        try {
          resolved.push({
            ...label,
            explanation_id: await resolveReference(
              "LicensingAuthorityExplanation",
              label.explanation_id,
              context,
            ),
          });
        } catch {
          const { source } = context;
          throw new Error(
            `${entityKind} ${source.namespace}/${source.name} has a label linked to LicensingAuthorityExplanation ${JSON.stringify(label.explanation_id)}, which does not exist in namespace ${source.namespace}.`,
          );
        }
      }
      return resolved;
    },
    { defaultValue: undefined },
  );
}

/**
 * A state code (e.g. "tx") mapped to `/<state>/`, then the standard chain resolves
 * it against the imported hierarchy (ADR 0006/0015). Resolve-or-fail; never mints.
 */
export function facadeStateLocationPathResolver<Row>(
  entityKind: string,
): Resolver<string, ResolverContext<Row, ReferenceBackend>> {
  return referenceResolver<Row, string>(
    entityKind,
    "location_path_id",
    "LocationPath",
    ({ facade }) => {
      const state = valueAsString(facade.raw("location_path_id" as keyof Row));
      return state === undefined ? undefined : `/${state.toLowerCase()}/`;
    },
  );
}

/**
 * A state's path as given (e.g. "/tx/"), resolved against the imported hierarchy.
 * Resolve-or-fail: the path must resolve to a location_path whose level is state.
 */
export function facadeStatePathResolver<Row>(
  entityKind: string,
): Resolver<string, ResolverContext<Row, ReferenceBackend>> {
  const resolve = referenceResolver<Row, string>(
    entityKind,
    "location_path_id",
    "LocationPath",
    ({ facade }) => valueAsString(facade.raw("location_path_id" as keyof Row)),
  );
  return new Resolver(async (context) => {
    const { source, facade, backend } = context;
    const reference = valueAsString(
      facade.raw("location_path_id" as keyof Row),
    );
    const id = await resolve.resolve(context, () => "");
    if (reference === undefined) {
      throw new Error(
        `${entityKind} ${source.namespace}/${source.name} has no location_path_id.`,
      );
    }
    const row = await backend.getLocationPathByPath(reference);
    if (row === undefined) {
      throw new Error(
        `${entityKind} ${source.namespace}/${source.name} references ${JSON.stringify(reference)}, but there is no state LocationPath for that path in the database.`,
      );
    }
    if (row.level !== "state") {
      throw new Error(
        `${entityKind} ${source.namespace}/${source.name} references LocationPath ${JSON.stringify(reference)}, which is not a state.`,
      );
    }
    return id;
  });
}

// An entity's own id: the ledger mint (find-or-create). Not the reference chain —
// an entity does not look itself up by same-run/db (ADR 0016 #4).
export function facadeCanonicalIdResolver<Row>(
  kind: string,
): Resolver<string, ResolverContext<Row, ReferenceBackend>> {
  const mint = ledgerMintLink<Row>(kind);
  return new Resolver(
    async (context) => (await mint(context.source.name, context))!,
  );
}

/** Foreign key over the standard chain (ADR 0016/0023): resolve-or-fail. */
export function facadeForeignKeyResolver<Row>(
  entityKind: string,
  property: keyof Row & string,
  targetKind: string,
): Resolver<string, ResolverContext<Row, ReferenceBackend>> {
  return referenceResolver<Row, string>(
    entityKind,
    property,
    targetKind,
    ({ facade }) => valueAsString(facade.raw(property)),
  );
}

/**
 * Composed natural-key id (ADR 0028): the entity's id is the `|`-joined resolved
 * values of the given properties — typically its foreign keys — so records that
 * resolve to the same targets converge on one row across sources (e.g. the same
 * officer named in the same case by two sources). Each property resolves through
 * the normal path (an FK resolves to its target's canonical id), so the id
 * depends on those FKs — a legal ordering, since no FK depends on the id.
 */
export function facadeComposedIdResolver<Row>(
  properties: ReadonlyArray<keyof Row & string>,
): Resolver<string, ResolverContext<Row, unknown>> {
  return new Resolver(async ({ facade }) => {
    const segments: string[] = [];
    for (const property of properties) {
      const value = valueAsString(await facade.value(property));
      if (value === undefined) {
        throw new Error(
          `Cannot compose id: ${String(property)} resolved to no value.`,
        );
      }
      segments.push(value);
    }
    return segments.join("|");
  });
}

/** Cross-source FK (ADR 0023): the same standard chain; the name marks intent. */
export function facadeLedgerForeignKeyResolver<Row>(
  entityKind: string,
  property: keyof Row & string,
  targetKind: string,
): Resolver<string, ResolverContext<Row, ReferenceBackend>> {
  return facadeForeignKeyResolver<Row>(entityKind, property, targetKind);
}

/** Nullable FK: omission stays omitted; explicit null clears the relationship. */
export function facadeNullableForeignKeyResolver<Row>(
  entityKind: string,
  property: keyof Row & string,
  targetKind: string,
): Resolver<string | null | undefined, ResolverContext<Row, ReferenceBackend>> {
  return referenceResolver<Row, string | null | undefined>(
    entityKind,
    property,
    targetKind,
    ({ facade }) => valueAsString(facade.raw(property)),
    { optional: true },
  );
}

/**
 * Build the shared casing resolveFn: read the source string at `property`, apply
 * `transform`, or resolve to `undefined` when the source value is absent — so the
 * required resolver fails visibly while nullable resolvers preserve omission and
 * explicit null separately. Casing runs through the facade, never a
 * pre-DB transform (the forbidden pattern).
 */
function casingResolveFn<Row, Backend>(
  property: keyof Row & string,
  transform: (value: string) => string,
): (context: ResolverContext<Row, Backend>) => Promise<string | undefined> {
  return async ({ facade }) => {
    const raw = valueAsString(facade.raw(property));
    return raw === undefined
      ? undefined
      : facade.correction?.(property) !== undefined
        ? raw
        : transform(raw);
  };
}

/** Normalize structured text from any source, preserving explicit null and omission. */
export function textWhitespaceResolver<Row, Backend>(
  property: keyof Row & string,
): Resolver<unknown, ResolverContext<Row, Backend>> {
  return new Resolver(
    async ({ facade }) => {
      const raw = facade.raw(property);
      return typeof raw === "string" ? normalizeTextWhitespace(raw) : raw;
    },
    { defaultValue: undefined },
  );
}

function casingResolverNullable<Row, Backend>(
  property: keyof Row & string,
  transform: (value: string) => string,
): Resolver<string | null | undefined, ResolverContext<Row, Backend>> {
  const resolve = casingResolveFn<Row, Backend>(property, transform);
  return new Resolver(
    async (context: ResolverContext<Row, Backend>) => {
      const raw = context.facade.raw(property);
      if (raw === undefined || raw === null) return raw;
      return (await resolve(context)) ?? null;
    },
    { defaultValue: undefined },
  );
}

/** Title-case an organization/address string property (REQUIRED column). */
export function titleCaseResolver<Row, Backend>(
  property: keyof Row & string,
): Resolver<string, ResolverContext<Row, Backend>> {
  return new Resolver<string, ResolverContext<Row, Backend>>(
    casingResolveFn<Row, Backend>(property, titleCase),
  );
}

export function agencyNameResolver<Row, Backend>(
  property: keyof Row & string,
): Resolver<string, ResolverContext<Row, Backend>> {
  return new Resolver(
    casingResolveFn<Row, Backend>(property, (name) =>
      titleCase(expandAgencyAbbreviations(name)),
    ),
  );
}

/** Title-case a nullable string while preserving omission and explicit null. */
export function titleCaseResolverNullable<Row, Backend>(
  property: keyof Row & string,
): Resolver<string | null | undefined, ResolverContext<Row, Backend>> {
  return casingResolverNullable<Row, Backend>(property, titleCase);
}

/** Name-case a person-name string property (REQUIRED column). */
export function nameCaseResolver<Row, Backend>(
  property: keyof Row & string,
): Resolver<string, ResolverContext<Row, Backend>> {
  return new Resolver<string, ResolverContext<Row, Backend>>(
    casingResolveFn<Row, Backend>(property, nameCase),
  );
}

/** Name-case a person-name string property (NULLABLE column). */
export function nameCaseResolverNullable<Row, Backend>(
  property: keyof Row & string,
): Resolver<string | null | undefined, ResolverContext<Row, Backend>> {
  return casingResolverNullable<Row, Backend>(property, nameCase);
}

/** Normalize a nullable personnel suffix consistently across sources. */
export function nameSuffixResolverNullable<Row, Backend>(
  property: keyof Row & string,
): Resolver<string | null | undefined, ResolverContext<Row, Backend>> {
  return casingResolverNullable<Row, Backend>(property, nameSuffix);
}

/** Lowercase an email string property (NULLABLE column). */
export function lowerCaseEmailResolverNullable<Row, Backend>(
  property: keyof Row & string,
): Resolver<string | null | undefined, ResolverContext<Row, Backend>> {
  return casingResolverNullable<Row, Backend>(property, lowerCaseEmail);
}
