import { describe, expect, it } from "vitest"
import { mcpSetupCommand, TokenRequestSchema } from "./token-request"

describe("TokenRequestSchema", () => {
  it("defaults to 90 days and trims the name", () => {
    expect(TokenRequestSchema.parse({ name: "  Claude Code  " })).toEqual({ name: "Claude Code", days: 90 })
  })

  it.each([30, 90, 365])("accepts %i days", (days) => {
    expect(TokenRequestSchema.parse({ name: "x", days }).days).toBe(days)
  })

  it.each([
    ["7 days", { name: "x", days: 7 }],
    ["400 days", { name: "x", days: 400 }],
    ["empty name", { name: "   " }],
    ["61-char name", { name: "x".repeat(61) }],
  ])("rejects %s", (_label, input) => {
    expect(TokenRequestSchema.safeParse(input).success).toBe(false)
  })
})

describe("mcpSetupCommand", () => {
  it("runs the local setup script against this app, with no token in the command", () => {
    expect(mcpSetupCommand("https://job-tracker-rose-iota.vercel.app/")).toBe(
      String.raw`powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.job-tracker\setup.ps1" -Url https://job-tracker-rose-iota.vercel.app/api/mcp`,
    )
  })
})
