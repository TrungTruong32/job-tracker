# Job Tracker

A personal job-search workspace: track applications on a Kanban board, keep every interview round on a timeline, build
tailored one-page CVs from a single profile, and let an LLM summarise job descriptions and score how well a CV fits.
It works on phone, tablet and laptop with the same data (Google sign-in).

![Demo: moving an application, opening it, then the dashboard](docs/screenshots/demo.gif)

> The UI is in Vietnamese. All data in the screenshots is fictional (seeded by `scripts/demo/seed.ts`).

## Features

- **Board**: Kanban or table view, drag-and-drop between custom stages, a "today" panel for overdue follow-ups, search, filters and CSV export.
- **Application detail**: JD, salary, source, CV used, next action with a due date, and a timeline of stage changes, interviews and the questions asked.
- **AI on your own key**: summarise a JD (skills, seniority, salary), score a CV against it, draft the application email from your own template. Works with any OpenAI-compatible provider (OpenRouter, Gemini, Ollama) and falls back along a chain of models.
- **Profile → CV builder**: keep experience, projects, education and skills once, then compose CV documents from them with seven templates, a live PDF preview, a one-page fit check, ATS-style scoring against a JD, and PDF / LaTeX (`.tex`) export.
- **CV import**: paste or upload an existing CV (PDF or `.tex`) and merge it into the profile with duplicate detection.
- **Dashboard**: applications per week, stage funnel, response rate by source and by CV version.
- **Workspaces**: invite someone by email to share a workspace; row-level security keeps every workspace isolated.

| Board (dark) | Phone |
|---|---|
| ![Board in dark mode](docs/screenshots/board-dark.png) | ![Board on a phone](docs/screenshots/board-phone.png) |

| Application | CV builder |
|---|---|
| ![Application detail with AI summary and timeline](docs/screenshots/application.png) | ![CV builder with live preview](docs/screenshots/cv-builder.png) |

| Dashboard | Profile |
|---|---|
| ![Dashboard](docs/screenshots/dashboard.png) | ![Profile](docs/screenshots/profile.png) |

## Stack

Next.js 16 (App Router) · React 19 · Supabase (Postgres, Auth, Storage, RLS) · Tailwind CSS 4 + shadcn/ui · dnd-kit ·
Recharts · @react-pdf/renderer · Zod · Vitest, pgTAP and Playwright.

## Run locally

Requirements: Node 20+, Docker running.

```bash
npm install
npm run db:start            # local Supabase on ports 553xx (API http://127.0.0.1:55321, Studio :55323)
cp .env.example .env.local  # then fill it in from `npx supabase status`
npm run dev                 # http://localhost:3000
```

`.env.local` for local development:

```
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:55321
NEXT_PUBLIC_SUPABASE_ANON_KEY=<ANON_KEY from `npx supabase status`>
SUPABASE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY from `npx supabase status`>
AI_KEY_SECRET=<node -e "console.log(require('crypto').randomBytes(32).toString('base64'))">
ALLOWED_EMAILS=dev@local.test,demo@local.test
NEXT_PUBLIC_DEV_LOGIN=1     # shows an email/password login form; never set this in production
```

Demo data: `npx tsx scripts/demo/seed.ts` creates `demo@local.test` / `demo-password` with the fictional data from the
screenshots. With the dev server running, `npx tsx scripts/demo/capture.ts` regenerates `docs/screenshots/` (the GIF
needs ffmpeg).

## Tests

```bash
npm run test        # unit (Vitest): follow-ups, stats, AI parsing, CV resolve/LaTeX/PDF, crypto, CSV, filters
npm run test:db     # RLS (pgTAP): owner / member / outsider, invites, no cross-workspace references
npm run test:e2e    # Playwright on three viewports (phone 390, tablet 834, laptop 1440); needs the dev server + local Supabase
npm run typecheck && npm run lint
```

## Deploy

The app runs on any Next.js host plus a Supabase project. For Vercel:

1. **Supabase**: create a project, then `npx supabase link --project-ref <ref>` and `npx supabase db push`.
2. **Google OAuth**: in Google Cloud Console create an OAuth client ID (Web application) with the redirect URI
   `https://<ref>.supabase.co/auth/v1/callback`, and paste the client ID/secret into Supabase → Authentication → Providers → Google.
   Set the Site URL to your domain and add `https://<domain>/**` to the redirect URLs. Disable the Email provider and,
   after your first sign-in, *Allow new users to sign up*. The app also rejects any email outside `ALLOWED_EMAILS` that has no invite.
3. **Vercel**: `npx vercel link`, add `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
   `AI_KEY_SECRET` (keep it fixed: changing it makes saved AI keys unreadable) and `ALLOWED_EMAILS`, then `npx vercel --prod`.
   `vercel.json` adds a daily cron that keeps a free-tier Supabase project from pausing.

`scripts/deploy.sh` repeats the deploy (new migrations, then Vercel) with tokens read from a gitignored `.env.deploy`
(`SUPABASE_PROJECT_REF`, `SUPABASE_DB_PASSWORD`, `VERCEL_TOKEN`, optional `SUPABASE_POOLER_HOST`).

## AI providers

Configure them on the **Settings** page; any OpenAI-compatible endpoint works:

| Provider | Base URL | Notes |
|---|---|---|
| OpenRouter | `https://openrouter.ai/api/v1` | has `:free` models |
| Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` | key from Google AI Studio |
| Ollama | `http://localhost:11434/v1` | called from the browser; set `OLLAMA_ORIGINS=https://<domain>` |

API keys are encrypted with AES-256-GCM using `AI_KEY_SECRET` and only ever used on the server.

## Claude (MCP)

`/api/mcp` is a stateless MCP server (Streamable HTTP) so Claude Code can log and update applications.

1. **Settings → Claude / API token → Tạo token** (workspace owner only). The token is shown once; the database keeps only
   its sha256. Expiry 30 / 90 / 365 days, max 5 active tokens, revocable at any time.
2. Once per machine, copy `scripts/mcp/setup.ps1` and `scripts/mcp/get-header.ps1` to `%USERPROFILE%\.job-tracker\`.
3. In PowerShell, from the project folder you use with Claude Code, run the command the dialog shows:
   `powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.job-tracker\setup.ps1" -Url https://<domain>/api/mcp`.
   It asks for the token in a hidden prompt, stores it encrypted with Windows DPAPI (`token.dpapi`, readable only by this
   Windows user), and registers `job-tracker` in **local scope** (this folder only, not tied to the Claude account) with
   `get-header.ps1` as `headersHelper`, so the token is never in a command, an env var or `~/.claude.json`.
4. Restart Claude Code. Claude Code asks before each MCP call unless allowed; keep the write tools out of `allow`.

Tools: `list_stages`, `list_cvs`, `find_applications`, `get_application`, `list_followups` (read) and
`create_application`, `update_application`, `move_stage`, `add_event`, `begin_cv_upload`, `finish_cv_upload` (write).
There is no delete tool. `create_application` attaches no CV unless `cv` is given; `update_application` can set or clear
it. CV files never pass through the model: `begin_cv_upload` returns a short-lived signed URL for one file in the
workspace folder, the client PUTs the PDF/.tex there (e.g. with curl), and `finish_cv_upload` checks it (size, PDF
header), extracts the text and adds the CV version; a rejected file is deleted.

Security: each call re-checks that the token is active and its owner still owns the workspace and is on `ALLOWED_EMAILS`;
60 calls per minute per token; requests with an `Origin` header (browsers) are refused; every call is written to
`api_audit` (updates keep the previous values); events written through MCP show a "via Claude" badge. Code lives in
`lib/mcp` (`core/` is pure and unit-tested, `supabase/` holds the only service-role queries, all filtered by workspace).

## Project layout

```
app/(app)/          pages: board, /applications/[id], /dashboard, /profile, /cv, /settings
app/api/            AI routes, CV text extraction, cron keepalive
lib/                pure, tested logic: follow-ups, stats, ai, cv (resolve, templates, LaTeX), crypto, csv, profile
lib/data/           server queries + server actions
components/         board, detail, cv-builder, profile, dashboard, settings, ui (shadcn)
supabase/           migrations, pgTAP RLS tests
e2e/                Playwright
scripts/            deploy, demo seed + screenshot capture
proxy.ts            refreshes the session and blocks emails outside ALLOWED_EMAILS
```
