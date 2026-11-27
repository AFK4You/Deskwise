-- false = pure admin account: can manage Deskwise but does not appear in the planning
-- (week view, office screen, reminders, series). Set by hand or from Entra app roles.
alter table users add column planning boolean not null default true;
