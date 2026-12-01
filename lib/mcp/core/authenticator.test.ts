import { beforeEach, describe, expect, it } from "vitest"
import { TokenAuthenticator } from "./authenticator"
import { AuthError } from "./errors"
import { FakeAccessPolicy, FakeTokenRepository, FixedClock } from "./testing/fakes"
import { TokenCodec } from "./token-codec"
import type { TokenRecord } from "./types"

const NOW = new Date("2026-12-01T10:00:00Z")

function record(over: Partial<TokenRecord> = {}): TokenRecord {
  return {
    id: "tok-1",
    workspaceId: "ws-1",
    userId: "user-1",
    scopes: ["apps:read", "apps:write"],
    expiresAt: new Date("2027-03-01T00:00:00Z"),
    revokedAt: null,
    lastUsedAt: null,
    ...over,
  }
}

describe("TokenAuthenticator", () => {
  const { token, hash } = TokenCodec.generate()
  let repo: FakeTokenRepository
  let policy: FakeAccessPolicy
  let clock: FixedClock
  let auth: TokenAuthenticator

  function setup(rec: TokenRecord) {
    repo = new FakeTokenRepository().add(hash, rec)
    policy = new FakeAccessPolicy(true)
    clock = new FixedClock(NOW)
    auth = new TokenAuthenticator(repo, policy, clock)
  }

  beforeEach(() => setup(record()))

  it("returns the caller context for a valid token", async () => {
    const ctx = await auth.authenticate(`Bearer ${token}`)
    expect(ctx).toEqual({
      tokenId: "tok-1",
      workspaceId: "ws-1",
      userId: "user-1",
      scopes: new Set(["apps:read", "apps:write"]),
    })
  })

  it("looks tokens up by hash only, never by the raw secret", async () => {
    await auth.authenticate(`Bearer ${token}`)
    expect(repo.lookups).toEqual([hash])
  })

  const cases: [string, () => void, string | null][] = [
    ["missing header", () => {}, null],
    ["malformed header", () => {}, "Bearer nope"],
    ["unknown token", () => {}, `Bearer ${TokenCodec.generate().token}`],
    ["revoked token", () => setup(record({ revokedAt: new Date("2026-11-30T00:00:00Z") })), `Bearer ${token}`],
    ["expired token", () => setup(record({ expiresAt: NOW })), `Bearer ${token}`],
    ["owner no longer allowed", () => (policy.allowed = false), `Bearer ${token}`],
  ]

  it.each(cases)("rejects %s with the same AuthError", async (_label, arrange, header) => {
    arrange()
    const err = await auth.authenticate(header).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AuthError)
    expect((err as AuthError).publicMessage).toBe("unauthorized")
  })

  it("does not ask the policy when the token is unknown", async () => {
    policy.allowed = false
    await expect(auth.authenticate(`Bearer ${TokenCodec.generate().token}`)).rejects.toBeInstanceOf(AuthError)
    expect(repo.touched).toEqual([])
  })

  it("records last use when never used", async () => {
    await auth.authenticate(`Bearer ${token}`)
    expect(repo.touched).toEqual([{ id: "tok-1", at: NOW }])
  })

  it("records last use when older than 60 seconds", async () => {
    setup(record({ lastUsedAt: new Date(NOW.getTime() - 61_000) }))
    await auth.authenticate(`Bearer ${token}`)
    expect(repo.touched).toHaveLength(1)
  })

  it("skips the write when used in the last minute", async () => {
    setup(record({ lastUsedAt: new Date(NOW.getTime() - 10_000) }))
    await auth.authenticate(`Bearer ${token}`)
    expect(repo.touched).toEqual([])
  })
})
