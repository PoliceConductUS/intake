-- site_annotation names the page each annotation links to (record_url), so
-- the website reads the link and builds none (policeconduct.org
-- fix-licensing-authority-annotations task 3.3; owner, 2026-12-23: "Code moves
-- to intake"). The website held this rule until now: the attached record's
-- own published page, and for a licensing authority the data-annotations page
-- under it, because an authority's page lists no annotations. record_url is
-- null when the attached record has no published page. The other columns,
-- rows and indexes are those of 20261220000000_personnel_training_topic.sql.
-- No view depends on site_annotation, and refresh_site_projections(as_of)
-- refreshes it by name and is unchanged. The view is empty until that runs.

drop materialized view public.site_annotation;

create materialized view public.site_annotation as
select
    annotation.id as data_annotation_id,
    authority_page.path as licensing_authority_path,
    annotation.type,
    annotation_type.label as type_label,
    annotation.message,
    annotation.display_value,
    annotation.display_replacement_value,
    annotation.source_namespace,
    annotation.source_record_id,
    case
        when annotation.personnel_id is not null then 'Personnel'
        when annotation.agency_id is not null then 'Agency'
        when annotation.review_id is not null then 'Review'
        when annotation.civil_case_id is not null then 'CivilCase'
        when annotation.location_path_id is not null then 'LocationPath'
        when annotation.federal_agency_id is not null then 'FederalAgency'
        when
            annotation.licensing_authority_id is not null
            then 'LicensingAuthority'
    end as entity_kind,
    coalesce(
        annotation.personnel_id,
        annotation.agency_id,
        annotation.review_id,
        annotation.civil_case_id,
        annotation.location_path_id,
        annotation.federal_agency_id,
        annotation.licensing_authority_id
    ) as entity_id,
    case
        when
            annotation.licensing_authority_id is not null
            then attached_page.path || 'data-annotations/'
        else attached_page.path
    end as record_url,
    (
        select
            jsonb_agg(
                jsonb_build_object(
                    'url',
                    case
                        when page.path is not null then link.value -> 'url'
                        else 'null'::jsonb
                    end,
                    'label',
                    link.value -> 'label'
                )
                order by link.position
            )
        from
            jsonb_array_elements(annotation.links)
            with ordinality as link (value, position)
        left join public.page_path as page
            on
                split_part(link.value ->> 'url', '#', 1) = page.path
                and page.status = 'published'
    ) as links
from public.data_annotation as annotation
left join public.data_annotation_type as annotation_type
    on annotation.type = annotation_type.type
left join public.site_licensing_authority_page as authority_page
    on annotation.licensing_authority_id = authority_page.licensing_authority_id
left join public.page_path as attached_page
    on
        attached_page.status = 'published'
        and attached_page.entity_id = coalesce(
            annotation.personnel_id,
            annotation.agency_id,
            annotation.review_id,
            annotation.civil_case_id,
            annotation.location_path_id,
            annotation.federal_agency_id,
            annotation.licensing_authority_id
        )
        and attached_page.page_type = case
            when annotation.personnel_id is not null then 'personnel'
            when annotation.agency_id is not null then 'agency'
            when annotation.review_id is not null then 'report'
            when annotation.civil_case_id is not null then 'civil_case'
            when annotation.location_path_id is not null then 'location'
            when annotation.federal_agency_id is not null then 'federal_agency'
            when
                annotation.licensing_authority_id is not null
                then 'licensing_authority'
        end
where annotation.status = 'active'
with no data;

create unique index site_annotation_id_idx
on public.site_annotation (data_annotation_id);
create index site_annotation_entity_idx
on public.site_annotation (entity_kind, entity_id);
create index site_annotation_licensing_authority_path_idx
on public.site_annotation (licensing_authority_path);
create index site_annotation_source_namespace_idx
on public.site_annotation (source_namespace);
create index site_annotation_type_idx on public.site_annotation (type);
