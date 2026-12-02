-- last_activity_at = the latest date the user recorded for an application (applied_at or a
-- timeline event date), not the moment it was typed in. An application added today that was
-- applied for on 16/11 last moved on 16/11: the board shows "16 ngày trước" and follow-up
-- reminders count from that day. Capped at now() so a scheduled future interview does not
-- push it ahead. The triggers own the column: app code that still writes now() is overridden.

create or replace function public.applications_set_last_activity()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.last_activity_at := least(
    now(),
    greatest(new.applied_at, (select max(e.event_date) from public.stage_events e where e.application_id = new.id))::timestamp
      at time zone 'Asia/Ho_Chi_Minh'
  );
  return new;
end $$;

create trigger applications_last_activity before insert or update on public.applications
  for each row execute function public.applications_set_last_activity();

-- Adding, editing or removing a timeline event recomputes its application (only when the value
-- changes, so updated_at is not bumped for nothing). The update fires the trigger above.
create or replace function public.stage_events_refresh_last_activity()
returns trigger language plpgsql set search_path = '' as $$
declare
  ids uuid[] := array_remove(array[
    case when tg_op <> 'DELETE' then new.application_id end,
    case when tg_op <> 'INSERT' then old.application_id end
  ], null);
begin
  update public.applications a
     set last_activity_at = now()
   where a.id = any (ids)
     and a.last_activity_at is distinct from least(
       now(),
       greatest(a.applied_at, (select max(e.event_date) from public.stage_events e where e.application_id = a.id))::timestamp
         at time zone 'Asia/Ho_Chi_Minh'
     );
  return null;
end $$;

create trigger stage_events_last_activity after insert or update or delete on public.stage_events
  for each row execute function public.stage_events_refresh_last_activity();

-- Recompute existing applications (fires the before-update trigger).
update public.applications a
   set last_activity_at = now()
 where a.last_activity_at is distinct from least(
   now(),
   greatest(a.applied_at, (select max(e.event_date) from public.stage_events e where e.application_id = a.id))::timestamp
     at time zone 'Asia/Ho_Chi_Minh'
 );
