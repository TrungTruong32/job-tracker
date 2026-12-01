import { z } from "zod"

export const TOKEN_DAYS = [30, 90, 365] as const

export const TokenRequestSchema = z.object({
  name: z.string().trim().min(1, "Cần đặt tên token").max(60, "Tên tối đa 60 ký tự"),
  days: z
    .number()
    .refine((d): d is (typeof TOKEN_DAYS)[number] => (TOKEN_DAYS as readonly number[]).includes(d), "Thời hạn không hợp lệ")
    .default(90),
})

/**
 * Runs scripts/mcp/setup.ps1 (installed in %USERPROFILE%\.job-tracker): asks for the token
 * in a hidden prompt, stores it encrypted with Windows DPAPI, and registers the MCP server
 * for the current folder only (local scope). The token itself is never part of a command.
 */
export function mcpSetupCommand(baseUrl: string): string {
  const url = `${baseUrl.replace(/\/+$/, "")}/api/mcp`
  return String.raw`powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.job-tracker\setup.ps1" -Url ${url}`
}
