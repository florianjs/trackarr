-- Trackarr: give the application objects of the current database to the
-- application role.
--
-- Run as the PostgreSQL superuser, connected to the application database:
--     psql -v ON_ERROR_STOP=1 -v app_role=NAME -f db-transfer-ownership.sql
-- Used by scripts/db-split-role.sh (installs from before the role split) and
-- by scripts/restore.sh (a restored dump is loaded by the superuser).
--
-- What moves: the database, its schemas, tables, views, sequences, types,
-- functions, statistics objects and large objects that a superuser owns,
-- plus the default privileges a superuser defined. What stays: the objects of
-- extensions (pg_trgm), and anything owned by an ordinary role.
--
-- REASSIGN OWNED cannot do this: it refuses the bootstrap superuser, which
-- also owns the system catalogs. One transaction: all of it or nothing.
-- Safe to run again.

\set ON_ERROR_STOP on
SELECT set_config('trackarr.app_role', :'app_role', false) AS application_role \gset

BEGIN;
-- Changing an owner takes a short exclusive lock on each table: give up
-- rather than queue behind a long query, the caller can simply run it again
SET LOCAL lock_timeout = '15s';

DO $transfer$
DECLARE
    app      text := current_setting('trackarr.app_role');
    app_oid  oid;
    item     record;
    moved    integer := 0;
BEGIN
    SELECT oid INTO app_oid FROM pg_roles WHERE rolname = app;
    IF app_oid IS NULL THEN
        RAISE EXCEPTION 'role "%" does not exist', app;
    END IF;
    IF (SELECT rolsuper FROM pg_roles WHERE oid = app_oid) THEN
        RAISE EXCEPTION 'role "%" is a superuser: the application role must not be one', app;
    END IF;

    -- The database: its owner may create schemas in it and, since
    -- PostgreSQL 15, owns the public schema through pg_database_owner
    IF (SELECT datdba FROM pg_database WHERE datname = current_database()) <> app_oid THEN
        EXECUTE format('ALTER DATABASE %I OWNER TO %I', current_database(), app);
        moved := moved + 1;
    END IF;

    -- Schemas
    FOR item IN
        SELECT n.nspname
        FROM pg_namespace n
        JOIN pg_roles r ON r.oid = n.nspowner
        WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
          AND r.rolsuper
          AND NOT EXISTS (SELECT 1 FROM pg_depend d
                          WHERE d.classid = 'pg_namespace'::regclass AND d.objid = n.oid AND d.deptype = 'e')
    LOOP
        EXECUTE format('ALTER SCHEMA %I OWNER TO %I', item.nspname, app);
        moved := moved + 1;
    END LOOP;

    -- Tables, partitions, views, materialized views, foreign tables, then
    -- the sequences that stand alone (one that belongs to a column follows
    -- its table)
    FOR item IN
        SELECT c.oid, c.relkind, n.nspname, c.relname
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_roles r ON r.oid = c.relowner
        WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
          AND r.rolsuper
          AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
          AND NOT EXISTS (SELECT 1 FROM pg_depend d
                          WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
          AND NOT (c.relkind = 'S' AND EXISTS (
                          SELECT 1 FROM pg_depend d
                          WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid
                            AND d.refclassid = 'pg_class'::regclass AND d.deptype IN ('a', 'i')))
        ORDER BY (c.relkind = 'S'), n.nspname, c.relname
    LOOP
        EXECUTE format('ALTER %s %I.%I OWNER TO %I',
            CASE item.relkind
                WHEN 'S' THEN 'SEQUENCE'
                WHEN 'v' THEN 'VIEW'
                WHEN 'm' THEN 'MATERIALIZED VIEW'
                WHEN 'f' THEN 'FOREIGN TABLE'
                ELSE 'TABLE'
            END, item.nspname, item.relname, app);
        moved := moved + 1;
    END LOOP;

    -- Types: enums, domains, ranges and stand-alone composite types (the row
    -- type of a table and array types follow their parent)
    FOR item IN
        SELECT n.nspname, t.typname
        FROM pg_type t
        JOIN pg_namespace n ON n.oid = t.typnamespace
        JOIN pg_roles r ON r.oid = t.typowner
        WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
          AND r.rolsuper
          AND (t.typtype IN ('e', 'd', 'r')
               OR (t.typtype = 'c' AND (SELECT c.relkind FROM pg_class c WHERE c.oid = t.typrelid) = 'c'))
          AND NOT EXISTS (SELECT 1 FROM pg_depend d
                          WHERE d.classid = 'pg_type'::regclass AND d.objid = t.oid AND d.deptype = 'e')
    LOOP
        EXECUTE format('ALTER TYPE %I.%I OWNER TO %I', item.nspname, item.typname, app);
        moved := moved + 1;
    END LOOP;

    -- Functions, procedures and aggregates
    FOR item IN
        SELECT p.oid::regprocedure::text AS signature
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        JOIN pg_roles r ON r.oid = p.proowner
        WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
          AND r.rolsuper
          AND NOT EXISTS (SELECT 1 FROM pg_depend d
                          WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
    LOOP
        EXECUTE format('ALTER ROUTINE %s OWNER TO %I', item.signature, app);
        moved := moved + 1;
    END LOOP;

    -- Extended statistics
    FOR item IN
        SELECT n.nspname, s.stxname
        FROM pg_statistic_ext s
        JOIN pg_namespace n ON n.oid = s.stxnamespace
        JOIN pg_roles r ON r.oid = s.stxowner
        WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND r.rolsuper
    LOOP
        EXECUTE format('ALTER STATISTICS %I.%I OWNER TO %I', item.nspname, item.stxname, app);
        moved := moved + 1;
    END LOOP;

    -- Large objects
    FOR item IN
        SELECT l.oid
        FROM pg_largeobject_metadata l
        JOIN pg_roles r ON r.oid = l.lomowner
        WHERE r.rolsuper
    LOOP
        EXECUTE format('ALTER LARGE OBJECT %s OWNER TO %I', item.oid, app);
        moved := moved + 1;
    END LOOP;

    -- Default privileges a superuser defined in this database ("whatever I
    -- create later, grant X to Y"): the application role creates the objects
    -- from now on, so the same grants are defined for it
    FOR item IN
        SELECT d.defaclobjtype, n.nspname, a.grantee, a.privilege_type, a.is_grantable
        FROM pg_default_acl d
        JOIN pg_roles r ON r.oid = d.defaclrole AND r.rolsuper
        LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
        CROSS JOIN LATERAL aclexplode(d.defaclacl) a
        WHERE a.grantee <> d.defaclrole AND a.grantee <> app_oid
    LOOP
        EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I %s GRANT %s ON %s TO %s %s',
            app,
            CASE WHEN item.nspname IS NULL THEN '' ELSE format('IN SCHEMA %I', item.nspname) END,
            item.privilege_type,
            CASE item.defaclobjtype
                WHEN 'r' THEN 'TABLES'
                WHEN 'S' THEN 'SEQUENCES'
                WHEN 'f' THEN 'FUNCTIONS'
                WHEN 'T' THEN 'TYPES'
                WHEN 'n' THEN 'SCHEMAS'
            END,
            CASE WHEN item.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(item.grantee)) END,
            CASE WHEN item.is_grantable THEN 'WITH GRANT OPTION' ELSE '' END);
    END LOOP;

    -- Nobody but the owner creates objects in public (already the rule on a
    -- database created by PostgreSQL 15 or later)
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'public') THEN
        REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    END IF;

    RAISE NOTICE 'trackarr: % object(s) given to %', moved, app;
END
$transfer$;

COMMIT;

-- What a superuser still owns outside extensions, by kind (nothing, normally)
SELECT kind, count(*) AS still_owned_by_a_superuser
FROM (
    SELECT 'table, view or sequence' AS kind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_roles r ON r.oid = c.relowner
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND r.rolsuper
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d
                      WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
    UNION ALL
    SELECT 'type'
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    JOIN pg_roles r ON r.oid = t.typowner
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND r.rolsuper
      AND t.typtype IN ('e', 'd', 'r')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d
                      WHERE d.classid = 'pg_type'::regclass AND d.objid = t.oid AND d.deptype = 'e')
    UNION ALL
    SELECT 'function'
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    JOIN pg_roles r ON r.oid = p.proowner
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND r.rolsuper
      AND NOT EXISTS (SELECT 1 FROM pg_depend d
                      WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
    UNION ALL
    SELECT 'schema'
    FROM pg_namespace n
    JOIN pg_roles r ON r.oid = n.nspowner
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND r.rolsuper
      AND NOT EXISTS (SELECT 1 FROM pg_depend d
                      WHERE d.classid = 'pg_namespace'::regclass AND d.objid = n.oid AND d.deptype = 'e')
) AS leftover
GROUP BY kind;
