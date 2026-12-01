# MCP endpoint for Claude — design

Date: 2026-12-01 · Status: draft, waiting for approval

## Why

Trung logs every job application in Job Tracker by hand. Claude Code already writes the tailored CV
(`cv-from-jd` skill) and hears about interview invites, so it should log and update applications directly,
without a browser session and without broad database access.

## Goals

- Claude Code can find, create and update applications, move them between stages, and add notes/interviews.
- Access is scoped to one workspace, revocable in one click, and every write is auditable.
- Nothing runs on Trung's machine besides Claude Code itself (remote MCP over HTTP).

## Non-goals

- OAuth / claude.ai web & mobile connectors (option D, later; the tools stay the same, only auth changes).
- Deleting anything, touching settings, AI keys, CVs files, members or workspaces.
- A public REST API for other clients.

## Anti-goals (failure even if it works)

- A leaked or stale token that can read or change more than one workspace, or cannot be revoked.
- The service-role key reachable from any code path not scoped by the token's workspace.
- Claude silently creating duplicate applications.

## Approaches considered

| | Approach | Trade-off | Decision |
|---|---|---|---|
| A | Supabase MCP `execute_sql` | zero code; bypasses RLS, sees every project | rejected |
| B | REST API + local stdio MCP | safe; extra local process to maintain | rejected |
| C | MCP inside the app at `/api/mcp`, Bearer personal access token | safe, one deploy, no local process | **chosen by Trung** |
| D | C + OAuth 2.1 | works on claude.ai/mobile; ~3× the work | later |

## Design

### Tokens (`api_tokens` table, new migration)

- Format `jt_` + 32 random bytes base64url. Shown once at creation; DB stores only `sha256(token)` (unique),
  a display `prefix` (first 8 chars), `name`, `workspace_id`, `user_id`, `scopes text[]` (`apps:read`, `apps:write`),
  `expires_at` (30 / 90 / 365 days, default 90), `last_used_at`, `revoked_at`, `created_at`.
- RLS: a user sees and revokes only their own tokens, and only in workspaces where `is_owner(workspace_id)`.
  Creation goes through a server action (generates the secret server-side, inserts with the user's client).
- Max 5 active tokens per workspace.

### Request auth (`/api/mcp`)

1. `proxy.ts`: add `/api/mcp` to `PUBLIC_PATHS` (the route authenticates itself, like `/api/cron`).
2. Read `Authorization: Bearer jt_…`; hash; look up with the admin client. Reject (401, same message for all cases)
   if missing, unknown, revoked, or expired.
3. Re-check that `user_id` is still the owner of `workspace_id` (`workspace_members`, role `owner`) and that the
   email is still in `ALLOWED_EMAILS`. Otherwise 401.
4. Rate limit: count the token's `api_audit` rows in the last 60 s; above 60 → 429.
5. Update `last_used_at` (at most once per minute).
6. Every tool call gets a `TokenContext { tokenId, workspaceId, scopes }`.

### Data access

- All MCP data code lives in `lib/mcp/` and uses the service-role client only through a `store(ctx)` wrapper whose
  every query is filtered by `ctx.workspaceId`. Referenced ids (stage, CV, application) are checked to belong to
  the workspace before use; composite FKs already enforce it at the DB level.
- Stage moves reuse the same semantics as `move_application` (update stage + `last_activity_at`, insert a
  `stage_change` event).
- New nullable column `stage_events.via text check (via in ('mcp'))`; events written by MCP set `via = 'mcp'` and
  the timeline shows a small "via Claude" badge.
- `api_audit` table: `token_id`, `tool`, `application_id`, `ok`, `error`, `created_at`. Readable by the token owner
  (RLS), written only by the server.

### Tools (Streamable HTTP, stateless)

| Tool | Scope | Behaviour |
|---|---|---|
| `list_stages` | read | id, name, kind, position |
| `list_cvs` | read | id, name, is_default |
| `find_applications` | read | by text (company/position, case-insensitive) or id; returns ≤ 20 with stage name and last activity |
| `get_application` | read | full row + events |
| `list_followups` | read | same rule as the dashboard follow-up list (`lib/followup`) |
| `create_application` | write | company, position, jd_url?, jd_text? (≤ 50 KB), source?, salary?, location?, applied_at? (default today, Asia/Ho_Chi_Minh), stage? (name or id, default first active stage), cv? (name or id, default workspace default CV), next_action?, next_action_due?. If an application with the same company + position (case-insensitive) exists, returns it with `duplicate: true` and creates nothing unless `force: true`. |
| `update_application` | write | patch of the same text/date fields (not stage) |
| `move_stage` | write | application id + stage (name or id), optional date |
| `add_event` | write | application id, type `note` or `interview`, date?, interviewer?, notes?, questions? |

Inputs validated with zod (reusing the field rules from `lib/data/actions.ts`). Each call writes one `api_audit` row
and calls `revalidatePath` for the board, dashboard and application page.

### Settings UI

New card "Claude / API tokens" on `/settings`, owner only: create (name + expiry) → dialog shows the token once with
copy buttons for the token and for the ready-made command:

```
claude mcp add --scope user --transport http job-tracker https://job-tracker-rose-iota.vercel.app/api/mcp --header "Authorization: Bearer ${JOB_TRACKER_TOKEN}"
```

List: name, prefix, created, expires, last used, Revoke button.

### Client setup (Trung's machine)

Token stored in a Windows user env var `JOB_TRACKER_TOKEN` (not in any repo). Claude Code asks before each write
tool unless allowed in settings.

### Library

`mcp-handler` (Vercel) on top of `@modelcontextprotocol/sdk`, stateless mode, Node runtime. Check versions and the
Next 16 route-handler docs in `node_modules/next/dist/docs/` before coding.

## Testing

- vitest: token generate/hash/verify, expiry/revocation, scope checks, rate-limit decision, stage/CV name
  resolution, duplicate detection, zod input limits.
- pgTAP (`supabase/tests`): `api_tokens` / `api_audit` RLS (no cross-user, no member-only access).
- Local end-to-end: `next dev` + local Supabase, create a token in the UI, call the endpoint with the MCP Inspector
  or `claude mcp add` against localhost; then the same on production after deploy.

## Left to the builder

File layout inside `lib/mcp/`, exact error wording (Vietnamese UI, English tool descriptions), badge styling.
