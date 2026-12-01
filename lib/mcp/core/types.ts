// Shared shapes of the MCP layer. Pure: no Supabase, no Next.js.

export const SCOPES = ["apps:read", "apps:write"] as const
export type Scope = (typeof SCOPES)[number]

/** A token row as the authenticator needs it (never the secret itself). */
export type TokenRecord = {
  id: string
  workspaceId: string
  userId: string
  scopes: Scope[]
  expiresAt: Date
  revokedAt: Date | null
  lastUsedAt: Date | null
}

/** Who is calling, once the bearer token has been verified. */
export type TokenContext = {
  tokenId: string
  workspaceId: string
  userId: string
  scopes: ReadonlySet<Scope>
}

export interface Clock {
  now(): Date
}

export const systemClock: Clock = { now: () => new Date() }
