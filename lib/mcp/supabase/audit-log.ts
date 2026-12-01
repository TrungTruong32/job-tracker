import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { Database, Json } from "@/lib/supabase/types"
import type { AuditEntry, AuditLog, RateLimiter } from "../core/ports"

export const RATE_LIMIT = { calls: 60, windowMs: 60_000 }

/** Audit rows double as the rate-limit counter: every tool call writes one. */
export class SupabaseAuditLog implements AuditLog, RateLimiter {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async record(e: AuditEntry): Promise<void> {
    const { error } = await this.db.from("api_audit").insert({
      token_id: e.tokenId,
      workspace_id: e.workspaceId,
      tool: e.tool,
      application_id: e.applicationId,
      ok: e.ok,
      error: e.error,
      before: e.before as Json,
    })
    if (error) throw error
  }

  async allow(tokenId: string, now: Date): Promise<boolean> {
    const since = new Date(now.getTime() - RATE_LIMIT.windowMs).toISOString()
    const { count, error } = await this.db
      .from("api_audit")
      .select("id", { count: "exact", head: true })
      .eq("token_id", tokenId)
      .gte("created_at", since)
    if (error) throw error
    return (count ?? 0) < RATE_LIMIT.calls
  }
}
