begin;
select plan(5);

-- No function in public may be called without signing in: anon only reaches the database
-- through PostgREST, so every RPC it can execute is attack surface.
select is(
  (select coalesce(string_agg(p.proname, ', ' order by p.proname), '')
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')),
  '',
  'anon can execute no public function');

select ok(not has_function_privilege('anon', 'public.invite_member(uuid, text)', 'execute'), 'anon cannot invite');
select ok(not has_function_privilege('anon', 'public.ensure_user_setup()', 'execute'), 'anon cannot run user setup');

-- Signed-in users keep what the app needs.
select ok(has_function_privilege('authenticated', 'public.move_application(uuid, uuid, date)', 'execute'),
  'authenticated still moves applications');

-- A function created later must not be callable by anon either (default privileges).
create function public.zz_privilege_probe() returns int language sql as $$ select 1 $$;
select ok(not has_function_privilege('anon', 'public.zz_privilege_probe()', 'execute'),
  'new functions are not executable by anon');

select * from finish();
rollback;
