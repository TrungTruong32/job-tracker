import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { AppLite, StageKind, StageLite } from "@/lib/domain"
import type { Database } from "@/lib/supabase/types"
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
} from "../core/ports"

const SUMMARY = "id, company, position, stage_id, applied_at, last_activity_at, jd_url"
const DETAIL = `${SUMMARY}, source, jd_text, salary, location, next_action, next_action_due, cv_version_id`
const LITE = "id, company, position, stage_id, source, cv_version_id, applied_at, last_activity_at, next_action, next_action_due"
const EVENT = "id, type, stage_id, event_date, interviewer, notes, questions, via"

/** Characters with meaning in PostgREST filters or LIKE patterns become a single-char wildcard. */
const likeSafe = (text: string) => text.replace(/[,()%_*\\"':]/g, "_")

function check<T>({ data, error }: { data: T; error: unknown }): T {
  if (error) throw error
  return data
}

function list<T>(res: { data: T[] | null; error: unknown }): T[] {
  return check(res) ?? []
}

function one<T>(res: { data: T | null; error: unknown }): T {
  const row = check(res)
  if (!row) throw new Error("Expected one row")
  return row
}

/**
 * TrackerStore on Supabase with the service-role client. RLS does not apply, so
 * EVERY query here filters by (or inserts) `this.workspaceId`. Do not call RPCs
 * that rely on auth.uid(): there is no user behind the service role.
 */
export class SupabaseTrackerStore implements TrackerStore {
  constructor(
    private readonly db: SupabaseClient<Database>,
    private readonly workspaceId: string,
  ) {}

  async listStages(): Promise<StageLite[]> {
    const rows = list(
      await this.db.from("stages").select("id, name, position, kind").eq("workspace_id", this.workspaceId).order("position"),
    )
    return rows.map((r) => ({ ...r, kind: r.kind as StageKind }))
  }

  async listCvs(): Promise<CvLite[]> {
    return list(
      await this.db
        .from("cv_versions")
        .select("id, name, is_default")
        .eq("workspace_id", this.workspaceId)
        .order("created_at", { ascending: false }),
    )
  }

  async searchApplications(text: string | null, limit: number): Promise<AppSummary[]> {
    let q = this.db
      .from("applications")
      .select(SUMMARY)
      .eq("workspace_id", this.workspaceId)
      .order("last_activity_at", { ascending: false })
      .limit(limit)
    if (text?.trim()) {
      const t = likeSafe(text.trim())
      q = q.or(`company.ilike.%${t}%,position.ilike.%${t}%`)
    }
    return list(await q)
  }

  async getApplication(id: string): Promise<AppDetail | null> {
    return check(await this.db.from("applications").select(DETAIL).eq("workspace_id", this.workspaceId).eq("id", id).maybeSingle())
  }

  async listEvents(applicationId: string): Promise<EventRow[]> {
    return list(
      await this.db
        .from("stage_events")
        .select(EVENT)
        .eq("workspace_id", this.workspaceId)
        .eq("application_id", applicationId)
        .order("event_date", { ascending: false }),
    )
  }

  async listAppsLite(): Promise<AppLite[]> {
    return list(await this.db.from("applications").select(LITE).eq("workspace_id", this.workspaceId))
  }

  async staleDays(): Promise<number> {
    const row = check(await this.db.from("settings").select("stale_days").eq("workspace_id", this.workspaceId).maybeSingle())
    return row?.stale_days ?? 7
  }

  async insertApplication(row: NewApplication): Promise<string> {
    const { id } = one<{ id: string }>(
      await this.db
        .from("applications")
        .insert({ ...row, workspace_id: this.workspaceId })
        .select("id")
        .single(),
    )
    await this.insertEventRow({
      application_id: id, type: "stage_change", stage_id: row.stage_id, event_date: row.applied_at,
      interviewer: null, notes: null, questions: null,
    })
    return id
  }

  async updateApplication(id: string, patch: ApplicationPatch): Promise<Record<string, unknown> | null> {
    const keys = Object.keys(patch)
    const current = check(
      await this.db.from("applications").select(keys.join(", ")).eq("workspace_id", this.workspaceId).eq("id", id).maybeSingle(),
    ) as Record<string, unknown> | null
    if (!current) return null
    check(await this.db.from("applications").update(patch).eq("workspace_id", this.workspaceId).eq("id", id))
    return Object.fromEntries(keys.map((k) => [k, current[k] ?? null]))
  }

  async moveStage(applicationId: string, stageId: string, date: string): Promise<boolean> {
    const moved = list(
      await this.db
        .from("applications")
        .update({ stage_id: stageId, last_activity_at: new Date().toISOString() })
        .eq("workspace_id", this.workspaceId)
        .eq("id", applicationId)
        .select("id"),
    )
    if (moved.length === 0) return false
    await this.insertEventRow({
      application_id: applicationId, type: "stage_change", stage_id: stageId, event_date: date,
      interviewer: null, notes: null, questions: null,
    })
    return true
  }

  async insertEvent(row: NewEvent): Promise<void> {
    await this.insertEventRow(row)
    check(
      await this.db
        .from("applications")
        .update({ last_activity_at: new Date().toISOString() })
        .eq("workspace_id", this.workspaceId)
        .eq("id", row.application_id),
    )
  }

  async insertCv(row: NewCv): Promise<string> {
    if (!row.file_path.startsWith(`${this.workspaceId}/`)) throw new Error("CV file is outside this workspace")
    const { count, error } = await this.db
      .from("cv_versions")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", this.workspaceId)
    if (error) throw error
    const makeDefault = row.is_default || !count
    if (makeDefault) {
      check(await this.db.from("cv_versions").update({ is_default: false }).eq("workspace_id", this.workspaceId).eq("is_default", true))
    }
    const { id } = one<{ id: string }>(
      await this.db
        .from("cv_versions")
        .insert({ ...row, is_default: makeDefault, workspace_id: this.workspaceId })
        .select("id")
        .single(),
    )
    return id
  }

  private async insertEventRow(row: NewEvent): Promise<void> {
    check(await this.db.from("stage_events").insert({ ...row, workspace_id: this.workspaceId, via: "mcp" }))
  }
}
