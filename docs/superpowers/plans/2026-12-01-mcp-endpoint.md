# MCP endpoint Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let Claude Code log and update job applications through a token-authenticated MCP endpoint at `/api/mcp`.

**Architecture:** Ports-and-adapters. `lib/mcp/core` holds pure classes (token codec, authenticator, application
service, tool runner, request handler) that depend only on interfaces in `ports.ts`; `lib/mcp/supabase` holds the
adapters; `lib/mcp/index.ts` is the single composition root; `app/api/mcp/route.ts` is a 5-line shell. Every core
class is unit-tested against in-memory fakes before it is written (TDD).

**Tech Stack:** Next.js 16.3 route handler (Node runtime), `@modelcontextprotocol/sdk@1.32.2`
(`McpServer` + `WebStandardStreamableHTTPServerTransport`, stateless, JSON responses), zod 4, Supabase, vitest, pgTAP.

**Spec:** `docs/superpowers/specs/2026-12-01-mcp-endpoint-design.md`

## Global Constraints

- Token format `jt_` + 43 base64url chars (32 random bytes); DB stores `sha256` hex only; prefix = first 8 chars.
- Scopes exactly `apps:read`, `apps:write`. Expiry 30 / 90 / 365 days, default 90. Max 5 active tokens per workspace.
- Rate limit 60 calls / 60 s per token. `jd_text` ≤ 50 000 chars; request body ≤ 256 KB.
- Every 401 returns the same body (`{"error":"unauthorized"}`) and `WWW-Authenticate: Bearer`. No stack traces or DB messages leave the server.
- Service-role client is used only inside `lib/mcp/supabase/*` and `lib/supabase/admin.ts`; every `SupabaseTrackerStore` query filters by the token's `workspace_id`.
- No delete tool. Dates use `APP_TZ` (`Asia/Ho_Chi_Minh`) via `dayKey` from `lib/domain.ts`.
- UI copy in Vietnamese, tool descriptions in English.
- Checks before done: `npx vitest run`, `npx tsc --noEmit`, `npx eslint lib components app`, `npx next build`.

## Review Focus

1. A revoked/expired token, or an owner removed from `ALLOWED_EMAILS`, keeps working → authenticator tests (Task 3).
2. A stage/CV/application id from another workspace is accepted → service tests with a foreign id (Task 4) and store scoping test (Task 7).
3. A browser page (DNS rebinding / CSRF) calls the endpoint → request handler rejects any non-empty `Origin` (Task 6).
4. Claude re-logs the same job twice → duplicate test, case/whitespace-insensitive (Task 4).
5. A read-only token calls a write tool → runner scope test (Task 5).

---

### Task 1: Database: tokens, audit, `via`

**Files:**
- Create: `supabase/migrations/20261201000001_api_tokens.sql`
- Create: `supabase/tests/api_tokens.test.sql`
- Modify: `lib/supabase/types.ts` (regenerate with `npm run db:types`, or hand-add the two tables, the RPC and `stage_events.via`)

**Interfaces:**
- Produces: tables `api_tokens(id, workspace_id, user_id, name, prefix, token_hash, scopes text[], expires_at, last_used_at, revoked_at, created_at)`, `api_audit(id, workspace_id, token_id, tool, application_id, ok, error, before jsonb, created_at)` (`before` = previous field values of an update, so an overwrite can be undone); column `stage_events.via text null check (via in ('mcp'))`; RPC `revoke_api_token(p_id uuid) returns void`.

- [ ] **Step 1: Write pgTAP test** `api_tokens.test.sql` asserting (as owner A / member B / outsider C, same setup style as `rls.test.sql`):
  - A inserts a token for own workspace → lives; A sees 1 row; B and C see 0.
  - insert with `user_id` = someone else → throws; insert into a workspace A doesn't own → throws.
  - insert with `expires_at` > created_at + 366 days → throws; scopes `{'admin'}` → throws; `token_hash` not 64 hex → throws.
  - 6th active token in a workspace → throws.
  - `update api_tokens set revoked_at = null` by A → 0 rows changed; `revoke_api_token(id)` by C → no effect; by A → `revoked_at` set.
  - `insert into api_audit` as authenticated → throws; service_role insert → lives; A can select it, C cannot.
  - `stage_events.via = 'x'` → throws.
- [ ] **Step 2: Run** `npx supabase test db` → FAIL (tables missing). Requires Docker; if Docker is unavailable, note it and continue (re-run in Task 9).
- [ ] **Step 3: Write the migration.** RLS on both tables; `api_tokens`: select + insert policies (`user_id = auth.uid() and is_owner(workspace_id)`, insert also requires `revoked_at is null and last_used_at is null`), no update/delete policies; check constraints for the constraints above; `before insert` trigger enforcing 5 active (`revoked_at is null and expires_at > now()`); `revoke_api_token` security definer, `set search_path = ''`, `where id = p_id and user_id = auth.uid()`; grant execute to authenticated. `api_audit`: select policy `is_owner(workspace_id)`, no insert policy; index `(token_id, created_at desc)`. `revoke all on api_tokens, api_audit from anon`.
- [ ] **Step 4: Run** `npx supabase test db` → PASS; then `npm run db:types`.
- [ ] **Step 5: Commit** `git commit -m "Add api_tokens, api_audit and stage_events.via"`

### Task 2: Core types, errors, token codec

**Files:**
- Create: `lib/mcp/core/types.ts`, `lib/mcp/core/errors.ts`, `lib/mcp/core/ports.ts`, `lib/mcp/core/token-codec.ts`
- Test: `lib/mcp/core/token-codec.test.ts`

**Interfaces:**
- Produces:
  - `type Scope = "apps:read" | "apps:write"`; `const SCOPES: readonly Scope[]`
  - `type TokenRecord = { id; workspaceId; userId; scopes: Scope[]; expiresAt: Date; revokedAt: Date | null; lastUsedAt: Date | null }`
  - `type TokenContext = { tokenId; workspaceId; userId; scopes: ReadonlySet<Scope> }`
  - `interface Clock { now(): Date }`; `const systemClock: Clock`
  - `abstract class McpError extends Error { abstract readonly kind: "auth" | "forbidden" | "rate_limited" | "invalid_input" | "not_found"; readonly publicMessage: string }` + subclasses `AuthError`, `ForbiddenError`, `RateLimitError`, `InputError`, `NotFoundError`
  - `class TokenCodec { static generate(): { token: string; hash: string; prefix: string }; static hash(token: string): string; static fromAuthorizationHeader(header: string | null): string | null }`
  - `ports.ts`: `TokenRepository { findByHash(hash): Promise<TokenRecord | null>; touch(id, at: Date): Promise<void> }`, `AccessPolicy { isStillAllowed(userId, workspaceId): Promise<boolean> }`, `RateLimiter { allow(tokenId, now: Date): Promise<boolean> }`, `AuditLog { record(e: AuditEntry): Promise<void> }` with `AuditEntry = { tokenId; workspaceId; tool; applicationId: string | null; ok: boolean; error: string | null; before: Record<string, unknown> | null }`, and `TrackerStore` (Task 4 fills its method list).

- [ ] **Step 1: Failing tests:** `generate()` token matches `/^jt_[A-Za-z0-9_-]{43}$/`, two calls differ, `hash` is 64 hex and equals `TokenCodec.hash(token)`, `prefix === token.slice(0, 8)`; `fromAuthorizationHeader("Bearer jt_…")` returns token; returns `null` for `null`, `"Basic x"`, `"Bearer abc"`, `"Bearer jt_short"`, extra spaces/newline injection `"Bearer jt_…\nX"`. Case-insensitive `bearer` accepted.
- [ ] **Step 2: Run** `npx vitest run lib/mcp/core/token-codec.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** with `node:crypto` `randomBytes(32).toString("base64url")` and `createHash("sha256")`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `"Add MCP core types and token codec"`

### Task 3: TokenAuthenticator

**Files:**
- Create: `lib/mcp/core/authenticator.ts`, `lib/mcp/core/testing/fakes.ts` (in-memory `FakeTokenRepository`, `FakeAccessPolicy`, `FixedClock`)
- Test: `lib/mcp/core/authenticator.test.ts`

**Interfaces:**
- Consumes: Task 2 ports, `TokenCodec`.
- Produces: `class TokenAuthenticator { constructor(repo: TokenRepository, policy: AccessPolicy, clock: Clock); authenticate(authorization: string | null): Promise<TokenContext> }` — throws `AuthError` for every failure.

- [ ] **Step 1: Failing tests:** valid token → context with workspace/user/scopes; missing header, malformed, unknown hash, `revokedAt` set, `expiresAt <= now`, policy returns false → each rejects with `AuthError` and identical `publicMessage`; `touch` called when `lastUsedAt` is null or older than 60 s, not called when 10 s old; repo is never called with the raw token (only the hash).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `"Add token authenticator"`

### Task 4: ApplicationService + input schemas

**Files:**
- Create: `lib/mcp/core/schemas.ts`, `lib/mcp/core/application-service.ts`; extend `testing/fakes.ts` with `InMemoryTrackerStore`
- Modify: `lib/mcp/core/ports.ts` (`TrackerStore`)
- Test: `lib/mcp/core/application-service.test.ts`, `lib/mcp/core/schemas.test.ts`

**Interfaces:**
- Produces:
  - `TrackerStore` (already workspace-scoped): `listStages(): Promise<StageLite[]>`, `listCvs(): Promise<{ id; name; is_default }[]>`, `searchApplications(text: string | null, limit: number): Promise<AppSummary[]>`, `getApplication(id): Promise<AppDetail | null>`, `listEvents(appId): Promise<EventRow[]>`, `listAppsLite(): Promise<AppLite[]>`, `staleDays(): Promise<number>`, `insertApplication(row: NewApplication): Promise<string>`, `updateApplication(id, patch: ApplicationPatch): Promise<Record<string, unknown> | null>` (previous values of the patched fields, `null` if not found), `moveStage(appId, stageId, date: string): Promise<boolean>`, `insertEvent(row: NewEvent): Promise<void>` (store writes `via: "mcp"` on every event).
  - Zod schemas `CreateApplicationInput`, `UpdateApplicationInput`, `MoveStageInput`, `AddEventInput`, `FindApplicationsInput`, `GetApplicationInput` (strings trimmed; company/position 1–200; urls ≤ 2 000 and must be http(s); `jd_text` ≤ 50 000; other text ≤ 2 000; dates `YYYY-MM-DD`; event type `note | interview`).
  - `class ApplicationService { constructor(store: TrackerStore, clock: Clock); listStages(); listCvs(); find(input); get(input); followups(); create(input): Promise<{ id; duplicate: boolean }>; update(input): Promise<{ id; before: Record<string, unknown> }>; move(input); addEvent(input) }`.
- [ ] **Step 1: Failing tests** (`InMemoryTrackerStore` seeded with stages `Applied`(active,0), `Interview`(active,1), `Offer`(offer,2) and CVs `AI CV`(default), `Data CV`):
  - `create` without stage/cv/date → stage `Applied`, cv `AI CV`, `applied_at` = today in APP_TZ (clock `2026-12-01T20:00:00Z` → `2026-12-02`), plus one `stage_change` event.
  - stage by name case-insensitive (`"interview"`) and by id; unknown name or a uuid not in the store → `InputError` listing valid stage names.
  - duplicate: existing `Acme` / `AI Engineer`, input `"  acme "` / `"ai engineer"` → `{ id: existing, duplicate: true }`, no insert; with `force: true` → new id.
  - `move` to the current stage → no event; to another → event; unknown application → `NotFoundError`.
  - `update` with `stage` key present is rejected by the schema; `jd_text` of 50 001 chars → `InputError`; `jd_url` `"javascript:alert(1)"` → `InputError`.
  - `followups` returns the same items as `getTodayItems` for the seeded data.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (service maps `ZodError` → `InputError`; reuses `getTodayItems` and `dayKey`). **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `"Add application service for MCP tools"`

### Task 5: Tool definitions + ToolRunner

**Files:**
- Create: `lib/mcp/core/tools.ts`, `lib/mcp/core/tool-runner.ts`
- Test: `lib/mcp/core/tool-runner.test.ts`

**Interfaces:**
- Produces:
  - `type ToolDefinition = { name: string; title: string; description: string; scope: Scope; input: z.ZodObject; annotations: { readOnlyHint: boolean; destructiveHint: boolean }; run(service: ApplicationService, input: unknown): Promise<ToolOutcome> }` with `type ToolOutcome = { data: unknown; applicationId?: string; before?: Record<string, unknown> }` (`destructiveHint: true` only for `update_application`); `const TOOLS: readonly ToolDefinition[]` with names `list_stages, list_cvs, find_applications, get_application, list_followups, create_application, update_application, move_stage, add_event`.
  - `type ToolResult = { content: [{ type: "text"; text: string }]; structuredContent?: Record<string, unknown>; isError?: boolean }`
  - `class ToolRunner { constructor(ctx: TokenContext, service: ApplicationService, audit: AuditLog); run(tool: ToolDefinition, input: unknown): Promise<ToolResult> }`
- [ ] **Step 1: Failing tests:** read-only context calling `create_application` → `isError`, text mentions `apps:write`, service not called, audit `ok:false`; successful write → audit `ok:true` with `applicationId`; `update_application` → audit `before` holds the old values; `InputError` → `isError` with its public message; unexpected `Error("db exploded at 10.0.0.1")` → generic `"Internal error"` text, raw message not in result but stored in audit `error`; tool names are unique and every write tool has `readOnlyHint:false`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `"Add MCP tool definitions and runner"`

### Task 6: McpRequestHandler (SDK wiring)

**Files:**
- Modify: `package.json` (`npm i @modelcontextprotocol/sdk@1.32.2`)
- Create: `lib/mcp/core/server-factory.ts`, `lib/mcp/core/request-handler.ts`
- Test: `lib/mcp/core/request-handler.test.ts`

**Interfaces:**
- Produces:
  - `function buildMcpServer(runner: ToolRunner, tools: readonly ToolDefinition[]): McpServer` (registers each via `registerTool`, `inputSchema: tool.input.shape`).
  - `type RuntimeFactory = (ctx: TokenContext) => { runner: ToolRunner }`
  - `class McpRequestHandler { constructor(deps: { authenticator: TokenAuthenticator; rateLimiter: RateLimiter; runtime: RuntimeFactory; clock: Clock }); handle(req: Request): Promise<Response> }` — order: Origin check (403 if header present) → method (only POST; else 405) → `content-length` > 256 KB or actual body > 256 KB → 413 → auth (401) → rate limit (429, `Retry-After: 60`) → body read once as text (size check, `JSON.parse`, 400 on bad JSON) → a **fresh `McpServer` and a fresh** `WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })` per request (a server can only `connect()` once) → `handleRequest(req, { parsedBody })`.
- [ ] **Step 1: Failing tests** using fakes and real `Request` objects, all sending `Content-Type: application/json` and `Accept: application/json, text/event-stream` (else 406); two consecutive requests through one handler both succeed; `initialize` JSON-RPC with valid token → 200 and `result.serverInfo.name === "job-tracker"`; `tools/list` → 9 tools; `tools/call create_application` → stored in fake store; no header → 401 + `WWW-Authenticate`; `Origin: https://evil.example` → 403 before auth is called; 300 KB body → 413; limiter false → 429; GET → 405.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `"Add MCP request handler"`

### Task 7: Supabase adapters, composition root, route

**Files:**
- Create: `lib/mcp/supabase/token-repository.ts`, `access-policy.ts`, `audit-log.ts` (implements `AuditLog` and `RateLimiter`), `tracker-store.ts`; `lib/mcp/index.ts`; `app/api/mcp/route.ts`
- Modify: `proxy.ts` (`PUBLIC_PATHS` += `"/api/mcp"`)
- Test: `lib/mcp/supabase/tracker-store.test.ts`

**Interfaces:**
- Produces: `class SupabaseTrackerStore implements TrackerStore { constructor(db: SupabaseClient<Database>, workspaceId: string) }`; `class SupabaseAccessPolicy { constructor(db, allowedEmails: Set<string>) }` (owner row in `workspace_members` + email of `auth.admin.getUserById` in allowlist); `function getMcpHandler(): McpRequestHandler` (lazy singleton; `revalidatePath("/")`, `"/dashboard"`, `/applications/{id}` after writes via a callback passed into the runtime).
- [ ] **Step 1: Failing test:** a recording fake Supabase client (Proxy that logs every chained call per `from(table)` / `rpc`) — call every `SupabaseTrackerStore` method once; assert every `from()` chain contains `eq("workspace_id", WS)` (or inserts with `workspace_id: WS`), and every event insert carries `via: "mcp"`; `moveStage` never calls `rpc("move_application")` (security invoker, no workspace filter: under service role it could move any workspace's row) but updates `applications` filtered by `workspace_id` + `id`, then inserts the event.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** adapters; `route.ts` exports `POST`, `GET`, `DELETE` → `getMcpHandler().handle(req)`, `export const dynamic = "force-dynamic"`. Read `node_modules/next/dist/docs/` route-handler page first. **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `"Wire MCP endpoint to Supabase"`

### Task 8: Token management UI + timeline badge

**Files:**
- Create: `lib/mcp/token-request.ts` (pure), `lib/data/token-actions.ts`, `components/settings/api-tokens-card.tsx`
- Modify: `lib/data/queries.ts` (`getApiTokens()`), `app/(app)/settings/page.tsx` (owner only), `components/detail/timeline.tsx` (badge "via Claude" when `via === "mcp"`), `lib/data/types.ts`
- Test: `lib/mcp/token-request.test.ts`

**Interfaces:**
- Produces: `TokenRequestSchema` (`name` 1–60 trimmed, `days` ∈ {30, 90, 365} default 90); `function claudeAddCommand(baseUrl: string): string` returning exactly `claude mcp add --scope user --transport http job-tracker <baseUrl>/api/mcp --header 'Authorization: Bearer ${JOB_TRACKER_TOKEN}'` (single quotes: the literal `${...}` is stored and expanded by Claude Code at connect time, so the token never lands in `~/.claude.json`); server actions `createApiToken(input): Promise<ActionResult<{ token: string; command: string }>>`, `revokeApiToken(id): Promise<ActionResult>` (user client, RLS; `revoke_api_token` RPC).
- [ ] **Step 1: Failing tests** for `TokenRequestSchema` (61-char name, `days: 7`) and `claudeAddCommand` (trailing slash in base URL stripped).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** schema, actions, card (create dialog shows token once + copy buttons; list: name, prefix, created, expires, last used, Revoke), badge. **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `"Add API token settings and via-Claude badge"`

### Task 9: Verify end to end

- [ ] `npx vitest run`, `npx tsc --noEmit`, `npx eslint lib components app`, `npx next build` → all pass.
- [ ] Check that Claude Code expands `${JOB_TRACKER_TOKEN}` in a user-scope header (throwaway server against local dev; `~/.claude.json` holds the literal, endpoint receives the real token); remove it.
- [ ] With Docker: `npx supabase start`, `npx supabase test db` → pass; `next dev`, create a token in Settings, then `curl` `initialize` / `tools/list` / `create_application` against `http://localhost:3000/api/mcp` (with `Content-Type: application/json` and `Accept: application/json, text/event-stream`); revoke → 401. `npx supabase stop`.
- [ ] Update README (MCP section) and commit `"Document the MCP endpoint"`.
- [ ] Deploy only after Trung confirms (`bash scripts/deploy.sh`, it pushes the migration).
