-- Stammplatz: preferred desk, preselected when booking the office. Several users may share one.
alter table users add column default_desk_id int references desks(id) on delete set null;
