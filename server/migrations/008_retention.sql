-- Data retention: remember when a user was deactivated – inactive users are deleted
-- after a configurable time (Verwaltung → Datenschutz).
alter table users add column deactivated_at timestamptz;

-- users that are already inactive start their grace period now
update users set deactivated_at = now() where not active;
