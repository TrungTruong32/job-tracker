begin;
select plan(19);

-- A = owner, B = invited member of A's workspace, C = outsider
insert into auth.users (id, email, instance_id, aud, role) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.dev', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.dev', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-00000000000c', 'c@test.dev', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');

create temp table t (ws uuid, ws_c uuid, tok uuid, app uuid);
grant all on t to authenticated, service_role;
insert into t default values;

set local role service_role;
select public.create_personal_workspace('00000000-0000-0000-0000-00000000000a', 'a@test.dev');
select public.create_personal_workspace('00000000-0000-0000-0000-00000000000c', 'c@test.dev');
update t set ws = (select id from public.workspaces where owner_id = '00000000-0000-0000-0000-00000000000a'),
             ws_c = (select id from public.workspaces where owner_id = '00000000-0000-0000-0000-00000000000c');
insert into public.workspace_members (workspace_id, email, user_id, role)
  select ws, 'b@test.dev', '00000000-0000-0000-0000-00000000000b', 'member' from t;
delete from public.app_flags;
set local role authenticated;

-- ---------- A: owner ----------
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated","email":"a@test.dev","app_metadata":{"provider":"google"}}';

select lives_ok($$ insert into public.api_tokens (workspace_id, user_id, name, prefix, token_hash, scopes, expires_at)
  select ws, '00000000-0000-0000-0000-00000000000a', 'Claude', 'jt_aaaaa', repeat('a', 64), '{apps:read,apps:write}', now() + interval '90 days' from t $$,
  'owner creates a token for own workspace');
update t set tok = (select id from public.api_tokens limit 1);
select is((select count(*)::int from public.api_tokens), 1, 'owner sees own token');

select throws_ok($$ insert into public.api_tokens (workspace_id, user_id, name, prefix, token_hash, scopes, expires_at)
  select ws, '00000000-0000-0000-0000-00000000000c', 'x', 'jt_bbbbb', repeat('b', 64), '{apps:read}', now() + interval '30 days' from t $$,
  null, 'cannot create a token for another user');
select throws_ok($$ insert into public.api_tokens (workspace_id, user_id, name, prefix, token_hash, scopes, expires_at)
  select ws_c, '00000000-0000-0000-0000-00000000000a', 'x', 'jt_bbbbb', repeat('b', 64), '{apps:read}', now() + interval '30 days' from t $$,
  null, 'cannot create a token in a workspace one does not own');
select throws_ok($$ insert into public.api_tokens (workspace_id, user_id, name, prefix, token_hash, scopes, expires_at)
  select ws, '00000000-0000-0000-0000-00000000000a', 'x', 'jt_bbbbb', repeat('b', 64), '{apps:read}', now() + interval '400 days' from t $$,
  null, 'expiry is capped at 366 days');
select throws_ok($$ insert into public.api_tokens (workspace_id, user_id, name, prefix, token_hash, scopes, expires_at)
  select ws, '00000000-0000-0000-0000-00000000000a', 'x', 'jt_bbbbb', repeat('b', 64), '{admin}', now() + interval '30 days' from t $$,
  null, 'unknown scope is rejected');
select throws_ok($$ insert into public.api_tokens (workspace_id, user_id, name, prefix, token_hash, scopes, expires_at)
  select ws, '00000000-0000-0000-0000-00000000000a', 'x', 'jt_bbbbb', 'not-a-hash', '{apps:read}', now() + interval '30 days' from t $$,
  null, 'token_hash must be sha256 hex');
select throws_ok($$ insert into public.api_tokens (workspace_id, user_id, name, prefix, token_hash, scopes, expires_at, revoked_at)
  select ws, '00000000-0000-0000-0000-00000000000a', 'x', 'jt_bbbbb', repeat('b', 64), '{apps:read}', now() + interval '30 days', now() from t $$,
  null, 'cannot insert pre-revoked or pre-used rows');

insert into public.api_tokens (workspace_id, user_id, name, prefix, token_hash, scopes, expires_at)
  select ws, '00000000-0000-0000-0000-00000000000a', 'n' || i, 'jt_' || i, repeat(i::text, 64), '{apps:read}', now() + interval '30 days'
  from t, generate_series(1, 4) i;
select throws_ok($$ insert into public.api_tokens (workspace_id, user_id, name, prefix, token_hash, scopes, expires_at)
  select ws, '00000000-0000-0000-0000-00000000000a', 'sixth', 'jt_66666', repeat('f', 64), '{apps:read}', now() + interval '30 days' from t $$,
  null, 'at most 5 active tokens per workspace');

update public.api_tokens set expires_at = now() + interval '1000 days';
select is((select count(*)::int from public.api_tokens where expires_at > now() + interval '400 days'), 0, 'owner cannot update tokens directly');

-- ---------- B: member, C: outsider ----------
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated","email":"b@test.dev","app_metadata":{"provider":"google"}}';
select is((select count(*)::int from public.api_tokens), 0, 'member does not see owner tokens');

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000c","role":"authenticated","email":"c@test.dev","app_metadata":{"provider":"google"}}';
select is((select count(*)::int from public.api_tokens), 0, 'outsider does not see tokens');
select public.revoke_api_token((select tok from t));
select throws_ok($$ insert into public.api_audit (workspace_id, token_id, tool, ok) select ws, tok, 'x', true from t $$,
  null, 'clients cannot write audit rows');

-- ---------- server ----------
set local role service_role;
select is((select revoked_at from public.api_tokens where id = (select tok from t)), null, 'outsider could not revoke the token');
select lives_ok($$ insert into public.api_audit (workspace_id, token_id, tool, ok, before) select ws, tok, 'update_application', true, '{"notes":"old"}' from t $$,
  'server writes audit rows');
insert into public.applications (workspace_id, company, position, stage_id)
  select ws, 'Acme', 'AI Engineer', (select id from public.stages where workspace_id = t.ws order by position limit 1) from t;
update t set app = (select id from public.applications limit 1);
select throws_ok($$ insert into public.stage_events (application_id, type, via) select app, 'note', 'x' from t $$,
  null, 'via only accepts mcp');
set local role authenticated;

-- ---------- A again ----------
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated","email":"a@test.dev","app_metadata":{"provider":"google"}}';
select is((select count(*)::int from public.api_audit), 1, 'owner reads audit rows');
select public.revoke_api_token((select tok from t));
select isnt((select revoked_at from public.api_tokens where id = (select tok from t)), null, 'owner revokes own token');

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000c","role":"authenticated","email":"c@test.dev","app_metadata":{"provider":"google"}}';
select is((select count(*)::int from public.api_audit), 0, 'outsider cannot read audit rows');

select * from finish();
rollback;
