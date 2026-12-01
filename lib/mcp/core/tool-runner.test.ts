import { beforeEach, describe, expect, it, vi } from "vitest"
import { ApplicationService } from "./application-service"
import { CvUploadService } from "./cv-upload-service"
import { FakeCvStorage, FixedClock, MemoryAuditLog } from "./testing/fakes"
import { InMemoryTrackerStore } from "./testing/memory-store"
import { ToolRunner, type ToolServices } from "./tool-runner"
import { TOOLS, toolByName } from "./tools"
import type { Scope, TokenContext } from "./types"

const ctx = (...scopes: Scope[]): TokenContext => ({ tokenId: "tok-1", workspaceId: "ws-1", userId: "u-1", scopes: new Set(scopes) })

describe("TOOLS", () => {
  it("has the eleven agreed tools with unique names", () => {
    expect(TOOLS.map((t) => t.name).sort()).toEqual(
      ["add_event", "begin_cv_upload", "create_application", "find_applications", "finish_cv_upload", "get_application", "list_cvs", "list_followups", "list_stages", "move_stage", "update_application"],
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
  let services: ToolServices
  let audit: MemoryAuditLog

  beforeEach(() => {
    store = new InMemoryTrackerStore()
    store.addStage("Applied")
    service = new ApplicationService(store, new FixedClock(new Date("2026-12-01T03:00:00Z")))
    audit = new MemoryAuditLog()
    services = { applications: service, cvUploads: new CvUploadService("ws-1", new FakeCvStorage(), store, async () => ({ text: "", tooShort: true })) }
  })

  it("refuses a write tool for a read-only token, without touching data", async () => {
    const spy = vi.spyOn(service, "create")
    const result = await new ToolRunner(ctx("apps:read"), services, audit).run(toolByName("create_application"), {
      company: "Acme",
      position: "AI Engineer",
    })
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain("apps:write")
    expect(spy).not.toHaveBeenCalled()
    expect(audit.entries).toEqual([expect.objectContaining({ tool: "create_application", ok: false })])
  })

  it("runs a write and audits the application id", async () => {
    const result = await new ToolRunner(ctx("apps:read", "apps:write"), services, audit).run(toolByName("create_application"), {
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
    await new ToolRunner(ctx("apps:read", "apps:write"), services, audit).run(toolByName("update_application"), {
      id: app.id,
      next_action: "Call HR",
    })
    expect(audit.entries[0]).toMatchObject({ ok: true, applicationId: app.id, before: { next_action: "Wait" } })
  })

  it("shows input errors to the caller", async () => {
    const result = await new ToolRunner(ctx("apps:write"), services, audit).run(toolByName("create_application"), { company: "" })
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toMatch(/company/)
  })

  it("hides unexpected errors but keeps them in the audit", async () => {
    vi.spyOn(service, "listStages").mockRejectedValue(new Error("db exploded at 10.0.0.1"))
    const result = await new ToolRunner(ctx("apps:read"), services, audit).run(toolByName("list_stages"), {})
    expect(result).toEqual({ isError: true, content: [{ type: "text", text: "Internal error" }] })
    expect(audit.entries[0]).toMatchObject({ ok: false, error: "db exploded at 10.0.0.1" })
  })

  it("audits reads too (the rate limiter counts audit rows)", async () => {
    await new ToolRunner(ctx("apps:read"), services, audit).run(toolByName("list_stages"), {})
    expect(audit.entries).toEqual([expect.objectContaining({ tool: "list_stages", ok: true, applicationId: null })])
  })
})

describe("ToolRunner with CV uploads", () => {
  it("runs begin_cv_upload for a write token", async () => {
    const store = new InMemoryTrackerStore()
    const services: ToolServices = {
      applications: new ApplicationService(store, new FixedClock(new Date())),
      cvUploads: new CvUploadService("11111111-1111-4111-8111-111111111111", new FakeCvStorage(), store, async () => ({ text: "", tooShort: true })),
    }
    const result = await new ToolRunner(ctx("apps:write"), services, new MemoryAuditLog()).run(toolByName("begin_cv_upload"), { file_type: "pdf" })
    expect(result.isError).toBeFalsy()
    expect(result.structuredContent).toMatchObject({ method: "PUT" })
  })
})
