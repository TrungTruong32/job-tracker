-- Functions created after init.sql's blanket revoke (invite_member, ensure_user_setup,
-- move_application and later ones) kept the default EXECUTE grant to PUBLIC and anon.
-- Each one checks the caller itself, but nothing signed-out should reach any RPC at all.
revoke execute on all functions in schema public from public, anon;

-- Same for every function created from now on, by the role that runs migrations.
-- PUBLIC's EXECUTE is a global default, so a per-schema revoke cannot remove it.
alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres in schema public revoke execute on functions from anon;
