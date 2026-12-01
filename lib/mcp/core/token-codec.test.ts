import { describe, expect, it } from "vitest"
import { TokenCodec } from "./token-codec"

describe("TokenCodec.generate", () => {
  it("creates a jt_ token with 32 random bytes", () => {
    const { token } = TokenCodec.generate()
    expect(token).toMatch(/^jt_[A-Za-z0-9_-]{43}$/)
  })

  it("never repeats", () => {
    expect(TokenCodec.generate().token).not.toBe(TokenCodec.generate().token)
  })

  it("returns the sha256 hex hash and an 8-char prefix", () => {
    const { token, hash, prefix } = TokenCodec.generate()
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(hash).toBe(TokenCodec.hash(token))
    expect(prefix).toBe(token.slice(0, 8))
  })
})

describe("TokenCodec.fromAuthorizationHeader", () => {
  const { token } = TokenCodec.generate()

  it("extracts a well-formed bearer token", () => {
    expect(TokenCodec.fromAuthorizationHeader(`Bearer ${token}`)).toBe(token)
    expect(TokenCodec.fromAuthorizationHeader(`bearer ${token}`)).toBe(token)
  })

  it.each([
    ["missing", null],
    ["empty", ""],
    ["basic auth", "Basic dXNlcjpwYXNz"],
    ["not a jt token", "Bearer abc"],
    ["too short", "Bearer jt_short"],
    ["trailing garbage", `Bearer ${token}\nX-Evil: 1`],
    ["double space", `Bearer  ${token}`],
    ["no scheme", token],
  ])("rejects %s", (_label, header) => {
    expect(TokenCodec.fromAuthorizationHeader(header)).toBeNull()
  })
})
