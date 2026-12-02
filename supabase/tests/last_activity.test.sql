begin;
select plan(8);

insert into auth.users (id, email, instance_id, aud, role) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.dev', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');

create temp table t (ws uuid, stage uuid, stage2 uuid, app uuid, ev uuid);
grant all on t to authenticated, service_role;
insert into t default values;

set local role service_role;
select public.create_personal_workspace('00000000-0000-0000-0000-00000000000a', 'a@test.dev');
update t set ws = (select id from public.workspaces where owner_id = '00000000-0000-0000-0000-00000000000a');
update t set stage = (select id from public.stages s where s.workspace_id = t.ws order by position limit 1),
             stage2 = (select id from public.stages s where s.workspace_id = t.ws order by position offset 1 limit 1);
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated","email":"a@test.dev","app_metadata":{"provider":"google"}}';

-- Vietnam midnight of a date
create function pg_temp.vn(d date) returns timestamptz language sql as $$ select d::timestamp at time zone 'Asia/Ho_Chi_Minh' $$;

-- An application entered today for a job applied for 16 days ago
insert into public.applications (workspace_id, company, position, stage_id, applied_at)
  select ws, 'Acme', 'Data Analyst', stage, current_date - 16 from t;
update t set app = (select id from public.applications limit 1);
select is((select last_activity_at from public.applications), pg_temp.vn(current_date - 16),
  'a late entry counts from its applied date, not from when it was typed in');

update public.applications set last_activity_at = now(), next_action = 'Follow up';
select is((select last_activity_at from public.applications), pg_temp.vn(current_date - 16),
  'writing now() directly is overridden');

insert into public.stage_events (application_id, stage_id, event_date, type) select app, stage, current_date - 3, 'note' from t;
update t set ev = (select id from public.stage_events where event_date = current_date - 3);
select is((select last_activity_at from public.applications), pg_temp.vn(current_date - 3),
  'a timeline event moves it to the event date');

update public.stage_events set event_date = current_date - 5 where id = (select ev from t);
select is((select last_activity_at from public.applications), pg_temp.vn(current_date - 5),
  'editing the event date recomputes it');

delete from public.stage_events where id = (select ev from t);
select is((select last_activity_at from public.applications), pg_temp.vn(current_date - 16),
  'removing the event falls back to the applied date');

insert into public.stage_events (application_id, stage_id, event_date, type) select app, stage, current_date + 7, 'interview' from t;
select ok((select last_activity_at from public.applications) <= now(),
  'a scheduled future interview does not push it into the future');
delete from public.stage_events where event_date = current_date + 7;

select lives_ok($$ select public.move_application((select app from t), (select stage2 from t), current_date - 1) $$,
  'moving stage still works');
select is((select last_activity_at from public.applications), pg_temp.vn(current_date - 1),
  'a stage move counts from its date');

select * from finish();
rollback;
