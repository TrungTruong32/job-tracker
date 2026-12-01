-- Personal access tokens for the MCP endpoint (/api/mcp), plus an audit trail.
--
-- Trust model
-- * The secret is generated on the server and shown once; only its sha256 is stored.
-- * Owners create tokens for their own workspace through RLS; nobody can update a
--   token row directly. Revocation goes through revoke_api_token().
-- * /api/mcp looks tokens up and writes audit rows with the service role.

create table public.api_tokens (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  name text not null check (length(trim(name)) between 1 and 60),
  prefix text not null check (length(prefix) between 4 and 12),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  scopes text[] not null check (cardinality(scopes) > 0 and scopes <@ array['apps:read', 'apps:write']),
  expires_at timestamptz not null,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (expires_at > created_at and expires_at <= created_at + interval '366 days')
);
create index api_tokens_ws_idx on public.api_tokens (workspace_id);

alter table public.api_tokens enable row level security;
revoke all on public.api_tokens from anon;

create policy "owner_select" on public.api_tokens for select to authenticated
  using (user_id = auth.uid() and public.is_owner(workspace_id));
create policy "owner_insert" on public.api_tokens for insert to authenticated
  with check (user_id = auth.uid() and public.is_owner(workspace_id) and revoked_at is null and last_used_at is null);
-- no update / delete policies: rows change only through revoke_api_token() or the server

create or replace function public.api_tokens_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.api_tokens t
       where t.workspace_id = new.workspace_id and t.revoked_at is null and t.expires_at > now()) >= 5 then
    raise exception 'too many active tokens' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger api_tokens_limit before insert on public.api_tokens
  for each row execute function public.api_tokens_limit();

create or replace function public.revoke_api_token(p_id uuid)
returns void language sql security definer set search_path = '' as $$
  update public.api_tokens set revoked_at = now()
   where id = p_id and user_id = auth.uid() and revoked_at is null
$$;
revoke all on function public.revoke_api_token(uuid) from public, anon;
grant execute on function public.revoke_api_token(uuid) to authenticated;

-- audit ------------------------------------------------------------------
create table public.api_audit (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces on delete cascade,
  token_id uuid not null references public.api_tokens on delete cascade,
  tool text not null,
  application_id uuid,          -- no FK: the trail outlives a deleted application
  ok boolean not null,
  error text,
  before jsonb,                 -- previous values of an update, so an overwrite can be undone
  created_at timestamptz not null default now()
);
create index api_audit_token_idx on public.api_audit (token_id, created_at desc);

alter table public.api_audit enable row level security;
revoke all on public.api_audit from anon;
create policy "owner_select" on public.api_audit for select to authenticated
  using (public.is_owner(workspace_id));
-- no insert policy: only the service role writes audit rows

-- events written through MCP are marked so the timeline can show them ----
alter table public.stage_events add column via text check (via in ('mcp'));
