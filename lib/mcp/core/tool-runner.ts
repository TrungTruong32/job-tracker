import type { ApplicationService } from "./application-service"
import type { CvUploadService } from "./cv-upload-service"
import { ForbiddenError, McpError } from "./errors"
import type { AuditLog } from "./ports"
import type { ToolDefinition } from "./tools"
import type { TokenContext } from "./types"

/** The use-case services a tool may call (one per responsibility). */
export type ToolServices = {
  applications: ApplicationService
  cvUploads: CvUploadService
}

export type ToolResult = {
  content: [{ type: "text"; text: string }]
  structuredContent?: Record<string, unknown>
  isError?: boolean
}

const INTERNAL = "Internal error"

/**
 * Runs one tool for one verified caller: scope check → use case → audit.
 * Only McpError messages reach the caller; anything else becomes "Internal error".
 */
export class ToolRunner {
  constructor(
    private readonly ctx: TokenContext,
    private readonly services: ToolServices,
    private readonly audit: AuditLog,
    private readonly onWrite: (applicationId: string | null) => void = () => {},
  ) {}

  async run(tool: ToolDefinition, input: unknown): Promise<ToolResult> {
    try {
      if (!this.ctx.scopes.has(tool.scope)) {
        throw new ForbiddenError(`This token lacks the ${tool.scope} scope`)
      }
      const outcome = await tool.run(this.services, input)
      // The change is already saved: a failed audit write must not report it as failed.
      await this.record(tool, outcome.applicationId ?? null, true, null, outcome.before ?? null).catch((err: unknown) =>
        console.error("mcp audit write failed", err),
      )
      if (tool.scope === "apps:write") this.onWrite(outcome.applicationId ?? null)
      return { content: [{ type: "text", text: JSON.stringify(outcome.data) }], structuredContent: outcome.data }
    } catch (e) {
      const message = e instanceof McpError ? e.publicMessage : INTERNAL
      const detail = e instanceof Error ? e.message : String(e)
      await this.record(tool, null, false, detail.slice(0, 1000), null).catch(() => {})
      return { isError: true, content: [{ type: "text", text: message }] }
    }
  }

  private record(tool: ToolDefinition, applicationId: string | null, ok: boolean, error: string | null, before: Record<string, unknown> | null) {
    return this.audit.record({
      tokenId: this.ctx.tokenId,
      workspaceId: this.ctx.workspaceId,
      tool: tool.name,
      applicationId,
      ok,
      error,
      before,
    })
  }
}
