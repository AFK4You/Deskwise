create table teams (
  id serial primary key,
  name text not null unique,
  created_at timestamptz not null default now()
);

create table users (
  id serial primary key,
  email text not null unique,
  name text not null,
  team_id int references teams(id) on delete set null,
  role text not null default 'user' check (role in ('user', 'admin')),
  password_hash text,
  oidc_sub text unique,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table sessions (
  id_hash text primary key,
  user_id int not null references users(id) on delete cascade,
  expires_at timestamptz not null
);
create index sessions_user on sessions(user_id);

create table rooms (
  id serial primary key,
  name text not null unique,
  location text,
  sort int not null default 0
);

create table desks (
  id serial primary key,
  room_id int not null references rooms(id) on delete cascade,
  name text not null,
  active boolean not null default true,
  unique (room_id, name)
);

create table recurring_rules (
  id serial primary key,
  user_id int not null references users(id) on delete cascade,
  weekday smallint not null check (weekday between 1 and 5),
  am_status text not null,
  am_desk_id int references desks(id) on delete set null,
  pm_status text not null,
  pm_desk_id int references desks(id) on delete set null,
  valid_from date not null,
  created_at timestamptz not null default now(),
  unique (user_id, weekday)
);

-- One row per user, day and half-day slot. A full day is two rows with the same status.
create table bookings (
  user_id int not null references users(id) on delete cascade,
  day date not null,
  slot text not null check (slot in ('am', 'pm')),
  status text not null check (status in ('office', 'home', 'vacation', 'out', 'absent', 'holiday', 'school', 'unknown')),
  desk_id int references desks(id) on delete set null,
  rule_id int references recurring_rules(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (user_id, day, slot),
  check (status = 'office' or desk_id is null)
);
-- The database guarantees a desk can never be double booked.
create unique index bookings_desk_unique on bookings(desk_id, day, slot) where desk_id is not null;
create index bookings_day on bookings(day);
create index bookings_rule on bookings(rule_id) where rule_id is not null;

create table holidays (
  day date primary key,
  name text not null
);
