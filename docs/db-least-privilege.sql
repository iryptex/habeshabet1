-- LIMITED DATABASE USER for the running website.
-- Why: if the website is ever hacked, the attacker only gets what this user may do.
-- This user can NOT change table structure, can NOT edit or delete ledger rows,
-- and can delete nothing except login sessions.
--
-- Run this ONCE as the owner/admin database user (Neon: SQL Editor), after "npm run db:setup".
-- 1) Change the password below.   2) Re-run the GRANT lines after any future migration adds tables.

CREATE ROLE habeshabet_app LOGIN PASSWORD 'CHANGE-THIS-TO-A-LONG-RANDOM-PASSWORD';

GRANT USAGE ON SCHEMA public TO habeshabet_app;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO habeshabet_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO habeshabet_app;

-- append-only history
REVOKE UPDATE ON ledger, admin_audit, error_log FROM habeshabet_app;
-- migration bookkeeping is for the owner only
REVOKE ALL ON schema_migrations FROM habeshabet_app;
-- the only thing the website ever deletes
GRANT DELETE ON sessions TO habeshabet_app;
