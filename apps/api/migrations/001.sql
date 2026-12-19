create table if not exists migrations(version int primary key);
create table if not exists vault(fingerprint text primary key);
create table if not exists connections(id uuid primary key, cfg jsonb not null, secret text);
create table if not exists models(alias text primary key, cid uuid not null references connections, cfg jsonb not null);
create table if not exists tokens(id uuid primary key default gen_random_uuid(), name text not null, digest text unique not null, enabled boolean default true, created timestamptz default now());
create table if not exists assets(id uuid primary key, owner text not null, path text not null, mime text not null, bytes int not null, hidden boolean default false, created timestamptz default now());
create table if not exists jobs(
 id uuid primary key default gen_random_uuid(),owner text not null, idem text, hash text not null,
 params jsonb not null, model jsonb not null, conn jsonb not null,
 status text not null default 'queued', upstream text, error text, usage jsonb default '{}',
 results uuid[] not null default '{}', refs uuid[] not null, created timestamptz default now(), started timestamptz, ended timestamptz,
 unique(owner,idem)
);
create index if not exists work on jobs(status,created);
create index if not exists history on jobs(owner,created desc);
create index if not exists reference_ids on jobs using gin(refs);
insert into migrations values(1) on conflict do nothing;
