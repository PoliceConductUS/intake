-- The approved foreign-key graph (publish-from-selected-agencies, design
-- "The approved graph"). The walk follows only these rows. Only a migration
-- that `npm run cli -- graph approve` writes changes them; CI fails when
-- meta.check_graph() returns a different graph.
--
-- Table names are schema-qualified (public.agency). key_table declares the
-- key; key_columns are in conkey order and referenced_columns in confkey
-- order. distance is the distance of to_table. A reference table's
-- self-reference has from_table = to_table.
create table meta.approved_edge (
    constraint_name text not null,
    from_table text not null,
    to_table text not null,
    key_table text not null,
    key_columns text[] not null,
    referenced_columns text[] not null,
    distance integer not null,
    primary key (constraint_name, key_table)
);
