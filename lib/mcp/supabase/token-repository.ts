import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { Database } from "@/lib/supabase/types"
import type { TokenRepository } from "../core/ports"
import { SCOPES, type Scope, type TokenRecord } from "../core/types"

const date = (v: string | null) => (v ? new Date(v) : null)

export class SupabaseTokenRepository implements TokenRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async findByHash(hash: string): Promise<TokenRecord | null> {
    const { data, error } = await this.db
      .from("api_tokens")
      .select("id, workspace_id, user_id, scopes, expires_at, revoked_at, last_used_at")
      .eq("token_hash", hash)
      .maybeSingle()
    if (error) throw error
    if (!data) return null
    return {
      id: data.id,
      workspaceId: data.workspace_id,
      userId: data.user_id,
      scopes: data.scopes.filter((s): s is Scope => (SCOPES as readonly string[]).includes(s)),
      expiresAt: new Date(data.expires_at),
      revokedAt: date(data.revoked_at),
      lastUsedAt: date(data.last_used_at),
    }
  }

  async touch(id: string, at: Date): Promise<void> {
    const { error } = await this.db.from("api_tokens").update({ last_used_at: at.toISOString() }).eq("id", id)
    if (error) throw error
  }
}
