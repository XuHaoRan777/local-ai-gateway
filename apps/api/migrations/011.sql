create table voice_designs (
  owner text not null,
  id uuid not null,
  call_id uuid not null unique references calls(id),
  alias text not null,
  connection_id uuid not null,
  upstream text not null,
  target_version text not null,
  provider_voice_id text unique,
  status text not null check (status in ('creating','pending','ready','rejected','unavailable','failed','unknown','deleted')),
  remote_deletion text not null default 'not_requested'
    check (remote_deletion in ('not_requested','not_sent','pending','deleted','failed','unknown')),
  created_at timestamptz not null default clock_timestamp(),
  checked_at timestamptz,
  primary key (owner,id),
  check ((status='deleted') = (remote_deletion<>'not_requested')),
  check (status not in ('pending','ready','rejected','unavailable') or provider_voice_id is not null)
);
insert into migrations values (11);
