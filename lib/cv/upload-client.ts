"use client"

import { createClient } from "@/lib/supabase/client"
import { MAX_CV_BYTES, cvTypeOf, type CvFileType } from "./file-type"

/** `path` is where the server stored the file (only when a workspace was given). */
export type ReadCv = { type: CvFileType; text: string; tooShort: boolean; path: string | null }

/**
 * Sends a CV file to the server once: the server pulls its plain text out and, with a workspaceId,
 * stores the file too. The page never reads the file itself, because files picked from Google Drive
 * on a tablet can only be sent by the browser, once. Throws a user-facing message.
 */
export async function readCvFile(file: File, workspaceId?: string): Promise<ReadCv> {
  const type = cvTypeOf(file.name)
  if (!type) throw new Error("Chỉ hỗ trợ file .pdf hoặc .tex")
  if (file.size > MAX_CV_BYTES) throw new Error("File quá lớn (tối đa 4MB)")
  const body = new FormData()
  body.append("file", file)
  if (workspaceId) body.append("workspaceId", workspaceId)
  let res: Response
  try {
    res = await fetch("/api/cv/extract", { method: "POST", body })
  } catch (e) {
    const why = e instanceof Error ? `${e.name}: ${e.message}` : String(e)
    throw new Error(`Không gửi được file lên (${why}) — thử chọn lại file`)
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error ?? `Không đọc được file (HTTP ${res.status})`)
  return { type, text: data.text, tooShort: data.tooShort, path: data.path ?? null }
}

export async function removeCvFile(path: string) {
  await createClient().storage.from("cvs").remove([path])
}

export const cvBaseName = (fileName: string) => fileName.replace(/\.(pdf|tex)$/i, "")
