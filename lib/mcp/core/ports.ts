// Interfaces the core depends on (dependency inversion). Supabase adapters live
// in lib/mcp/supabase; in-memory fakes for tests live in lib/mcp/core/testing.
import type { AppLite, StageLite } from "@/lib/domain"
import type { TokenRecord } from "./types"

export interface TokenRepository {
  findByHash(hash: string): Promise<TokenRecord | null>
  touch(id: string, at: Date): Promise<void>
}

/** Is the token's owner still allowed to act on the workspace (owner + allowlisted)? */
export interface AccessPolicy {
  isStillAllowed(userId: string, workspaceId: string): Promise<boolean>
}

export interface RateLimiter {
  allow(tokenId: string, now: Date): Promise<boolean>
}

export type AuditEntry = {
  tokenId: string
  workspaceId: string
  tool: string
  applicationId: string | null
  ok: boolean
  error: string | null
  before: Record<string, unknown> | null
}

export interface AuditLog {
  record(entry: AuditEntry): Promise<void>
}

// ---------- tracker data (every implementation is bound to ONE workspace) ----------

export type CvLite = { id: string; name: string; is_default: boolean }

export type AppSummary = {
  id: string
  company: string
  position: string
  stage_id: string
  applied_at: string
  last_activity_at: string
  jd_url: string | null
}

/** Fields Claude may write on an application (stage changes go through moveStage). */
export type AppFields = {
  source: string | null
  jd_url: string | null
  jd_text: string | null
  salary: string | null
  location: string | null
  next_action: string | null
  next_action_due: string | null
}

export type AppDetail = AppSummary &
  AppFields & {
    cv_version_id: string | null
  }

export type NewApplication = AppFields & {
  company: string
  position: string
  applied_at: string
  stage_id: string
  cv_version_id: string | null
}

export type ApplicationPatch = Partial<AppFields & { company: string; position: string; applied_at: string; cv_version_id: string | null }>

export type EventRow = {
  id: string
  type: string
  stage_id: string | null
  event_date: string
  interviewer: string | null
  notes: string | null
  questions: string | null
  via: string | null
}

export type NewEvent = {
  application_id: string
  type: "stage_change" | "note" | "interview"
  stage_id: string | null
  event_date: string
  interviewer: string | null
  notes: string | null
  questions: string | null
}

export interface TrackerStore {
  listStages(): Promise<StageLite[]>
  listCvs(): Promise<CvLite[]>
  searchApplications(text: string | null, limit: number): Promise<AppSummary[]>
  getApplication(id: string): Promise<AppDetail | null>
  listEvents(applicationId: string): Promise<EventRow[]>
  listAppsLite(): Promise<AppLite[]>
  staleDays(): Promise<number>
  /** Inserts the application and its first stage_change event; returns the new id. */
  insertApplication(row: NewApplication): Promise<string>
  /** Previous values of the patched fields, or null when the application is not in this workspace. */
  updateApplication(id: string, patch: ApplicationPatch): Promise<Record<string, unknown> | null>
  /** Sets the stage and inserts a stage_change event; false when the application is not in this workspace. */
  moveStage(applicationId: string, stageId: string, date: string): Promise<boolean>
  insertEvent(row: NewEvent): Promise<void>
  /** Inserts a CV version; when it is the default (or the first one), the old default is cleared. */
  insertCv(row: NewCv): Promise<string>
}

// ---------- CV files ----------

export type NewCv = {
  name: string
  file_path: string
  file_type: "pdf" | "tex"
  extracted_text: string
  is_default: boolean
}

/** Private CV file storage (the `cvs` bucket). Paths are `<workspace_id>/<uuid>.<pdf|tex>`. */
export interface CvFileStorage {
  /** A short-lived URL that accepts one PUT of the file at `path`. */
  createUploadUrl(path: string): Promise<string>
  /** The file's bytes, or null when nothing was uploaded there. */
  read(path: string): Promise<Uint8Array | null>
  remove(path: string): Promise<void>
}

export type CvTextExtractor = (bytes: Uint8Array, type: "pdf" | "tex") => Promise<{ text: string; tooShort: boolean }>
