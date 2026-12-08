-- "Büro" always needs a desk.

-- Future office entries without a desk are removed. Series fill these days again with
-- their own desk as soon as it is free; manual entries have to be booked again.
delete from bookings where status = 'office' and desk_id is null and day >= current_date;

-- Series with "Büro" but no desk: use the person's Stammplatz, otherwise the series ends.
update recurring_rules r set am_desk_id = u.default_desk_id
  from users u where u.id = r.user_id and r.am_status = 'office' and r.am_desk_id is null;
update recurring_rules r set pm_desk_id = u.default_desk_id
  from users u where u.id = r.user_id and r.pm_status = 'office' and r.pm_desk_id is null;
delete from recurring_rules
  where (am_status = 'office' and am_desk_id is null) or (pm_status = 'office' and pm_desk_id is null);
alter table recurring_rules add constraint recurring_rules_office_desk
  check ((am_status <> 'office' or am_desk_id is not null) and (pm_status <> 'office' or pm_desk_id is not null));

-- A series day whose desk is taken by an older series now stays empty (no booking row).
-- Remembers which of these days the owner has already been told about by mail.
create table series_conflicts (
  rule_id int not null references recurring_rules(id) on delete cascade,
  day date not null,
  slot text not null check (slot in ('am', 'pm')),
  primary key (rule_id, day, slot)
);
alter table bookings drop column conflict_notified;
