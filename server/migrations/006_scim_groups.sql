-- Groups pushed by Entra SCIM provisioning ("Provision Microsoft Entra ID Groups").
-- Stored so provisioning works with group sync switched on; admin rights still come from app roles.
create table scim_groups (
  id serial primary key,
  external_id text unique,
  display_name text not null,
  created_at timestamptz not null default now()
);
create table scim_group_members (
  group_id int not null references scim_groups(id) on delete cascade,
  user_id int not null references users(id) on delete cascade,
  primary key (group_id, user_id)
);
