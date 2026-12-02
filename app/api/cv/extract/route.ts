import { NextResponse, type NextRequest } from "next/server"
import { requireUser } from "@/lib/supabase/server"
import { handleCvUpload, type StoreCv } from "@/lib/cv/upload-request"

// Reads an uploaded CV and returns its plain text; with a workspaceId it also stores the file.
export async function POST(request: NextRequest) {
  let supabase: Awaited<ReturnType<typeof requireUser>>["supabase"]
  try {
    ;({ supabase } = await requireUser())
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Chưa đăng nhập" }, { status: 401 })
  }
  // The user's own session stores the file, so the bucket's workspace-membership policies apply.
  const store: StoreCv = async (workspaceId, bytes, type) => {
    const path = `${workspaceId}/${crypto.randomUUID()}.${type}`
    const { error } = await supabase.storage
      .from("cvs")
      .upload(path, bytes, { contentType: type === "pdf" ? "application/pdf" : "text/plain" })
    if (error) throw new Error(error.message)
    return path
  }
  const form = await request.formData().catch(() => null)
  const { status, body } = await handleCvUpload(form, store)
  return NextResponse.json(body, { status })
}
