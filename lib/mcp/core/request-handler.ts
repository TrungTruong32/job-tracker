import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"
import type { TokenAuthenticator } from "./authenticator"
import { AuthError } from "./errors"
import type { RateLimiter } from "./ports"
import { buildMcpServer } from "./server-factory"
import type { ToolRunner } from "./tool-runner"
import { TOOLS } from "./tools"
import type { Clock, TokenContext } from "./types"

export const MAX_BODY_BYTES = 256 * 1024

export type RuntimeFactory = (ctx: TokenContext) => { runner: ToolRunner }

export type McpRequestHandlerDeps = {
  authenticator: TokenAuthenticator
  rateLimiter: RateLimiter
  runtime: RuntimeFactory
  clock: Clock
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } })

/**
 * HTTP edge of the MCP endpoint. Order matters: cheap rejections first, the
 * token check before any body parsing work, and a fresh server per request.
 */
export class McpRequestHandler {
  constructor(private readonly deps: McpRequestHandlerDeps) {}

  async handle(req: Request): Promise<Response> {
    // MCP clients are not browsers: any Origin means a web page (CSRF / DNS rebinding).
    if (req.headers.get("origin")) return json(403, { error: "forbidden" })
    if (req.method !== "POST") return json(405, { error: "method not allowed" }, { allow: "POST" })
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return json(413, { error: "payload too large" })

    let ctx: TokenContext
    try {
      ctx = await this.deps.authenticator.authenticate(req.headers.get("authorization"))
    } catch (e) {
      if (!(e instanceof AuthError)) console.error("mcp auth failed", e)
      return json(401, { error: "unauthorized" }, { "www-authenticate": "Bearer" })
    }
    if (!(await this.deps.rateLimiter.allow(ctx.tokenId, this.deps.clock.now()))) {
      return json(429, { error: "too many requests" }, { "retry-after": "60" })
    }

    const raw = new Uint8Array(await req.arrayBuffer())
    if (raw.byteLength > MAX_BODY_BYTES) return json(413, { error: "payload too large" })
    let parsedBody: unknown
    try {
      parsedBody = JSON.parse(new TextDecoder().decode(raw))
    } catch {
      return json(400, { error: "invalid JSON" })
    }

    const server = buildMcpServer(this.deps.runtime(ctx).runner, TOOLS)
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    try {
      await server.connect(transport)
      return await transport.handleRequest(req, { parsedBody })
    } finally {
      await server.close().catch(() => {})
    }
  }
}
