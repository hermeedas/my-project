-- Run ONCE by the PostgreSQL DBA against a FRESH, EMPTY Runflare database.
-- psql prompts for both passwords via \password so secrets are not embedded in
-- this file or passed in command-line arguments. Do not commit the filled file.
--
-- Existing/non-empty databases are deliberately refused: changing ownership
-- there is a separate, reviewed DBA migration and must not be guessed here.
\set ON_ERROR_STOP on

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_tables WHERE schemaname = 'public'
  ) OR EXISTS (
    SELECT 1 FROM pg_catalog.pg_type t JOIN pg_catalog.pg_namespace n ON n.oid=t.typnamespace
    WHERE n.nspname='public' AND t.typtype='e'
  ) THEN
    RAISE EXCEPTION 'Runflare role bootstrap accepts only an empty public schema; existing database needs reviewed adoption';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=current_user AND rolsuper
  ) THEN
    RAISE EXCEPTION 'Runflare role bootstrap requires a DBA/superuser session';
  END IF;
END
$$;

CREATE ROLE karixo_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
\password karixo_migrator
CREATE ROLE karixo_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
\password karixo_runtime

SELECT 'CREATE ROLE authenticated NOLOGIN NOSUPERUSER NOBYPASSRLS'
WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='authenticated')
\gexec

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname='authenticated' AND (rolcanlogin OR rolsuper OR rolbypassrls)
  ) THEN
    RAISE EXCEPTION 'authenticated must be NOLOGIN, NOSUPERUSER and NOBYPASSRLS';
  END IF;
END
$$;

SELECT format('ALTER DATABASE %I OWNER TO karixo_migrator', current_database()) \gexec
ALTER SCHEMA public OWNER TO karixo_migrator;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO karixo_migrator;
SELECT format('GRANT CONNECT ON DATABASE %I TO karixo_runtime', current_database()) \gexec
GRANT USAGE ON SCHEMA public TO karixo_runtime;

-- Migration 0062 grants the runtime role only on its explicit application
-- relation allowlist. There are intentionally no schema-wide default grants;
-- every future table/sequence requires an explicit reviewed grant in its SQL
-- migration.
\echo 'Runflare DB roles prepared. Store karixo_runtime URL as DATABASE_URL; store karixo_migrator URL only as MIGRATION_DATABASE_URL.'
