import "server-only"
import { revalidatePath } from "next/cache"
import { parseAllowedEmails } from "@/lib/auth/allowed"
import { createAdminClient } from "@/lib/supabase/admin"
import { extractCvText } from "@/lib/cv/extract"
import { ApplicationService } from "./core/application-service"
import { TokenAuthenticator } from "./core/authenticator"
import { CvUploadService } from "./core/cv-upload-service"
import { McpRequestHandler } from "./core/request-handler"
import { ToolRunner } from "./core/tool-runner"
import { systemClock } from "./core/types"
import { SupabaseAccessPolicy } from "./supabase/access-policy"
import { SupabaseAuditLog } from "./supabase/audit-log"
import { SupabaseCvStorage } from "./supabase/cv-storage"
import { SupabaseTokenRepository } from "./supabase/token-repository"
import { SupabaseTrackerStore } from "./supabase/tracker-store"

let handler: McpRequestHandler | null = null

function refreshPages(applicationId: string | null) {
  for (const p of ["/", "/dashboard", "/cv"]) revalidatePath(p)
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
    runtime: (ctx) => {
      const store = new SupabaseTrackerStore(db, ctx.workspaceId)
      const services = {
        applications: new ApplicationService(store, systemClock),
        cvUploads: new CvUploadService(ctx.workspaceId, new SupabaseCvStorage(db), store, extractCvText),
      }
      return { runner: new ToolRunner(ctx, services, audit, refreshPages) }
    },
  })
  return handler
}
