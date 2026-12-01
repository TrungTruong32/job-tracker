import { z } from "zod"
import { dayKey, sortStages, type StageLite } from "@/lib/domain"
import { getTodayItems } from "@/lib/followup"
import { InputError, NotFoundError } from "./errors"
import type { ApplicationPatch, AppSummary, CvLite, TrackerStore } from "./ports"
import {
  AddEventInput,
  CreateApplicationInput,
  FindApplicationsInput,
  GetApplicationInput,
  MoveStageInput,
  UpdateApplicationInput,
} from "./schemas"
import type { Clock } from "./types"

const FIND_LIMIT = 20
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input)
  if (result.success) return result.data
  const issue = result.error.issues[0]
  const where = issue?.path.length ? `${issue.path.join(".")}: ` : ""
  throw new InputError(`${where}${issue?.message ?? "invalid input"}`)
}

const normalize = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase()

/** Pick an item by id or (case-insensitive) name, or explain what is valid. */
function pick<T extends { id: string; name: string }>(items: T[], ref: string, what: string): T {
  const key = normalize(ref)
  const found = UUID_RE.test(ref) ? items.find((i) => i.id === ref.toLowerCase()) : items.find((i) => normalize(i.name) === key)
  if (!found) throw new InputError(`Unknown ${what} "${ref}". Valid: ${items.map((i) => i.name).join(", ") || "(none)"}`)
  return found
}

/**
 * Use cases behind the MCP tools. Depends only on the TrackerStore port, which is
 * already bound to the caller's workspace, so nothing here can reach another one.
 */
export class ApplicationService {
  constructor(
    private readonly store: TrackerStore,
    private readonly clock: Clock,
  ) {}

  private today(): string {
    return dayKey(this.clock.now())
  }

  private async stages(): Promise<StageLite[]> {
    return sortStages(await this.store.listStages())
  }

  private async requireApp(id: string) {
    const app = await this.store.getApplication(id)
    if (!app) throw new NotFoundError(`Application ${id} not found`)
    return app
  }

  private withStageName<T extends { stage_id: string }>(rows: T[], stages: StageLite[]) {
    const names = new Map(stages.map((s) => [s.id, s.name]))
    return rows.map((r) => ({ ...r, stage: names.get(r.stage_id) ?? null }))
  }

  // ---------- reads ----------

  async listStages() {
    return (await this.stages()).map(({ id, name, kind }) => ({ id, name, kind }))
  }

  async listCvs(): Promise<CvLite[]> {
    return this.store.listCvs()
  }

  async find(input: unknown) {
    const { query } = parse(FindApplicationsInput, input)
    const [rows, stages] = await Promise.all([this.store.searchApplications(query || null, FIND_LIMIT), this.stages()])
    return this.withStageName<AppSummary>(rows, stages)
  }

  async get(input: unknown) {
    const { id } = parse(GetApplicationInput, input)
    const [app, events, stages] = await Promise.all([this.requireApp(id), this.store.listEvents(id), this.stages()])
    return { ...this.withStageName([app], stages)[0], events }
  }

  async followups() {
    const [apps, stages, staleDays] = await Promise.all([this.store.listAppsLite(), this.stages(), this.store.staleDays()])
    return getTodayItems(apps, stages, staleDays, this.clock.now()).map((item) => ({
      id: item.app.id,
      company: item.app.company,
      position: item.app.position,
      reason: item.reason,
      days_over: item.daysOver,
      next_action: item.app.next_action,
    }))
  }

  // ---------- writes ----------

  async create(input: unknown): Promise<{ id: string; duplicate: boolean }> {
    const v = parse(CreateApplicationInput, input)
    const [stages, cvs] = await Promise.all([this.stages(), this.store.listCvs()])
    const stage = v.stage ? pick(stages, v.stage, "stage") : (stages.find((s) => s.kind === "active") ?? stages[0])
    if (!stage) throw new InputError("The workspace has no stages")
    // No CV unless one is named: a silently attached default CV is usually the wrong one.
    const cv = v.cv ? pick(cvs, v.cv, "CV") : null

    if (!v.force) {
      const company = normalize(v.company)
      const position = normalize(v.position)
      const same = (await this.store.searchApplications(v.company, 50)).find(
        (a) => normalize(a.company) === company && normalize(a.position) === position,
      )
      if (same) return { id: same.id, duplicate: true }
    }

    const id = await this.store.insertApplication({
      company: v.company,
      position: v.position,
      source: v.source ?? null,
      jd_url: v.jd_url ?? null,
      jd_text: v.jd_text ?? null,
      salary: v.salary ?? null,
      location: v.location ?? null,
      next_action: v.next_action ?? null,
      next_action_due: v.next_action_due ?? null,
      applied_at: v.applied_at ?? this.today(),
      stage_id: stage.id,
      cv_version_id: cv?.id ?? null,
    })
    return { id, duplicate: false }
  }

  async update(input: unknown): Promise<{ id: string; before: Record<string, unknown> }> {
    const { id, cv, ...rest } = parse(UpdateApplicationInput, input)
    const patch = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) as ApplicationPatch
    if (cv !== undefined) patch.cv_version_id = cv === null ? null : pick(await this.store.listCvs(), cv, "CV").id
    if (Object.keys(patch).length === 0) throw new InputError("Nothing to update")
    const before = await this.store.updateApplication(id, patch)
    if (!before) throw new NotFoundError(`Application ${id} not found`)
    return { id, before }
  }

  async move(input: unknown): Promise<{ id: string; moved: boolean; stage: string }> {
    const v = parse(MoveStageInput, input)
    const [app, stages] = await Promise.all([this.requireApp(v.id), this.stages()])
    const stage = pick(stages, v.stage, "stage")
    if (app.stage_id === stage.id) return { id: v.id, moved: false, stage: stage.name }
    if (!(await this.store.moveStage(v.id, stage.id, v.date ?? this.today()))) {
      throw new NotFoundError(`Application ${v.id} not found`)
    }
    return { id: v.id, moved: true, stage: stage.name }
  }

  async addEvent(input: unknown): Promise<{ id: string }> {
    const v = parse(AddEventInput, input)
    await this.requireApp(v.id)
    await this.store.insertEvent({
      application_id: v.id,
      type: v.type,
      stage_id: null,
      event_date: v.date ?? this.today(),
      interviewer: v.interviewer ?? null,
      notes: v.notes ?? null,
      questions: v.questions ?? null,
    })
    return { id: v.id }
  }
}
