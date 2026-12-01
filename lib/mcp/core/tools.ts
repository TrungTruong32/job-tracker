// The MCP tool catalogue. Adding a tool = adding an entry here (open/closed);
// the runner and server factory never change.
import type { z } from "zod"
import type { ToolServices } from "./tool-runner"
import {
  AddEventInput,
  BeginCvUploadInput,
  FinishCvUploadInput,
  CreateApplicationInput,
  FindApplicationsInput,
  GetApplicationInput,
  MoveStageInput,
  NoInput,
  UpdateApplicationInput,
} from "./schemas"
import type { Scope } from "./types"

export type ToolOutcome = {
  data: Record<string, unknown>
  applicationId?: string
  before?: Record<string, unknown>
}

export type ToolDefinition = {
  name: string
  title: string
  description: string
  scope: Scope
  input: z.ZodObject
  annotations: { readOnlyHint: boolean; destructiveHint: boolean }
  run(services: ToolServices, input: unknown): Promise<ToolOutcome>
}

const READ = { readOnlyHint: true, destructiveHint: false }
const WRITE = { readOnlyHint: false, destructiveHint: false }

export const TOOLS: readonly ToolDefinition[] = [
  {
    name: "list_stages",
    title: "List stages",
    description: "Pipeline stages of the job tracker, in board order (kind: active | offer | closed).",
    scope: "apps:read",
    input: NoInput,
    annotations: READ,
    run: async ({ applications: s }) => ({ data: { stages: await s.listStages() } }),
  },
  {
    name: "list_cvs",
    title: "List CV versions",
    description: "CV versions that an application can reference.",
    scope: "apps:read",
    input: NoInput,
    annotations: READ,
    run: async ({ applications: s }) => ({ data: { cvs: await s.listCvs() } }),
  },
  {
    name: "find_applications",
    title: "Find applications",
    description: "Search job applications by company or position (max 20). Use before creating one to avoid duplicates.",
    scope: "apps:read",
    input: FindApplicationsInput,
    annotations: READ,
    run: async ({ applications: s }, i) => ({ data: { applications: await s.find(i) } }),
  },
  {
    name: "get_application",
    title: "Get application",
    description: "One job application with its full timeline.",
    scope: "apps:read",
    input: GetApplicationInput,
    annotations: READ,
    run: async ({ applications: s }, i) => {
      const app = await s.get(i)
      return { data: app, applicationId: app.id }
    },
  },
  {
    name: "list_followups",
    title: "List follow-ups",
    description: "Applications that need attention today: next action due, or no activity for too long.",
    scope: "apps:read",
    input: NoInput,
    annotations: READ,
    run: async ({ applications: s }) => ({ data: { followups: await s.followups() } }),
  },
  {
    name: "create_application",
    title: "Log a job application",
    description:
      "Record a new job application. No CV is attached unless cv is given (upload a new one first with begin_cv_upload / finish_cv_upload). If the same company + position exists, returns it with duplicate=true and creates nothing (pass force=true to create anyway).",
    scope: "apps:write",
    input: CreateApplicationInput,
    annotations: WRITE,
    run: async ({ applications: s }, i) => {
      const r = await s.create(i)
      return { data: r, applicationId: r.id }
    },
  },
  {
    name: "update_application",
    title: "Update application details",
    description:
      "Change fields of an application, including its CV (cv: name or id, null detaches). Not its stage: use move_stage. Overwrites the given fields; null clears one.",
    scope: "apps:write",
    input: UpdateApplicationInput,
    annotations: { readOnlyHint: false, destructiveHint: true },
    run: async ({ applications: s }, i) => {
      const r = await s.update(i)
      return { data: { id: r.id, updated: Object.keys(r.before) }, applicationId: r.id, before: r.before }
    },
  },
  {
    name: "move_stage",
    title: "Move application to a stage",
    description: "Move an application to another stage (by name or id); logs it on the timeline.",
    scope: "apps:write",
    input: MoveStageInput,
    annotations: WRITE,
    run: async ({ applications: s }, i) => {
      const r = await s.move(i)
      return { data: r, applicationId: r.id }
    },
  },
  {
    name: "add_event",
    title: "Add note or interview",
    description: "Add a note or an interview (interviewer, notes, questions asked) to an application's timeline.",
    scope: "apps:write",
    input: AddEventInput,
    annotations: WRITE,
    run: async ({ applications: s }, i) => {
      const r = await s.addEvent(i)
      return { data: r, applicationId: r.id }
    },
  },
  {
    name: "begin_cv_upload",
    title: "Start a CV upload",
    description:
      "Step 1 of uploading a CV file (pdf or tex). Returns a short-lived upload_url: PUT the raw file bytes there with the given headers (e.g. curl -X PUT -H 'content-type: application/pdf' --data-binary @file.pdf '<upload_url>'), then call finish_cv_upload.",
    scope: "apps:write",
    input: BeginCvUploadInput,
    annotations: WRITE,
    run: async ({ cvUploads }, i) => ({ data: await cvUploads.begin(i) }),
  },
  {
    name: "finish_cv_upload",
    title: "Finish a CV upload",
    description:
      "Step 2: checks the uploaded file, extracts its text and adds it as a CV version (returns its id). Then pass its name or id as cv to create_application or update_application.",
    scope: "apps:write",
    input: FinishCvUploadInput,
    annotations: WRITE,
    run: async ({ cvUploads }, i) => ({ data: await cvUploads.finish(i) }),
  },
]

export function toolByName(name: string): ToolDefinition {
  const tool = TOOLS.find((t) => t.name === name)
  if (!tool) throw new Error(`Unknown tool ${name}`)
  return tool
}
