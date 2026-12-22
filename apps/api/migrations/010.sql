alter table calls add column purpose text, add column metrics jsonb;
insert into migrations values (10);
