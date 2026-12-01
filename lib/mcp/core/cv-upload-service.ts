import { randomUUID } from "node:crypto"
import { z } from "zod"
import { MAX_CV_BYTES } from "@/lib/cv/file-type"
import { InputError, NotFoundError } from "./errors"
import type { CvFileStorage, CvTextExtractor, TrackerStore } from "./ports"
import { BeginCvUploadInput, FinishCvUploadInput } from "./schemas"

const CONTENT_TYPE = { pdf: "application/pdf", tex: "text/plain" } as const
const UPLOAD_ID_RE = /^([0-9a-f-]{36})\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(pdf|tex)$/

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input)
  if (result.success) return result.data
  const issue = result.error.issues[0]
  throw new InputError(`${issue?.path.length ? `${issue.path.join(".")}: ` : ""}${issue?.message ?? "invalid input"}`)
}

const startsWith = (bytes: Uint8Array, magic: string) =>
  bytes.length >= magic.length && [...magic].every((c, i) => bytes[i] === c.charCodeAt(0))

/**
 * Two-step CV upload so the file never travels through the model: `begin` hands out a
 * one-file upload URL inside the workspace folder, the client PUTs the bytes there, and
 * `finish` checks the file, extracts its text and registers the CV version.
 */
export class CvUploadService {
  constructor(
    private readonly workspaceId: string,
    private readonly storage: CvFileStorage,
    private readonly store: TrackerStore,
    private readonly extract: CvTextExtractor,
    private readonly newId: () => string = randomUUID,
  ) {}

  async begin(input: unknown) {
    const { file_type } = parse(BeginCvUploadInput, input)
    const path = `${this.workspaceId}/${this.newId()}.${file_type}`
    return {
      upload_id: path,
      upload_url: await this.storage.createUploadUrl(path),
      method: "PUT" as const,
      headers: { "content-type": CONTENT_TYPE[file_type] },
      max_bytes: MAX_CV_BYTES,
      next: "PUT the raw file bytes to upload_url with these headers, then call finish_cv_upload with upload_id and a name.",
    }
  }

  async finish(input: unknown) {
    const v = parse(FinishCvUploadInput, input)
    const match = UPLOAD_ID_RE.exec(v.upload_id)
    if (!match || match[1] !== this.workspaceId) throw new InputError("Unknown upload_id. Call begin_cv_upload first.")
    const fileType = match[3] as "pdf" | "tex"

    const bytes = await this.storage.read(v.upload_id)
    if (!bytes) throw new NotFoundError("No file at this upload_id yet. PUT the file to upload_url first.")

    const reject = async (message: string): Promise<never> => {
      await this.storage.remove(v.upload_id)
      throw new InputError(message)
    }
    if (bytes.byteLength > MAX_CV_BYTES) await reject("The file is over 4 MB")
    if (fileType === "pdf" && !startsWith(bytes, "%PDF-")) await reject("The file is not a PDF")

    let extracted: { text: string; tooShort: boolean }
    try {
      extracted = await this.extract(bytes, fileType)
    } catch {
      return reject("Could not read text from the file")
    }

    const id = await this.store.insertCv({
      name: v.name,
      file_path: v.upload_id,
      file_type: fileType,
      extracted_text: extracted.text,
      is_default: v.set_default ?? false,
    })
    return { id, name: v.name, file_type: fileType, characters: extracted.text.length, too_short: extracted.tooShort }
  }
}
