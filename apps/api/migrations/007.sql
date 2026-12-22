create table project_access (
  singleton boolean primary key default true check (singleton),
  isolated boolean not null default false
);
insert into project_access default values;
create table projects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  enabled boolean not null default true,
  revision uuid not null default gen_random_uuid(),
  token_digest text unique
);
insert into migrations values (7);
