import { describe, expect, it } from "vitest"
import { claudeAddCommand, TokenRequestSchema } from "./token-request"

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

describe("claudeAddCommand", () => {
  it("keeps the token out of the command (single-quoted env reference)", () => {
    expect(claudeAddCommand("https://job-tracker-rose-iota.vercel.app/")).toBe(
      "claude mcp add --scope local --transport http job-tracker https://job-tracker-rose-iota.vercel.app/api/mcp --header 'Authorization: Bearer ${JOB_TRACKER_TOKEN}'",
    )
  })
})
