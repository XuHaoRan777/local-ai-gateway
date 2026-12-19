create table prices (
 alias text primary key references models on delete cascade,
 rate jsonb not null, changed timestamptz not null default now()
);
create table budgets (
 owner text primary key, amount numeric(28,9) not null check(amount >= 0)
);
-- Labels and rates are snapshots. No cascades from deleted projects, connections or models.
create table calls (
 id uuid primary key default gen_random_uuid(), request uuid not null, job uuid unique,
 owner text not null, project text not null, vendor text not null, connection text not null,
 alias text not null, upstream text not null, kind text not null, source text not null,
 started timestamptz not null, month text not null, ended timestamptz,
 status text not null check (status in ('active','succeeded','failed','blocked','interrupted')),
 code text, units jsonb not null, rate jsonb,
 reserved numeric(28,9) check(reserved>=0), cost numeric(28,9) check(cost>=0),
 original numeric(28,9), reconciled timestamptz
);
create index calls_month on calls(month,started desc,id desc);
create index calls_owner on calls(owner,month);
create index calls_pending on calls(status) where status='active';
create table adjustments (
 id bigint generated always as identity primary key, call_id uuid not null references calls,
 previous numeric(28,9), amount numeric(28,9) not null, changed timestamptz not null default now()
);
insert into migrations values (3);
