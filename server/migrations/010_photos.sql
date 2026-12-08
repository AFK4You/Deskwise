-- Profile photos from Entra ID (Microsoft Graph, 96x96). Deleted together with the user.
create table user_photos (
  user_id int primary key references users(id) on delete cascade,
  data bytea not null,
  content_type text not null,
  hash text not null,
  updated_at timestamptz not null default now()
);
