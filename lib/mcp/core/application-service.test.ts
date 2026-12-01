import { randomUUID } from "node:crypto"
import { beforeEach, describe, expect, it } from "vitest"
import { getTodayItems } from "@/lib/followup"
import { ApplicationService } from "./application-service"
import { InputError, NotFoundError } from "./errors"
import { FixedClock } from "./testing/fakes"
import { InMemoryTrackerStore } from "./testing/memory-store"

// 20:00 UTC on Dec 1 is already Dec 2 in Ho Chi Minh City.
const NOW = new Date("2026-12-01T20:00:00Z")

describe("ApplicationService", () => {
  let store: InMemoryTrackerStore
  let service: ApplicationService
  let applied: { id: string }, interview: { id: string }
  let aiCv: { id: string }, dataCv: { id: string }

  beforeEach(() => {
    store = new InMemoryTrackerStore()
    applied = store.addStage("Applied")
    interview = store.addStage("Interview")
    store.addStage("Offer", "offer")
    aiCv = store.addCv("AI CV", true)
    dataCv = store.addCv("Data CV")
    service = new ApplicationService(store, new FixedClock(NOW))
  })

  describe("create", () => {
    it("fills stage and date defaults (date in Asia/Ho_Chi_Minh) and attaches no CV unless asked", async () => {
      const { id, duplicate } = await service.create({ company: "Acme", position: "AI Engineer" })
      expect(duplicate).toBe(false)
      const app = await store.getApplication(id)
      expect(app).toMatchObject({ stage_id: applied.id, cv_version_id: null, applied_at: "2026-12-02" })
      expect(store.events).toEqual([expect.objectContaining({ application_id: id, type: "stage_change", stage_id: applied.id })])
    })

    it("resolves stage and CV by name, case-insensitive", async () => {
      const { id } = await service.create({ company: "Acme", position: "AI Engineer", stage: " interview ", cv: "data cv" })
      expect(await store.getApplication(id)).toMatchObject({ stage_id: interview.id, cv_version_id: dataCv.id })
    })

    it("resolves stage by id", async () => {
      const { id } = await service.create({ company: "Acme", position: "AI Engineer", stage: interview.id })
      expect((await store.getApplication(id))?.stage_id).toBe(interview.id)
    })

    it("rejects an unknown stage name and lists the valid ones", async () => {
      await expect(service.create({ company: "Acme", position: "X", stage: "Hired" })).rejects.toThrow(
        /Applied, Interview, Offer/,
      )
    })

    it("rejects a stage id from another workspace", async () => {
      await expect(service.create({ company: "Acme", position: "X", stage: randomUUID() })).rejects.toBeInstanceOf(InputError)
      expect(store.apps).toHaveLength(0)
    })

    it("rejects a CV id from another workspace", async () => {
      await expect(service.create({ company: "Acme", position: "X", cv: randomUUID() })).rejects.toBeInstanceOf(InputError)
    })

    it("returns the existing application for a duplicate (case and spacing ignored)", async () => {
      const existing = store.addApp("Acme", "AI Engineer", applied.id)
      const result = await service.create({ company: "  acme ", position: "ai   engineer" })
      expect(result).toEqual({ id: existing.id, duplicate: true })
      expect(store.apps).toHaveLength(1)
    })

    it("creates anyway with force", async () => {
      store.addApp("Acme", "AI Engineer", applied.id)
      const result = await service.create({ company: "Acme", position: "AI Engineer", force: true })
      expect(result.duplicate).toBe(false)
      expect(store.apps).toHaveLength(2)
    })

    it("does not treat a different position at the same company as a duplicate", async () => {
      store.addApp("Acme", "AI Engineer", applied.id)
      expect((await service.create({ company: "Acme", position: "Data Engineer" })).duplicate).toBe(false)
    })

    it.each([
      ["empty company", { company: " ", position: "X" }],
      ["jd_text over 50 000 chars", { company: "A", position: "X", jd_text: "x".repeat(50_001) }],
      ["javascript: url", { company: "A", position: "X", jd_url: "javascript:alert(1)" }],
      ["bad date", { company: "A", position: "X", applied_at: "01/12/2026" }],
    ])("rejects %s", async (_label, input) => {
      await expect(service.create(input)).rejects.toBeInstanceOf(InputError)
      expect(store.apps).toHaveLength(0)
    })
  })

  describe("update", () => {
    it("attaches a CV by name and keeps the previous one in before", async () => {
      const app = store.addApp("Acme", "AI Engineer", applied.id, { cv_version_id: aiCv.id })
      const result = await service.update({ id: app.id, cv: "Data CV" })
      expect(result.before).toEqual({ cv_version_id: aiCv.id })
      expect((await store.getApplication(app.id))?.cv_version_id).toBe(dataCv.id)
    })

    it("detaches the CV with cv: null", async () => {
      const app = store.addApp("Acme", "AI Engineer", applied.id, { cv_version_id: aiCv.id })
      await service.update({ id: app.id, cv: null })
      expect((await store.getApplication(app.id))?.cv_version_id).toBeNull()
    })

    it("rejects a CV from another workspace", async () => {
      const app = store.addApp("Acme", "AI Engineer", applied.id)
      await expect(service.update({ id: app.id, cv: randomUUID() })).rejects.toBeInstanceOf(InputError)
    })

    it("patches only the given fields and returns their previous values", async () => {
      const app = store.addApp("Acme", "AI Engineer", applied.id, { next_action: "Wait", salary: "2k" })
      const result = await service.update({ id: app.id, next_action: "Follow up", salary: null })
      expect(result).toEqual({ id: app.id, before: { next_action: "Wait", salary: "2k" } })
      expect(await store.getApplication(app.id)).toMatchObject({ next_action: "Follow up", salary: null, company: "Acme" })
    })

    it("refuses stage changes (use move_stage)", async () => {
      const app = store.addApp("Acme", "AI Engineer", applied.id)
      await expect(service.update({ id: app.id, stage: "Interview" })).rejects.toBeInstanceOf(InputError)
    })

    it("refuses an empty patch", async () => {
      const app = store.addApp("Acme", "AI Engineer", applied.id)
      await expect(service.update({ id: app.id })).rejects.toBeInstanceOf(InputError)
    })

    it("reports an application outside the workspace as not found", async () => {
      await expect(service.update({ id: randomUUID(), notes: "x", next_action: "y" })).rejects.toBeInstanceOf(InputError)
      await expect(service.update({ id: randomUUID(), next_action: "y" })).rejects.toBeInstanceOf(NotFoundError)
    })
  })

  describe("move", () => {
    it("moves to another stage and logs one event", async () => {
      const app = store.addApp("Acme", "AI Engineer", applied.id)
      expect(await service.move({ id: app.id, stage: "Interview" })).toEqual({ id: app.id, moved: true, stage: "Interview" })
      expect(store.events).toEqual([expect.objectContaining({ stage_id: interview.id, event_date: "2026-12-02" })])
    })

    it("does nothing when already in that stage", async () => {
      const app = store.addApp("Acme", "AI Engineer", applied.id)
      expect((await service.move({ id: app.id, stage: "applied" })).moved).toBe(false)
      expect(store.events).toEqual([])
    })

    it("throws NotFoundError for an unknown application", async () => {
      await expect(service.move({ id: randomUUID(), stage: "Interview" })).rejects.toBeInstanceOf(NotFoundError)
    })
  })

  describe("addEvent", () => {
    it("adds an interview note", async () => {
      const app = store.addApp("Acme", "AI Engineer", applied.id)
      await service.addEvent({ id: app.id, type: "interview", interviewer: "CTO", notes: "System design" })
      expect(store.events).toEqual([
        expect.objectContaining({ application_id: app.id, type: "interview", interviewer: "CTO", event_date: "2026-12-02" }),
      ])
    })

    it("rejects stage_change events (use move_stage)", async () => {
      const app = store.addApp("Acme", "AI Engineer", applied.id)
      await expect(service.addEvent({ id: app.id, type: "stage_change" })).rejects.toBeInstanceOf(InputError)
    })

    it("throws NotFoundError for an unknown application", async () => {
      await expect(service.addEvent({ id: randomUUID(), type: "note", notes: "x" })).rejects.toBeInstanceOf(NotFoundError)
    })
  })

  describe("reads", () => {
    it("finds applications and names their stage", async () => {
      store.addApp("Acme", "AI Engineer", interview.id)
      store.addApp("Globex", "Data Engineer", applied.id)
      expect(await service.find({ query: "acme" })).toEqual([expect.objectContaining({ company: "Acme", stage: "Interview" })])
    })

    it("gets one application with its events", async () => {
      const { id } = await service.create({ company: "Acme", position: "AI Engineer" })
      const detail = await service.get({ id })
      expect(detail).toMatchObject({ company: "Acme", stage: "Applied", events: [expect.objectContaining({ type: "stage_change" })] })
    })

    it("lists follow-ups with the dashboard rule", async () => {
      store.addApp("Acme", "AI Engineer", applied.id, { last_activity_at: "2026-11-01T00:00:00Z" })
      store.addApp("Globex", "Data Engineer", applied.id, { next_action_due: "2026-12-01", last_activity_at: "2026-12-01T00:00:00Z" })
      const expected = getTodayItems(await store.listAppsLite(), store.stages, 7, NOW)
      const items = await service.followups()
      expect(items.map((i) => i.id)).toEqual(expected.map((i) => i.app.id))
      expect(items[0]).toMatchObject({ company: "Acme", reason: "stale" })
    })
  })
})
