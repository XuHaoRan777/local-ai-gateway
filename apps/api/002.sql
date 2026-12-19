-- Existing project tokens must not gain new billable capabilities on upgrade.
alter table tokens add column if not exists scopes text[] not null default array['image'];
insert into migrations values (2) on conflict do nothing;
