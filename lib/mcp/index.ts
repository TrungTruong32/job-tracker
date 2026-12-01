import "server-only"
import { revalidatePath } from "next/cache"
import { parseAllowedEmails } from "@/lib/auth/allowed"
import { createAdminClient } from "@/lib/supabase/admin"
import { ApplicationService } from "./core/application-service"
import { TokenAuthenticator } from "./core/authenticator"
import { McpRequestHandler } from "./core/request-handler"
import { ToolRunner } from "./core/tool-runner"
import { systemClock } from "./core/types"
import { SupabaseAccessPolicy } from "./supabase/access-policy"
import { SupabaseAuditLog } from "./supabase/audit-log"
import { SupabaseTokenRepository } from "./supabase/token-repository"
import { SupabaseTrackerStore } from "./supabase/tracker-store"

let handler: McpRequestHandler | null = null

function refreshPages(applicationId: string | null) {
  for (const p of ["/", "/dashboard"]) revalidatePath(p)
  if (applicationId) revalidatePath(`/applications/${applicationId}`)
}

/** Composition root: the only place that wires Supabase adapters into the core. */
export function getMcpHandler(): McpRequestHandler {
  if (handler) return handler
  const db = createAdminClient()
  const audit = new SupabaseAuditLog(db)
  handler = new McpRequestHandler({
    authenticator: new TokenAuthenticator(
      new SupabaseTokenRepository(db),
      new SupabaseAccessPolicy(db, parseAllowedEmails(process.env.ALLOWED_EMAILS)),
      systemClock,
    ),
    rateLimiter: audit,
    clock: systemClock,
    runtime: (ctx) => ({
      runner: new ToolRunner(ctx, new ApplicationService(new SupabaseTrackerStore(db, ctx.workspaceId), systemClock), audit, refreshPages),
    }),
  })
  return handler
}
