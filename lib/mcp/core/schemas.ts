// Input contracts of the MCP tools. Strict objects: unknown keys are errors, so
// Claude gets told instead of having a field silently dropped.
import { z } from "zod"

export const JD_TEXT_MAX = 50_000
const TEXT_MAX = 2_000

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD")
const id = z.uuid()
const name = z.string().trim().min(1).max(200)
const text = (max = TEXT_MAX) => z.string().trim().max(max).transform((v) => v || null)
const url = z
  .string()
  .trim()
  .max(TEXT_MAX)
  .refine((v) => /^https?:\/\//i.test(v), "must start with http:// or https://")
/** Optional and nullable: undefined = leave as is, null = clear. */
const opt = <T extends z.ZodType>(t: T) => t.nullable().optional()

const fields = {
  source: opt(text()),
  jd_url: opt(url),
  jd_text: opt(text(JD_TEXT_MAX)),
  salary: opt(text()),
  location: opt(text()),
  next_action: opt(text()),
  next_action_due: opt(day),
}

export const FindApplicationsInput = z.strictObject({
  query: z.string().trim().max(200).optional().describe("Text to match in company or position; omit to list recent ones"),
})

export const GetApplicationInput = z.strictObject({ id })

export const CreateApplicationInput = z.strictObject({
  company: name,
  position: name,
  ...fields,
  applied_at: day.optional().describe("Defaults to today (Asia/Ho_Chi_Minh)"),
  stage: z.string().trim().min(1).max(200).optional().describe("Stage name or id; defaults to the first active stage"),
  cv: z.string().trim().min(1).max(200).optional().describe("CV version name or id; omit to attach no CV"),
  force: z.boolean().optional().describe("Create even if the same company + position already exists"),
})

export const UpdateApplicationInput = z.strictObject({
  id,
  company: name.optional(),
  position: name.optional(),
  applied_at: day.optional(),
  cv: z.string().trim().min(1).max(200).nullable().optional().describe("CV version name or id to attach; null detaches"),
  ...fields,
})

export const MoveStageInput = z.strictObject({
  id,
  stage: z.string().trim().min(1).max(200).describe("Stage name or id"),
  date: day.optional(),
})

export const AddEventInput = z.strictObject({
  id,
  type: z.enum(["note", "interview"]),
  date: day.optional(),
  interviewer: opt(text()),
  notes: opt(text(10_000)),
  questions: opt(text(10_000)),
})

export const NoInput = z.strictObject({})

export const BeginCvUploadInput = z.strictObject({
  file_type: z.enum(["pdf", "tex"]).describe("pdf for the built CV, tex for its LaTeX source"),
})

export const FinishCvUploadInput = z.strictObject({
  upload_id: z.string().trim().max(200).describe("upload_id returned by begin_cv_upload"),
  name: z.string().trim().min(1).max(120).describe("CV version name, e.g. the file name without extension"),
  set_default: z.boolean().optional().describe("Make it the workspace default CV"),
})
