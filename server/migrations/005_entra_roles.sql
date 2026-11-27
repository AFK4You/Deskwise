-- App roles assigned in Entra ID (via SCIM "roles" or the "roles" claim of the SSO token).
-- The admin role is derived from them; local users keep their role.
alter table users add column entra_roles text[];
