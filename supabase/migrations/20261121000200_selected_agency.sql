-- The agencies a resident can still act on for an as-of date, and the agencies
-- that aged out (publish-from-selected-agencies).

-- An agency is selected when it is a federal office
-- (parent_federal_agency_id set), has an agency_personnel row with
-- employment_status Current, or has a Former row whose employment_end is on or
-- after as_of minus the filing period of the agency's state. The agency's
-- state is its site_location_ancestor row of level state. An Unknown row, or a
-- Former row with an unknown end, does not select.
--
-- Only an agency that is not a federal office, has no Current row and has a
-- Former row with a known end needs a filing period. For such an agency the
-- function raises naming the agency when it has no state, and naming the
-- state when the state has no state_filing_period row.
--
-- plpgsql so that site_location_ancestor, created in a later migration, binds
-- at call time.
create function public.selected_agency(as_of date)
returns setof public.agency
language plpgsql
stable
as $$
declare
    missing record;
begin
    for missing in
        select
            a.id as agency_id,
            state_lp.path as state_path
        from public.agency as a
        left join public.site_location_ancestor as ancestor
            on
                a.location_path_id = ancestor.location_path_id
                and ancestor.ancestor_level = 'state'
        left join public.location_path as state_lp
            on ancestor.ancestor_location_path_id = state_lp.location_path_id
        left join public.state_filing_period as period
            on ancestor.ancestor_location_path_id = period.location_path_id
        where
            a.parent_federal_agency_id is null
            and not exists (
                select 1
                from public.agency_personnel as ap
                where
                    ap.agency_id = a.id
                    and public.employment_status(ap, as_of) = 'Current'
            )
            and exists (
                select 1
                from public.agency_personnel as ap
                where
                    ap.agency_id = a.id
                    and public.employment_status(ap, as_of) = 'Former'
                    and public.employment_end(ap) is not null
            )
            and period.location_path_id is null
        order by a.id
        limit 1
    loop
        if missing.state_path is null then
            raise exception 'selected_agency: agency % has no state',
                missing.agency_id;
        end if;
        raise exception
            'selected_agency: state % has no state_filing_period row',
            missing.state_path;
    end loop;

    return query
    select a.*
    from public.agency as a
    where
        a.parent_federal_agency_id is not null
        or exists (
            select 1
            from public.agency_personnel as ap
            where
                ap.agency_id = a.id
                and public.employment_status(ap, as_of) = 'Current'
        )
        or exists (
            select 1
            from public.agency_personnel as ap
            inner join public.site_location_ancestor as ancestor
                on
                    a.location_path_id = ancestor.location_path_id
                    and ancestor.ancestor_level = 'state'
            inner join public.state_filing_period as period
                on ancestor.ancestor_location_path_id = period.location_path_id
            where
                ap.agency_id = a.id
                and public.employment_status(ap, as_of) = 'Former'
                and public.employment_end(ap)
                >= as_of - make_interval(years => period.years)
        );
end;
$$;

-- The agencies selected_agency(as_of) does not return that have a Former
-- agency_personnel row with a known employment_end.
create function public.aged_out_agency(as_of date)
returns setof public.agency
language sql
stable
as $$
    select a.*
    from public.agency as a
    where
        exists (
            select 1
            from public.agency_personnel as ap
            where
                ap.agency_id = a.id
                and public.employment_status(ap, as_of) = 'Former'
                and public.employment_end(ap) is not null
        )
        and not exists (
            select 1
            from public.selected_agency(as_of) as selected
            where selected.id = a.id
        )
$$;
