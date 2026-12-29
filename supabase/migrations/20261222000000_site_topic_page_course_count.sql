-- site_topic_page counts training courses per row (publish-training-topic).
-- 20261220000000_personnel_training_topic.sql joined a grouped count of every
-- personnel_education row; this replaces only that view, with the same
-- columns, rows and indexes. No view depends on site_topic_page, and
-- refresh_site_projections(as_of) refreshes it by name and is unchanged.

drop materialized view public.site_topic_page;

-- A training row counts the person's courses through the personnel_id index,
-- one row at a time. Joining a grouped count of every personnel_education row
-- instead made the planner rerun that grouping for each topic row (over 12
-- minutes on 1.8 million courses).
create materialized view public.site_topic_page as
select
    scope.path as scope_path,
    topic.topic,
    topic_page.state_path,
    topic_page.state_code,
    topic_page.lastmod,
    topic_page.path,
    case topic_page.entity_kind
        when 'Agency' then 'agency'
        when 'Personnel' then 'personnel'
        when 'FederalAgency' then 'federal_agency'
        else location_page.level
    end as scope_kind,
    case topic_page.entity_kind
        when 'Agency'
            then
                case topic.topic
                    when 'personnel' then agency_page.personnel_count
                    when 'reports' then agency_page.report_count
                    else agency_page.civil_case_count
                end
        when 'Personnel'
            then
                case topic.topic
                    when 'reports' then personnel_page.report_count
                    when 'training'
                        then (
                            select count(*)::integer
                            from public.personnel_education as education
                            where education.personnel_id = topic_page.entity_id
                        )
                    else personnel_page.civil_case_count
                end
        when 'FederalAgency'
            then
                case topic.topic
                    when 'personnel' then federal_page.personnel_count
                    when 'reports' then federal_page.report_count
                    else federal_page.civil_case_count
                end
        else
            case topic.topic
                when 'reports' then location_page.report_count
                else location_page.civil_case_count
            end
    end as record_count
from public.page_path as topic_page
inner join public.page_path as scope
    on
        topic_page.entity_kind = scope.entity_kind
        and topic_page.entity_id = scope.entity_id
        and scope.page_type in (
            'agency', 'location', 'personnel', 'federal_agency'
        )
inner join (
    values ('personnel'), ('reports'), ('civil-cases'), ('training')
) as topic (topic)
    on topic_page.path = scope.path || topic.topic || '/'
left join public.site_agency_page as agency_page
    on
        topic_page.entity_kind = 'Agency'
        and topic_page.entity_id = agency_page.agency_id
left join public.site_personnel_page as personnel_page
    on
        topic_page.entity_kind = 'Personnel'
        and topic_page.entity_id = personnel_page.personnel_id
left join public.site_location_page as location_page
    on
        topic_page.entity_kind = 'LocationPath'
        and topic_page.entity_id = location_page.location_path_id
left join public.site_federal_agency_page as federal_page
    on
        topic_page.entity_kind = 'FederalAgency'
        and topic_page.entity_id = federal_page.federal_agency_id
where topic_page.page_type = 'topic' and topic_page.status = 'published'
with no data;

create unique index site_topic_page_path_idx on public.site_topic_page (path);
create index site_topic_page_scope_path_idx
on public.site_topic_page (scope_path);
