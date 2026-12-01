// In-memory TrackerStore for unit tests. Mirrors the contract of SupabaseTrackerStore.
import { randomUUID } from "node:crypto"
import type { AppLite, StageLite } from "@/lib/domain"
import type {
  AppDetail,
  ApplicationPatch,
  AppSummary,
  CvLite,
  EventRow,
  NewApplication,
  NewCv,
  NewEvent,
  TrackerStore,
} from "../ports"

type StoredApp = AppDetail

export class InMemoryTrackerStore implements TrackerStore {
  stages: StageLite[] = []
  cvs: CvLite[] = []
  cvRows: (NewCv & { id: string })[] = []
  apps: StoredApp[] = []
  events: (EventRow & { application_id: string })[] = []
  stale = 7

  addStage(name: string, kind: StageLite["kind"] = "active"): StageLite {
    const stage = { id: randomUUID(), name, kind, position: this.stages.length }
    this.stages.push(stage)
    return stage
  }

  addCv(name: string, isDefault = false): CvLite {
    const cv = { id: randomUUID(), name, is_default: isDefault }
    this.cvs.push(cv)
    return cv
  }

  addApp(company: string, position: string, stageId: string, over: Partial<StoredApp> = {}): StoredApp {
    const app: StoredApp = {
      id: randomUUID(),
      company,
      position,
      stage_id: stageId,
      applied_at: "2026-11-01",
      last_activity_at: "2026-11-01T00:00:00Z",
      jd_url: null,
      jd_text: null,
      source: null,
      salary: null,
      location: null,
      next_action: null,
      next_action_due: null,
      cv_version_id: null,
      ...over,
    }
    this.apps.push(app)
    return app
  }

  async listStages() {
    return [...this.stages]
  }
  async listCvs() {
    return [...this.cvs]
  }
  async searchApplications(text: string | null, limit: number): Promise<AppSummary[]> {
    const q = text?.toLowerCase() ?? ""
    return this.apps
      .filter((a) => !q || a.company.toLowerCase().includes(q) || a.position.toLowerCase().includes(q))
      .slice(0, limit)
      .map(({ id, company, position, stage_id, applied_at, last_activity_at, jd_url }) => ({
        id, company, position, stage_id, applied_at, last_activity_at, jd_url,
      }))
  }
  async getApplication(id: string) {
    return this.apps.find((a) => a.id === id) ?? null
  }
  async listEvents(applicationId: string): Promise<EventRow[]> {
    return this.events.filter((e) => e.application_id === applicationId)
  }
  async listAppsLite(): Promise<AppLite[]> {
    return this.apps.map((a) => ({
      id: a.id,
      company: a.company,
      position: a.position,
      stage_id: a.stage_id,
      source: a.source,
      cv_version_id: a.cv_version_id,
      applied_at: a.applied_at,
      last_activity_at: a.last_activity_at,
      next_action: a.next_action,
      next_action_due: a.next_action_due,
    }))
  }
  async staleDays() {
    return this.stale
  }
  async insertApplication(row: NewApplication): Promise<string> {
    const app = this.addApp(row.company, row.position, row.stage_id, { ...row })
    await this.insertEvent({
      application_id: app.id, type: "stage_change", stage_id: row.stage_id, event_date: row.applied_at,
      interviewer: null, notes: null, questions: null,
    })
    return app.id
  }
  async updateApplication(id: string, patch: ApplicationPatch) {
    const app = this.apps.find((a) => a.id === id)
    if (!app) return null
    const before: Record<string, unknown> = {}
    for (const key of Object.keys(patch) as (keyof ApplicationPatch)[]) before[key] = app[key]
    Object.assign(app, patch)
    return before
  }
  async moveStage(applicationId: string, stageId: string, date: string) {
    const app = this.apps.find((a) => a.id === applicationId)
    if (!app) return false
    app.stage_id = stageId
    await this.insertEvent({
      application_id: applicationId, type: "stage_change", stage_id: stageId, event_date: date,
      interviewer: null, notes: null, questions: null,
    })
    return true
  }
  async insertEvent(row: NewEvent) {
    this.events.push({ id: randomUUID(), via: "mcp", ...row })
  }
  async insertCv(row: NewCv): Promise<string> {
    const makeDefault = row.is_default || this.cvs.length === 0
    if (makeDefault) for (const c of this.cvs) c.is_default = false
    const cv = this.addCv(row.name, makeDefault)
    this.cvRows.push({ ...row, id: cv.id, is_default: makeDefault })
    return cv.id
  }
}
