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
 * The command that registers the endpoint in Claude Code, for the current project only
 * (local scope: never tied to a shared Claude account or synced). Single quotes keep
 * `${JOB_TRACKER_TOKEN}` literal, so the secret never lands in ~/.claude.json;
 * Claude Code expands it from the environment when it connects.
 */
export function claudeAddCommand(baseUrl: string): string {
  const url = `${baseUrl.replace(/\/+$/, "")}/api/mcp`
  return `claude mcp add --scope local --transport http job-tracker ${url} --header 'Authorization: Bearer \${JOB_TRACKER_TOKEN}'`
}
