import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"
import { isAllowedEmail } from "@/lib/auth/allowed"
import type { Database } from "@/lib/supabase/types"
import type { AccessPolicy } from "../core/ports"

/** The token's user must still own the workspace and still be on ALLOWED_EMAILS. */
export class SupabaseAccessPolicy implements AccessPolicy {
  constructor(
    private readonly db: SupabaseClient<Database>,
    private readonly allowedEmails: Set<string>,
  ) {}

  async isStillAllowed(userId: string, workspaceId: string): Promise<boolean> {
    const { data, error } = await this.db
      .from("workspace_members")
      .select("email")
      .eq("workspace_id", workspaceId)
      .eq("user_id", userId)
      .eq("role", "owner")
      .maybeSingle()
    if (error) throw error
    return !!data && isAllowedEmail(data.email, this.allowedEmails)
  }
}
