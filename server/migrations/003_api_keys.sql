-- API keys for read-only integrations such as the office screen. Only a SHA-256 hash is stored.
create table api_keys (
  id serial primary key,
  name text not null,
  key_hash text not null unique,
  prefix text not null,
  scope text not null default 'screen' check (scope in ('screen')),
  created_by int references users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
