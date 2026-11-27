-- Microsoft 365 integration: settings in the database, SCIM provisioning, mail notifications.

-- Settings edited in the admin UI (secrets are stored encrypted, see settings.ts)
create table settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- SCIM: Entra userPrincipalName and externalId (ideally the Entra object id)
alter table users add column upn text;
alter table users add column external_id text;
create unique index users_external_id on users(external_id) where external_id is not null;
create index users_upn on users(lower(upn)) where upn is not null;

-- API keys can now also be SCIM bearer tokens
alter table api_keys drop constraint api_keys_scope_check;
alter table api_keys add constraint api_keys_scope_check check (scope in ('screen', 'scim'));

-- Series days that lost their desk: remember whether the user was notified by mail
alter table bookings add column conflict_notified boolean not null default false;
