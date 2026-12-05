-- Table roles and the foreign-key graph derived from them
-- (publish-from-selected-agencies, design "The graph").
--
-- meta is not exposed through PostgREST; only the database owner writes it.
create schema meta;

-- Metadata about tables and columns. A table-level row has column_name ''.
-- Every table in public has exactly one table-level row whose
-- properties ->> 'graph' is root, record, reference or operational. Column
-- rows are not used yet.
create table meta.catalog (
    schema_name text not null,
    table_name text not null,
    column_name text not null default '',
    properties jsonb not null default '{}'::jsonb,
    primary key (schema_name, table_name, column_name)
);

-- The roles of the tables that exist at this migration (design "Table
-- roles"). A later migration that adds a table inserts that table's row.
-- build_page_payload, agency_zip_index and location_path_closure get no row:
-- this change drops them.
insert into meta.catalog (schema_name, table_name, properties)
values
('public', 'agency', '{"graph": "root"}'),
('public', 'federal_agency', '{"graph": "root"}'),
('public', 'location_path', '{"graph": "reference"}'),
('public', 'licensing_authority', '{"graph": "reference"}'),
('public', 'location_path_geometry', '{"graph": "operational"}'),
('public', 'location_path_alias', '{"graph": "operational"}'),
('public', 'data_mutation_applied', '{"graph": "operational"}'),
('public', 'coverage_homepage_windows', '{"graph": "operational"}'),
('public', 'coverage_homepage_placements', '{"graph": "operational"}'),
('public', 'legacy_data_annotation_evidence', '{"graph": "operational"}'),
('public', 'data_annotation', '{"graph": "operational"}'),
('public', 'state_filing_period', '{"graph": "operational"}'),
('public', 'site_refresh', '{"graph": "operational"}'),
('public', 'agency_arrest_profile', '{"graph": "record"}'),
('public', 'agency_personnel', '{"graph": "record"}'),
('public', 'agency_phone_numbers', '{"graph": "record"}'),
('public', 'arrest_profile', '{"graph": "record"}'),
('public', 'authority_license', '{"graph": "record"}'),
('public', 'civil_case_links', '{"graph": "record"}'),
('public', 'civil_case_personnel', '{"graph": "record"}'),
('public', 'civil_cases', '{"graph": "record"}'),
('public', 'coverage_link_agency_personnel', '{"graph": "record"}'),
('public', 'coverage_links', '{"graph": "record"}'),
('public', 'discipline', '{"graph": "record"}'),
('public', 'discipline_agency_personnel', '{"graph": "record"}'),
('public', 'license', '{"graph": "record"}'),
('public', 'license_action', '{"graph": "record"}'),
('public', 'personnel', '{"graph": "record"}'),
('public', 'personnel_education', '{"graph": "record"}'),
('public', 'personnel_photo', '{"graph": "record"}'),
('public', 'review_links', '{"graph": "record"}'),
('public', 'review_personnel', '{"graph": "record"}'),
('public', 'reviews', '{"graph": "record"}');

-- Validates the table roles and returns every edge of the foreign-key graph
-- (design "Direction"). Table names are schema-qualified.
--
-- Nodes are the root, record and reference tables. root tables are at
-- distance 0; a table's distance is the fewest foreign-key hops from a root,
-- counting keys in either direction, with no hop leaving a reference table.
-- A key is an edge from the table at the smaller distance to the table at the
-- larger one; a key between equal distances is not an edge, and no edge
-- leaves a reference table except its self-reference, which is returned with
-- from_table = to_table and the table's distance. A record table's
-- self-reference is not an edge. distance is the distance of to_table.
--
-- Raises, naming the table, when a table in public has no role, a role is
-- invalid or names a missing table, a node table lacks a one-column primary
-- key, or a record or reference table has no distance.
create function meta.check_graph()
returns table (
    constraint_name text,
    from_table text,
    to_table text,
    key_table text,
    key_columns text[],
    referenced_columns text[],
    distance integer
)
language plpgsql
stable
as $$
#variable_conflict use_column
declare
    -- Tables this change drops in a later migration. They have no role until
    -- then; the migration that drops them removes this exception.
    tables_dropped_later constant text[] := array[
        'public.build_page_payload',
        'public.agency_zip_index',
        'public.location_path_closure'
    ];
    -- The node tables, in parallel arrays ordered by name.
    node_oid oid[];
    node_name text[];
    node_graph text[];
    node_distance integer[];
    -- The node tables a hop may leave: root and record.
    hop_source oid[];
    fault record;
begin
    for fault in
        select format('%I.%I', n.nspname, c.relname) as table_name
        from pg_catalog.pg_class as c
        inner join pg_catalog.pg_namespace as n on c.relnamespace = n.oid
        where
            n.nspname = 'public'
            and c.relkind in ('r', 'p')
            and not exists (
                select 1
                from pg_catalog.pg_depend as d
                where
                    d.classid = 'pg_catalog.pg_class'::regclass
                    and d.objid = c.oid
                    and d.deptype = 'e'
            )
            and not exists (
                select 1
                from meta.catalog as role
                where
                    role.schema_name = n.nspname
                    and role.table_name = c.relname
                    and role.column_name = ''
            )
            and format('%I.%I', n.nspname, c.relname)
            <> all(tables_dropped_later)
        order by 1
        limit 1
    loop
        raise exception 'meta.check_graph: table % has no graph role',
            fault.table_name;
    end loop;

    for fault in
        select
            format('%I.%I', role.schema_name, role.table_name) as table_name,
            role.properties ->> 'graph' as graph
        from meta.catalog as role
        where
            role.column_name = ''
            and (
                role.properties ->> 'graph' is null
                or role.properties ->> 'graph'
                not in ('root', 'record', 'reference', 'operational')
            )
        order by 1
        limit 1
    loop
        raise exception 'meta.check_graph: table % has invalid graph role %',
            fault.table_name, coalesce(fault.graph, 'null');
    end loop;

    for fault in
        select format('%I.%I', role.schema_name, role.table_name) as table_name
        from meta.catalog as role
        where
            role.column_name = ''
            and not exists (
                select 1
                from pg_catalog.pg_class as c
                inner join pg_catalog.pg_namespace as n
                    on c.relnamespace = n.oid
                where
                    n.nspname = role.schema_name
                    and c.relname = role.table_name
                    and c.relkind in ('r', 'p')
            )
        order by 1
        limit 1
    loop
        raise exception 'meta.check_graph: catalog row % names a missing table',
            fault.table_name;
    end loop;

    select
        array_agg(node.table_oid order by node.table_name),
        array_agg(node.table_name order by node.table_name),
        array_agg(node.graph order by node.table_name)
    into node_oid, node_name, node_graph
    from (
        select
            c.oid as table_oid,
            format('%I.%I', n.nspname, c.relname) as table_name,
            role.properties ->> 'graph' as graph
        from meta.catalog as role
        inner join pg_catalog.pg_namespace as n
            on role.schema_name = n.nspname
        inner join pg_catalog.pg_class as c
            on
                n.oid = c.relnamespace
                and role.table_name = c.relname
        where
            role.column_name = ''
            and role.properties ->> 'graph' in ('root', 'record', 'reference')
    ) as node;

    for fault in
        select node.table_name
        from unnest(node_oid, node_name) as node (table_oid, table_name)
        where not exists (
            select 1
            from pg_catalog.pg_constraint as pk
            where
                pk.conrelid = node.table_oid
                and pk.contype = 'p'
                and cardinality(pk.conkey) = 1
        )
        order by 1
        limit 1
    loop
        raise exception
            'meta.check_graph: table % has no one-column primary key',
            fault.table_name;
    end loop;

    select array_agg(node.table_oid)
    into hop_source
    from unnest(node_oid, node_graph) as node (table_oid, graph)
    where node.graph <> 'reference';

    -- Distances by a breadth-first walk from the roots over foreign keys
    -- between different node tables, in either direction, leaving only root
    -- and record tables. walk is bounded by the number of nodes.
    select array_agg(reached.distance order by node.position)
    into node_distance
    from unnest(node_oid) with ordinality as node (table_oid, position)
    left join (
        with recursive
        hop (from_oid, to_oid) as (
            select con.conrelid, con.confrelid
            from pg_catalog.pg_constraint as con
            where
                con.contype = 'f'
                and con.conrelid <> con.confrelid
                and con.conrelid = any(hop_source)
                and con.confrelid = any(node_oid)
            union
            select con.confrelid, con.conrelid
            from pg_catalog.pg_constraint as con
            where
                con.contype = 'f'
                and con.conrelid <> con.confrelid
                and con.confrelid = any(hop_source)
                and con.conrelid = any(node_oid)
        ),
        walk (table_oid, distance) as (
            select root.table_oid, 0
            from unnest(node_oid, node_graph) as root (table_oid, graph)
            where root.graph = 'root'
            union
            select hop.to_oid, walk.distance + 1
            from walk
            inner join hop on walk.table_oid = hop.from_oid
            where walk.distance < cardinality(node_oid)
        )
        select walk.table_oid, min(walk.distance) as distance
        from walk
        group by walk.table_oid
    ) as reached on node.table_oid = reached.table_oid;

    for fault in
        select node.table_name
        from unnest(node_name, node_distance) as node (table_name, distance)
        where node.distance is null
        order by 1
        limit 1
    loop
        raise exception 'meta.check_graph: table % has no distance',
            fault.table_name;
    end loop;

    return query
    with
    node as (
        select *
        from unnest(node_oid, node_name, node_graph, node_distance)
            as node (table_oid, table_name, graph, distance)
    ),

    oriented as (
        -- Each key between two different tables at different distances,
        -- from the smaller distance to the larger.
        select
            con.oid as constraint_oid,
            case
                when key_node.distance < referenced_node.distance
                    then key_node.table_oid
                else referenced_node.table_oid
            end as from_oid,
            case
                when key_node.distance < referenced_node.distance
                    then referenced_node.table_oid
                else key_node.table_oid
            end as to_oid,
            greatest(key_node.distance, referenced_node.distance) as distance
        from pg_catalog.pg_constraint as con
        inner join node as key_node on con.conrelid = key_node.table_oid
        inner join node as referenced_node
            on con.confrelid = referenced_node.table_oid
        where
            con.contype = 'f'
            and con.conrelid <> con.confrelid
            and key_node.distance <> referenced_node.distance
        union all
        -- Each reference table's self-reference.
        select con.oid, node.table_oid, node.table_oid, node.distance
        from pg_catalog.pg_constraint as con
        inner join node on con.conrelid = node.table_oid
        where
            con.contype = 'f'
            and con.conrelid = con.confrelid
            and node.graph = 'reference'
    )

    select
        con.conname::text,
        from_node.table_name,
        to_node.table_name,
        key_node.table_name,
        array(
            select attribute.attname::text
            from unnest(con.conkey) with ordinality as k (attnum, position)
            inner join pg_catalog.pg_attribute as attribute
                on
                    con.conrelid = attribute.attrelid
                    and k.attnum = attribute.attnum
            order by k.position
        ),
        array(
            select attribute.attname::text
            from unnest(con.confkey) with ordinality as k (attnum, position)
            inner join pg_catalog.pg_attribute as attribute
                on
                    con.confrelid = attribute.attrelid
                    and k.attnum = attribute.attnum
            order by k.position
        ),
        oriented.distance
    from oriented
    inner join pg_catalog.pg_constraint as con
        on oriented.constraint_oid = con.oid
    inner join node as from_node on oriented.from_oid = from_node.table_oid
    inner join node as to_node on oriented.to_oid = to_node.table_oid
    inner join node as key_node on con.conrelid = key_node.table_oid
    where
        from_node.graph <> 'reference'
        or oriented.from_oid = oriented.to_oid
    order by oriented.distance, con.conname;
end;
$$;
