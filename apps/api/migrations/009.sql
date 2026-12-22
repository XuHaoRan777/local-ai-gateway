alter table projects
  add column monthly_call_limit integer check (monthly_call_limit >= 0),
  add column concurrent_call_limit integer check (concurrent_call_limit >= 0);
insert into migrations values (9);
