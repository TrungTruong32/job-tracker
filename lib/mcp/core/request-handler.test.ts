import { beforeEach, describe, expect, it, vi } from "vitest"
import { ApplicationService } from "./application-service"
import { CvUploadService } from "./cv-upload-service"
import { TokenAuthenticator } from "./authenticator"
import { McpRequestHandler } from "./request-handler"
import { FakeAccessPolicy, FakeCvStorage, FakeRateLimiter, FakeTokenRepository, FixedClock, MemoryAuditLog } from "./testing/fakes"
import { InMemoryTrackerStore } from "./testing/memory-store"
import { TokenCodec } from "./token-codec"
import { ToolRunner } from "./tool-runner"

const URL_ = "https://tracker.test/api/mcp"
const { token, hash } = TokenCodec.generate()

function rpc(body: unknown, headers: Record<string, string> = {}, method = "POST") {
  return new Request(URL_, {
    method,
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`,
      ...headers,
    },
    body: method === "POST" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
  })
}

const initialize = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
}
const call = (name: string, args: unknown, id = 2) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } })

describe("McpRequestHandler", () => {
  let store: InMemoryTrackerStore
  let limiter: FakeRateLimiter
  let authenticator: TokenAuthenticator
  let handler: McpRequestHandler

  beforeEach(() => {
    const clock = new FixedClock(new Date("2026-12-01T03:00:00Z"))
    store = new InMemoryTrackerStore()
    store.addStage("Applied")
    limiter = new FakeRateLimiter(true)
    const repo = new FakeTokenRepository().add(hash, {
      id: "tok-1", workspaceId: "ws-1", userId: "u-1", scopes: ["apps:read", "apps:write"],
      expiresAt: new Date("2027-01-01T00:00:00Z"), revokedAt: null, lastUsedAt: null,
    })
    authenticator = new TokenAuthenticator(repo, new FakeAccessPolicy(true), clock)
    handler = new McpRequestHandler({
      authenticator,
      rateLimiter: limiter,
      clock,
      runtime: (ctx) => ({
        runner: new ToolRunner(
          ctx,
          {
            applications: new ApplicationService(store, clock),
            cvUploads: new CvUploadService(ctx.workspaceId, new FakeCvStorage(), store, async () => ({ text: "", tooShort: true })),
          },
          new MemoryAuditLog(),
        ),
      }),
    })
  })

  it("answers initialize", async () => {
    const res = await handler.handle(rpc(initialize))
    expect(res.status).toBe(200)
    expect((await res.json()).result.serverInfo.name).toBe("job-tracker")
  })

  it("serves several requests in a row (fresh server per request)", async () => {
    expect((await handler.handle(rpc(initialize))).status).toBe(200)
    const res = await handler.handle(rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }))
    expect(res.status).toBe(200)
    const { result } = await res.json()
    expect(result.tools).toHaveLength(11)
    expect(result.tools.find((t: { name: string }) => t.name === "update_application").annotations.destructiveHint).toBe(true)
  })

  it("runs a tool call end to end", async () => {
    const res = await handler.handle(rpc(call("create_application", { company: "Acme", position: "AI Engineer" })))
    const { result } = await res.json()
    expect(result.isError).toBeFalsy()
    expect(store.apps).toHaveLength(1)
    expect(result.structuredContent).toEqual({ id: store.apps[0].id, duplicate: false })
  })

  it("passes strict input errors back as tool errors", async () => {
    const res = await handler.handle(rpc(call("update_application", { id: crypto.randomUUID(), stage: "Offer" })))
    const body = await res.json()
    const isError = body.result?.isError ?? Boolean(body.error)
    expect(isError).toBe(true)
  })

  it("rejects a missing token with 401 and WWW-Authenticate", async () => {
    const res = await handler.handle(rpc(initialize, { authorization: "" }))
    expect(res.status).toBe(401)
    expect(res.headers.get("www-authenticate")).toBe("Bearer")
    expect(await res.json()).toEqual({ error: "unauthorized" })
  })

  it("rejects any browser Origin before checking the token", async () => {
    const spy = vi.spyOn(authenticator, "authenticate")
    const res = await handler.handle(rpc(initialize, { origin: "https://evil.example" }))
    expect(res.status).toBe(403)
    expect(spy).not.toHaveBeenCalled()
  })

  it("rejects bodies over 256 KB", async () => {
    const big = JSON.stringify({ ...call("create_application", { company: "A", position: "B", jd_text: "x".repeat(300_000) }) })
    expect((await handler.handle(rpc(big))).status).toBe(413)
  })

  it("rejects a body whose content-length lies about its size", async () => {
    const big = JSON.stringify(call("create_application", { company: "A", position: "B", jd_text: "x".repeat(300_000) }))
    expect((await handler.handle(rpc(big, { "content-length": "10" }))).status).toBe(413)
  })

  it("rejects invalid JSON with 400", async () => {
    expect((await handler.handle(rpc("{not json"))).status).toBe(400)
  })

  it("returns 429 when the rate limit is hit", async () => {
    limiter.allowed = false
    const res = await handler.handle(rpc(initialize))
    expect(res.status).toBe(429)
    expect(res.headers.get("retry-after")).toBe("60")
  })

  it.each(["GET", "DELETE"])("answers %s with 405 (stateless server)", async (method) => {
    expect((await handler.handle(rpc(null, {}, method))).status).toBe(405)
  })
})
