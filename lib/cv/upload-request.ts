import "server-only"
import { MAX_CV_BYTES, cvTypeOf, extractCvText, type CvFileType } from "./extract"

/** Saves the CV bytes in the workspace's folder of the `cvs` bucket and returns the storage path. */
export type StoreCv = (workspaceId: string, bytes: Uint8Array, type: CvFileType) => Promise<string>

export type CvUploadResult = { status: number; body: Record<string, unknown> }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Reads an uploaded CV (multipart `file`) and returns its plain text. With a `workspaceId` field it
 * also stores the file, so the browser sends the file exactly once: files picked from Google Drive
 * on a tablet can't be read again by the page after the first send.
 */
export async function handleCvUpload(form: FormData | null, store: StoreCv): Promise<CvUploadResult> {
  const file = form?.get("file")
  if (!form || !(file instanceof File)) return { status: 400, body: { error: "Không có file" } }
  const type = cvTypeOf(file.name)
  if (!type) return { status: 400, body: { error: "Chỉ hỗ trợ file .pdf hoặc .tex" } }
  if (file.size > MAX_CV_BYTES) return { status: 400, body: { error: "File quá lớn (tối đa 4MB)" } }
  const workspaceId = form.get("workspaceId")
  if (workspaceId !== null && (typeof workspaceId !== "string" || !UUID_RE.test(workspaceId))) {
    return { status: 400, body: { error: "Workspace không hợp lệ" } }
  }

  const bytes = new Uint8Array(await file.arrayBuffer())
  let read: { text: string; tooShort: boolean }
  try {
    read = await extractCvText(bytes, type)
  } catch (e) {
    return { status: 422, body: { error: e instanceof Error ? e.message : "Không đọc được file" } }
  }
  if (workspaceId === null) return { status: 200, body: { ...read, type } }

  try {
    const path = await store(workspaceId, bytes, type)
    return { status: 200, body: { ...read, type, path } }
  } catch (e) {
    return { status: 500, body: { error: `Upload file thất bại: ${e instanceof Error ? e.message : String(e)}` } }
  }
}
