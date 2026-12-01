#!/bin/sh
# Trackarr: create the application role when the data directory is first
# created (/docker-entrypoint-initdb.d). The app and the tracker connect with
# this role: it owns the application database and nothing else. It is not a
# superuser and cannot create roles or databases, so a SQL injection never
# reaches COPY ... FROM PROGRAM or the files of the server. The superuser
# (POSTGRES_USER) stays for administration and backups.
#
# Does nothing when no separate role is configured (APP_DB_USER unset or equal
# to POSTGRES_USER): installs from before the split keep working, until
# scripts/db-split-role.sh moves them over.
#
# The entrypoint may source this file or run it: no "exit", no "set".

if [ -n "${APP_DB_USER:-}" ] && [ "${APP_DB_USER}" != "${POSTGRES_USER}" ] && [ -n "${APP_DB_PASSWORD:-}" ]; then
    echo "trackarr: creating the application role ${APP_DB_USER}"
    # The password is read from this container's environment by psql itself
    # (\getenv): it is on no command line, and logging is switched off for the
    # session so that it does not reach the server log either.
    psql -v ON_ERROR_STOP=1 --no-psqlrc --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv app_role APP_DB_USER
\getenv app_password APP_DB_PASSWORD
SET log_statement = 'none';
SET log_min_duration_statement = -1;
SET log_min_error_statement = 'panic';
SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L',
              :'app_role', :'app_password') \gexec
-- Owner of the database: it creates and alters its own tables (migrations).
-- The public schema follows the database owner (pg_database_owner).
SELECT format('ALTER DATABASE %I OWNER TO %I', current_database(), :'app_role') \gexec
-- No way into the other databases of this server
REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;
REVOKE CONNECT ON DATABASE template1 FROM PUBLIC;
SQL
fi
