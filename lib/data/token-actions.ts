"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { TokenCodec } from "@/lib/mcp/core/token-codec"
import { TokenRequestSchema } from "@/lib/mcp/token-request"
import { workspaceContext } from "./queries"
import type { ActionResult } from "./types"

const DAY_MS = 86_400_000

function fail(e: unknown): { ok: false; error: string } {
  if (e instanceof z.ZodError) return { ok: false, error: e.issues[0]?.message ?? "Dữ liệu không hợp lệ" }
  const err = e as { code?: string; message?: string }
  if (err?.message?.includes("too many active tokens")) return { ok: false, error: "Tối đa 5 token còn hiệu lực. Hãy thu hồi bớt." }
  if (err?.code === "42501") return { ok: false, error: "Chỉ chủ workspace được tạo token" }
  return { ok: false, error: "Không tạo được token" }
}

/** Creates a token for the current workspace; the secret is returned once and never stored. */
export async function createApiToken(input: unknown): Promise<ActionResult<{ token: string }>> {
  try {
    const v = TokenRequestSchema.parse(input)
    const { supabase, user, ws } = await workspaceContext()
    if (ws.role !== "owner") return { ok: false, error: "Chỉ chủ workspace được tạo token" }
    const { token, hash, prefix } = TokenCodec.generate()
    const { error } = await supabase.from("api_tokens").insert({
      workspace_id: ws.id,
      user_id: user.id,
      name: v.name,
      prefix,
      token_hash: hash,
      scopes: ["apps:read", "apps:write"],
      expires_at: new Date(Date.now() + v.days * DAY_MS).toISOString(),
    })
    if (error) throw error
    revalidatePath("/settings")
    return { ok: true, data: { token } }
  } catch (e) {
    return fail(e)
  }
}

export async function revokeApiToken(id: string): Promise<ActionResult> {
  try {
    z.uuid().parse(id)
    const { supabase } = await workspaceContext()
    const { error } = await supabase.rpc("revoke_api_token", { p_id: id })
    if (error) throw error
    revalidatePath("/settings")
    return { ok: true, data: undefined }
  } catch {
    return { ok: false, error: "Không thu hồi được token" }
  }
}
