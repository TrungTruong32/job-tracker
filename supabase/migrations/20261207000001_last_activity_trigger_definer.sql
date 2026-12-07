-- Deleting a user cascades into stage_events as supabase_auth_admin, which has no rights on
-- public.applications: the after-delete trigger's recompute failed and so did the user delete.
-- The trigger only recomputes a derived column for the rows it was handed, so it runs as owner.
alter function public.stage_events_refresh_last_activity() security definer;
revoke execute on function public.stage_events_refresh_last_activity() from public, anon, authenticated;
