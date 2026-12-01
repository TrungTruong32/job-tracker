import { beforeEach, describe, expect, it, vi } from "vitest"
import { ApplicationService } from "./application-service"
import { FixedClock, MemoryAuditLog } from "./testing/fakes"
import { InMemoryTrackerStore } from "./testing/memory-store"
import { ToolRunner } from "./tool-runner"
import { TOOLS, toolByName } from "./tools"
import type { Scope, TokenContext } from "./types"

const ctx = (...scopes: Scope[]): TokenContext => ({ tokenId: "tok-1", workspaceId: "ws-1", userId: "u-1", scopes: new Set(scopes) })

describe("TOOLS", () => {
  it("has the nine agreed tools with unique names", () => {
    expect(TOOLS.map((t) => t.name).sort()).toEqual(
      ["add_event", "create_application", "find_applications", "get_application", "list_cvs", "list_followups", "list_stages", "move_stage", "update_application"],
    )
  })

  it("marks reads read-only, writes not, and only update as destructive", () => {
    for (const t of TOOLS) {
      expect(t.annotations.readOnlyHint).toBe(t.scope === "apps:read")
      expect(t.annotations.destructiveHint).toBe(t.name === "update_application")
    }
  })

  it("has no delete tool", () => {
    expect(TOOLS.some((t) => /delete|remove/.test(t.name))).toBe(false)
  })
})

describe("ToolRunner", () => {
  let store: InMemoryTrackerStore
  let service: ApplicationService
  let audit: MemoryAuditLog

  beforeEach(() => {
    store = new InMemoryTrackerStore()
    store.addStage("Applied")
    service = new ApplicationService(store, new FixedClock(new Date("2026-12-01T03:00:00Z")))
    audit = new MemoryAuditLog()
  })

  it("refuses a write tool for a read-only token, without touching data", async () => {
    const spy = vi.spyOn(service, "create")
    const result = await new ToolRunner(ctx("apps:read"), service, audit).run(toolByName("create_application"), {
      company: "Acme",
      position: "AI Engineer",
    })
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain("apps:write")
    expect(spy).not.toHaveBeenCalled()
    expect(audit.entries).toEqual([expect.objectContaining({ tool: "create_application", ok: false })])
  })

  it("runs a write and audits the application id", async () => {
    const result = await new ToolRunner(ctx("apps:read", "apps:write"), service, audit).run(toolByName("create_application"), {
      company: "Acme",
      position: "AI Engineer",
    })
    expect(result.isError).toBeFalsy()
    const id = store.apps[0].id
    expect(result.structuredContent).toEqual({ id, duplicate: false })
    expect(JSON.parse(result.content[0].text)).toEqual({ id, duplicate: false })
    expect(audit.entries).toEqual([
      { tokenId: "tok-1", workspaceId: "ws-1", tool: "create_application", applicationId: id, ok: true, error: null, before: null },
    ])
  })

  it("keeps the previous values of an update in the audit", async () => {
    const app = store.addApp("Acme", "AI Engineer", store.stages[0].id, { next_action: "Wait" })
    await new ToolRunner(ctx("apps:read", "apps:write"), service, audit).run(toolByName("update_application"), {
      id: app.id,
      next_action: "Call HR",
    })
    expect(audit.entries[0]).toMatchObject({ ok: true, applicationId: app.id, before: { next_action: "Wait" } })
  })

  it("shows input errors to the caller", async () => {
    const result = await new ToolRunner(ctx("apps:write"), service, audit).run(toolByName("create_application"), { company: "" })
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toMatch(/company/)
  })

  it("hides unexpected errors but keeps them in the audit", async () => {
    vi.spyOn(service, "listStages").mockRejectedValue(new Error("db exploded at 10.0.0.1"))
    const result = await new ToolRunner(ctx("apps:read"), service, audit).run(toolByName("list_stages"), {})
    expect(result).toEqual({ isError: true, content: [{ type: "text", text: "Internal error" }] })
    expect(audit.entries[0]).toMatchObject({ ok: false, error: "db exploded at 10.0.0.1" })
  })

  it("audits reads too (the rate limiter counts audit rows)", async () => {
    await new ToolRunner(ctx("apps:read"), service, audit).run(toolByName("list_stages"), {})
    expect(audit.entries).toEqual([expect.objectContaining({ tool: "list_stages", ok: true, applicationId: null })])
  })
})
