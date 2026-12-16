#!/usr/bin/env bash
# Roda migrações + testes RLS num Postgres local (porta 54329, socket /tmp).
set -euo pipefail
cd "$(dirname "$0")/../.."
P="psql -h ${PGHOST:-/tmp} -p ${PGPORT:-54329} -U postgres -v ON_ERROR_STOP=1 -q"
$P -c "drop database if exists checklist_test" -c "create database checklist_test"
$P -d checklist_test -f tests/sql/00_supabase_stub.sql
for f in supabase/migrations/*.sql; do $P -d checklist_test -f "$f"; done
$P -d checklist_test -f tests/sql/10_rls_tests.sql 2>&1 | sed 's/^psql:[^:]*:[0-9]*: //'
