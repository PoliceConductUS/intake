## ADDED Requirements

### Requirement: Build projections are database relations

The recursive plain view `site_location_ancestor` over `location_path.parent_location_path_id` SHALL replace `location_path_closure`. The materialized view `page_path` (`publish-from-selected-agencies`) SHALL replace `build_page_payload` as the list of pages and the unique-path check. `publish-from-selected-agencies` SHALL drop the `build_page_payload`, `location_path_closure` and `agency_zip_index` tables. No website script SHALL write any site relation.

#### Scenario: Website script attempts a write

- **WHEN** a client inserts into `page_path`
- **THEN** the database rejects the write, because `page_path` is a materialized view

### Requirement: One function refreshes and checks the projections

`public.refresh_site_projections(as_of)` SHALL refresh every materialized view in dependency order and SHALL then raise an error on an agency without a location path, a location whose level or parent does not match its page, or a path claimed by two pages. `data up` SHALL NOT call it.

#### Scenario: Duplicate page path

- **WHEN** an agency page and a report page claim the same path
- **THEN** the refresh fails and names the path

### Requirement: Location map positions come from stored geometry

Place, area and state payloads SHALL take their map point and bounds from `location_path.centroid` and `location_path.bbox`. A location without them SHALL have no map point. An agency's map point SHALL be the agency's own coordinates.

#### Scenario: Place without a stored centroid

- **WHEN** a place row has a null `centroid`
- **THEN** its payload has no map point and no average of agency coordinates is used
