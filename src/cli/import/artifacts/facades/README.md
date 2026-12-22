# facades

## Overview

`EntityFacade` resolves the properties of one record and plans the create or
update mutation envelope for it. Property values are memoized, and a
cacheable property is resolved in the order source value, cache, resolver.

`resolver-registry.ts` builds a facade for any kind from the generated entity
specs (columns, foreign keys, primary key, resolved properties) and a per-kind
`REGISTRY` of resolver overrides. The other files supply those overrides:
slug, agency coordinates and `location_path_id`, the `CoverageLink` id, child
paths, selector-to-id resolution, a civil case's complaint summary, and an
annotation's page and links (`annotation-page.ts`).

Callers in the import are `../config.ts`, `../data-context.ts` and
`../resolver-kit.ts`. Source code also imports from here:
`sources/org/policeconduct/manual/entity-model.ts` uses
`identityColumnForKind`, and `sources/lib/news.ts` and three files in
`sources/com/serpapi/landing-page-search` (`aliases.ts`, `publication.ts`,
`release-pages.ts`) use `normalizeCoverageUrl`.
No file here touches disk, network, `process.env` or logging directly; every
effect goes through an adapter passed in.

## Interface

- `entity-facade.ts:EntityFacade` - class; constructor
  `(kind, columns, resolvers, mutations, options)`; methods `merge`, `value`,
  `raw`, `correction`, `recordSourceContribution`, `recordSourceFindings`,
  `contribution`, `resolvedRow`, `toMutation`; getters `inspectionValues`,
  `supportsSourceEvidence`, `sourceIdentity`, `sourceFindings` (the source
  record's `metadata.defects`), `resolverFindings`,
  `keepsEarlierResolverFindings` and `correctedPropertyNames` (the properties
  a source-property correction set).
- `entity-facade.ts:EntityFacadeBackend` - the backend adapter type: canonical
  id, foreign key, business key and selector lookups, plus `existingRow(id)`
  and `getLocationPathByPath(path)`.
- `entity-facade.ts:EntityResolvers` - a partial map of column to `Resolver`.
- `entity-facade.ts:MutationConstructors` - `{ create, update? }` envelope
  constructors.
- `entity-facade.ts:EntityFacadeOptions` -
  `{ current?, source, backend, identity?, cache?, cacheableProperties? }`.
- `resolver-registry.ts:buildFacadeForKind` -
  `(kind, { current?, source, backend, cache? })` returns an `EntityFacade`.
- `resolver-registry.ts:isRegistryKind` - true for every kind in
  `RECORD_KINDS_IN_DEPENDENCY_ORDER` except `STREAM_ONLY_KINDS`.
- `resolver-registry.ts:identityColumnForKind` - `PRIMARY_KEY_BY_KIND[kind]`,
  or `id`.
- `resolver-registry.ts:urlOwnershipForKind` - `{ property, owner }` for
  `LocationPath` and `LocationPathAlias`, otherwise `undefined`.
- `agency-personnel-resolvers.ts:entitySlugResolver`,
  `agency-personnel-resolvers.ts:personnelSlugResolver`,
  `agency-personnel-resolvers.ts:agencySlugResolver` - slug resolvers.
- `agency-personnel-resolvers.ts:SlugBackend` - `ensureUniqueSlug`,
  `registerSlug`, `existingRow`.
- `coverage-resolvers.ts:normalizeCoverageUrl` - `(rawUrl)` returns the
  normalized URL.
- `coverage-resolvers.ts:coverageLinkIdResolver` - resolver for the
  `CoverageLink` id.
- `geocode-resolvers.ts:latLngFromAddress` - `(config)` returns resolvers for
  the latitude, longitude and location-path-id columns.
- `geocode-resolvers.ts:GeocodeConfig` - the parameter type of
  `latLngFromAddress`.
- `geocode-resolvers.ts:LocationBackend` - `getLocationPathById`,
  `resolveAgencyCoordinates`, `resolveAgencyLocation`.
- `complaint-summary-resolvers.ts:complaintSummaryResolvers` - `()` returns
  the resolvers of `ai_complaint_summary` and
  `complaint_summary_unavailability` for `CivilCase`.
- `complaint-summary-resolvers.ts:summarizeComplaint` -
  `({ docketUrl, docketId, sourceNamespace, clients, prompt? })` throws when
  the docket entries are skipped, and when Claude's summary answer has a
  changed shape (the owner's zod rule, 2026-12-22: a changed shape never
  fails silently), naming the document; else returns `{ status: "skipped" }` or
  `{ status: "done", ai_complaint_summary, complaint_summary_unavailability, findings }`.
  It passes `maxTokens: 4096`, which the Anthropic API client would send
  (owner, 2026-12-22: the cap applies on the API path only); intake asks
  for summaries only through the Claude subscription client, which has no
  such setting, so no cap is sent today.
- `complaint-summary-resolvers.ts` picks the complaint with
  `src/shared/courtlistener-complaint.ts:latestComplaint`: `(entries)` returns
  `{ doc, date, hasText }` for the latest complaint, or `undefined`.
- `complaint-summary-resolvers.ts:COMPLAINT_SUMMARY_MODEL`,
  `complaint-summary-resolvers.ts:COMPLAINT_SUMMARY_PROMPT` - the model
  asked for (`claude-opus-5`) and the prompt sent with a complaint's text. The
  summary's `model` is the model the response named, from the call's outcome.
- `complaint-summary-resolvers.ts:ComplaintSummaryBackend` -
  `serviceClients()`.
- `complaint-summary-resolvers.ts:ComplaintSummaryResult` - type; what
  `summarizeComplaint` returns.
- `path-resolver.ts:childPathResolver` -
  `({ property, parent, label, establishedBy? })` returns a resolver for
  `${parent}${segment}/`. With `establishedBy`, the identity column, a record
  that already has a path keeps it.
- `path-resolver.ts:establishedParentResolver` -
  `({ identity, property, source })` returns the parent the stored record has,
  else what `source` resolves.
- `selector-resolver.ts:resolveIdBySelector` -
  `(kind, selector, findRows)` returns the id of the one matching row.
- `selector-resolver.ts:Selector`, `selector-resolver.ts:SelectorRowFinder` -
  types.
- `path-resolver.ts:pathSegmentResolver` - `({ path, parent })` returns a
  resolver for a location row's own URL segment, from its path and its
  parent's path (`/` for a row with no parent). It throws when the path is not
  the parent's path plus one segment of lowercase letters, digits and hyphens
  plus `/`, and when a supplied segment differs from that one.
- `resolver-registry.ts:AnnotationBackend` - `EntityFacadeBackend` plus
  `findRowsByColumnsWithEmitted(kind, columnValues)`, the backend of an
  annotation's resolvers.
- `annotation-page.ts:annotationPage` - `(kind, id, read, readAll)` returns
  the `AnnotationPage` of an annotation on that subject: the one attachment
  column set (a linked person, else agency, else review, civil case, location,
  federal agency, then licensing authority) and the ordered links of the
  records it connects. It throws for a subject kind with no attachment rule,
  for a subject that connects no page, when a linked row is missing a slug,
  path, ID, name or title column its link reads, and when a report's
  `incident_date` is not a date. It throws
  `Annotation link: CoverageHomepagePlacement requires position.` when a
  homepage placement has no numeric `position`, and the registry's row reader
  throws `Annotation on <kind> <id>: expected one <rowKind> <rowId>, found <n>.`
  when a linked ID matches zero or several rows. A report with no `incident_date` and a
  licensing authority whose location is not a state get a link with no URL; a
  person with no name parts gets an empty label.
- `annotation-page.ts:annotationDisplayValue` - `(field, value)` returns the
  value the site shows: text as it is, other JSON as JSON text, the excluded
  record's `name` for `excluded_records` when the value is an object with a
  non-blank `name` (otherwise its JSON text), and `null` for JSON null, blank text,
  `id` and a column ending in `_id` that does not start with `source_`.
- `annotation-page.ts:ANNOTATION_ATTACHMENT_COLUMNS` - the seven attachment
  columns, from `personnel_id` to `licensing_authority_id`.
- `annotation-page.ts:AnnotationPage`, `AnnotationLink`,
  `AnnotationAttachmentColumn`, `AnnotationRowReader`, `AnnotationRowsReader` -
  types; `AnnotationRowReader` reads one row by kind and ID, and
  `AnnotationRowsReader` reads every row of a kind whose column holds a value.

## Invariants

- `entity-facade.ts:EntityFacade.inspectionValues` - throws when read before
  `toMutation` has run.
- `entity-facade.ts:EntityFacade.value` - throws when a cache correction on
  the identity column differs from the resolved identity.
- `entity-facade.ts:EntityFacade.computeValue` - throws on a circular property
  dependency. `slug`, and any property not in `cacheableProperties`, bypasses
  the cache.
- `entity-facade.ts:EntityFacade.resolveThroughCache` - a source-provided
  value is returned without a cache read or write; a cache hit is passed to
  `resolver.validate`; null and undefined results are not written.
- `entity-facade.ts:EntityFacade.resolveWithDiagnostics` - a resolver failure
  on a cacheable property with no source value is rethrown as
  `CacheCorrectionError`. A `CacheCorrectionError`, a
  `CensusGeocoderRequestError`, and an `UnresolvedPropertiesError` that names
  no cacheable property are rethrown unchanged.
- `entity-facade.ts:EntityFacade.resolvedRow` - with
  `source.action === "PATCH"`, a column absent from the source is not
  resolved. A `DATE_PROPERTIES` value that `representableDate` rejects is
  written as `null` when the facade supports source evidence and the source
  supplied that column; otherwise it throws
  `<kind>.<column> for <namespace>/<name> is not a valid date and has no source evidence to report it under: <value>.`
- `entity-facade.ts:EntityFacade.toMutation` - throws when an existing row is
  found and either no update mutation is configured or `source.commandName` is
  absent. `data_source_values` is the current row's value with this
  source's contribution laid over it, and `source_exclusions` is merged with
  the current row's value through `replaceSourceExclusions`.
- `agency-personnel-resolvers.ts:slugResolver` - throws on a blank or
  non-string cached slug, on a cached slug that differs from the database
  slug, and on a correction that differs from the established slug. Not
  exported.
- `agency-personnel-resolvers.ts:entitySlugResolver`, `personnelSlugResolver`,
  `agencySlugResolver` - throw
  `Cannot generate slug for <kind> <namespace>/<name>; <field> is required.`
  only when a new slug must be made: no slug is established (in the database
  or the cache), no correction gives one, and the record lacks the field the
  slug is made from. That field is `title` or `name` (the one given) for
  `entitySlugResolver`, `first_name` for `personnelSlugResolver`, and `name`
  for `agencySlugResolver`.
- `coverage-resolvers.ts:coverageLinkIdResolver` - throws when the record has
  neither `source_namespace` nor `url`.
- `geocode-resolvers.ts:latLngFromAddress` - with `config.requirePlace`, the
  location-path value is checked by `requireAgencyPlaceLocationPath`.
- `complaint-summary-resolvers.ts:complaintSummaryResolvers` - one
  resolution for each case fills both fields. It runs only when the case's
  `primary_source_url` is a docket on `https://www.courtlistener.com`
  (`docketIdFromUrl`); any other case keeps the values its source supplied,
  and `keepFindings()` is called. Neither field is cached as a resolved
  property.
- `complaint-summary-resolvers.ts:summarizeComplaint` - the steps, each
  through its service client: the docket's entries (asked again after 120
  days), the latest identified complaint, its download from
  `https://storage.courtlistener.com` (after a check, before the download,
  that CourtListener records a SHA-1 of 40 lower-case hex digits), a check that
  the bytes start with `%PDF-`, the file's SHA-1 against the recorded one, its text,
  and the model's summary. A problem ends the work with no summary, the
  unavailability state of its code and one finding:

  | Code                   | Problem                                                                                                                                                                                                  | Reason                 | Type    |
  | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------- |
  | `complaint-entries`    | The entries call failed. Entries of a changed shape, a blank or non-digit entry number included, after one forced request for a saved answer, stop generate instead, naming the case (owner, 2026-12-22) | retrieval_failed       | error   |
  | `complaint-no-date`    | The chosen complaint's entry has no filing date that is a calendar date (owner, 2026-12-21); a warning (owner, 2026-12-22)                                                                               | retrieval_failed       | warning |
  | `complaint-not-found`  | No complaint is identified                                                                                                                                                                               | pending                | warning |
  | `complaint-no-copy`    | The complaint is not available, or has no file path on `storage.courtlistener.com`                                                                                                                       | missing_copy           | warning |
  | `complaint-no-check`   | CourtListener records no 40-character SHA-1                                                                                                                                                              | retrieval_failed       | error   |
  | `complaint-download`   | The download failed                                                                                                                                                                                      | retrieval_failed       | warning |
  | `complaint-not-pdf`    | The bytes do not start with `%PDF-`                                                                                                                                                                      | retrieval_failed       | error   |
  | `complaint-no-text`    | The text call failed, or every page is blank                                                                                                                                                             | available_unsummarized | warning |
  | `complaint-no-summary` | The model call failed, the model returned no paragraphs (the text is unreadable or is not the complaint), or the summary cites a page number above the file's page count                                 | available_unsummarized | warning |

  `complaint-mismatch` (error) does not end the work: the served file is
  read and summarized, and the summary's `source.sha1Verified` is `false`.
  When CourtListener's `docketEntries` answers `skipped`, `summarizeComplaint`
  throws, naming the case's docket address, and the import stops; the stored
  complaint fields are not kept (owner, 2026-12-22). When any other client
  answers `skipped`, the result is `skipped`: the resolvers return no value
  for either field, report nothing and call `keepFindings()`.

- `complaint-summary-resolvers.ts:summarizeComplaint` - each finding has
  field `ai_complaint_summary`, the docket ID as its source record ID, and
  evidence of the docket, the complaint document once one is identified, and
  the downloaded file (with `retrieved_at` and `sha256`) once there is one.
  Its value is null before a complaint is identified, for
  `complaint-entries`, and for `complaint-no-date`, whose evidence is the
  docket only, because no complaint document is identified; the HTTP status for
  `complaint-download`, `{ recordedSha1, servedSha1, servedSha256, bytes }`
  for `complaint-mismatch`, and the document number otherwise. The state's
  `detail` is the finding's message, its `sourceUrl` the address the message
  gives, and its `checkedAt` the completion time of the call result that
  decided the outcome.
- `complaint-summary-resolvers.ts:complaintMessage` (not exported) - the
  reader-facing message of each code and the address it gives. The texts are
  those of the `courtlistener-complaint-summaries` spec. The complaint's
  address is its page on `https://www.courtlistener.com`, and the docket's address when
  the document has no page there.
- `src/shared/courtlistener-complaint.ts:latestComplaint` - a document that
  is not an attachment is a candidate when its description or its entry's
  description starts with a complaint label: an optional "Plaintiff",
  "Plaintiff's" or "Plaintiffs'", an optional ordinal, then any of "amended",
  "corrected" or "supplemental", then "complaint". An attachment is a
  candidate only when its entry's description starts with a complaint label
  and its own description is only a complaint label, optionally after
  "Additional Page(s)". An unnumbered entry's document is left out when it has
  no document number, PACER id, file, SHA-1 or URL, is not available, and a
  numbered complaint entry has the same `docket`, `date_filed`, `time_filed`
  and `recap_sequence_number`. The latest complaint is the candidate with text
  that has the highest entry number (an entry with no number after every
  numbered one), then an attachment before its main document, then the highest
  document ID. When no candidate has text, it is the latest candidate without
  text by the same order. Every candidate complaint is parsed in full, and it
  throws a `ZodError` when an entry's `recap_documents`, or any candidate
  complaint, does not fit the document shape.
- `path-resolver.ts:childPathResolver` - a value supplied in the record is
  returned without any check. Otherwise it throws on a missing reference
  field, a missing foreign-key target, a target whose property is empty, an
  empty label, a label that gives an empty segment, or a parent that does not
  start and end with `/`.
- `selector-resolver.ts:resolveIdBySelector` - throws on zero matches and on
  more than one match.
- `selector-resolver.ts:resolveCandidates` - throws for a foreign-key key
  given a value instead of a nested selector, for a scalar column given a
  nested selector, and for an empty selector. Not exported.
- `resolver-registry.ts:annotationSubjectResolver` - throws unless the subject
  kind is in `PRIMARY_KEY_BY_KIND` and the subject id is present. Not
  exported.
- `resolver-registry.ts:REGISTRY` - the `DataAnnotation.type` resolver throws
  `Supplying annotation type correction requires an explicit replacement_value, including null when intended.`
  for type `correction` with no `replacement_value`. Not exported.
- `resolver-registry.ts:createSpecForKind` - throws
  `No CreateSpec for kind <kind>; cannot derive its columns.` Not exported.
- `resolver-registry.ts:mutationsForKind` - throws
  `No Create mutation for kind <kind>.` when `${kind}Create` is absent from
  `importMutationEnvelopeTypes`.

## Side Effects

- `entity-facade.ts:EntityFacade.resolveThroughCache` - reads and writes the
  property cache through the `PropertyCache` adapter passed in.
- `entity-facade.ts:EntityFacade.toMutation` - reads the existing row through
  `backend.existingRow` when `options.current` is not supplied.
- `agency-personnel-resolvers.ts:slugResolver` - `PropertyCache` read and
  write; `backend.existingRow`, `backend.ensureUniqueSlug` and
  `backend.registerSlug` through `SlugBackend`.
- `coverage-resolvers.ts:coverageLinkIdResolver` -
  `backend.findOrCreateCanonicalId` and `backend.mintId`.
- `complaint-summary-resolvers.ts:complaintSummaryResolvers` - calls
  CourtListener, the file download, the PDF text programs and the
  Claude subscription through `backend.serviceClients()`, which reads and
  writes the cache of call results and files.
- `geocode-resolvers.ts:latLngFromAddress` - calls
  `backend.resolveAgencyCoordinates` and `backend.resolveAgencyLocation`
  through `LocationBackend`.
- `path-resolver.ts:childPathResolver` - `backend.findForeignKeyTarget`, and
  `backend.existingRow` with `establishedBy`.
- `path-resolver.ts:establishedParentResolver` - `backend.existingRow`.
- `selector-resolver.ts:resolveIdBySelector` - calls the `SelectorRowFinder`
  passed in.
- `resolver-registry.ts:annotationSubjectResolver` - `backend.existingRow`
  when the record lacks `subject_kind` or `subject_id`, and
  `backend.findForeignKeyTarget`; with no same-run target, `resolveReference`,
  which reads the ledger (`findCanonicalId`), `getLocationPathByPath` or
  `findRowsByColumns`.
- `path-resolver.ts:pathSegmentResolver` - `backend.findForeignKeyTarget`, and
  `backend.findRowsByColumns` for the parent's row when the same-run target is
  absent or names another parent.
- `resolver-registry.ts:configurationForKind` - fills the in-memory
  `CONFIGURATIONS` map, once per kind.

## Verification

- Run: `npx vitest run test/import/entity-facade.test.ts test/import/selector-resolver.test.ts test/import/resolver-omission.test.ts test/import/complaint-summary.integration.test.ts`
- Run: `npx vitest run test/import/artifacts`
