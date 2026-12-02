import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/supabase/client", () => ({ createClient: vi.fn() }))

import { readCvFile } from "./upload-client"

/** A file picked from a cloud provider (e.g. Google Drive on a tablet) that can only be read once. */
function readOnceFile(name: string, content: string): File {
  const real = new File([content], name, { type: "application/pdf" })
  let reads = 0
  const fail = () => {
    if (reads++ > 0) throw new TypeError("Failed to fetch")
  }
  return Object.assign(real, {
    arrayBuffer: async () => (fail(), new File([content], name).arrayBuffer()),
    stream: () => (fail(), new File([content], name).stream()),
    text: async () => (fail(), content),
    slice: (...args: Parameters<File["slice"]>) => (fail(), new File([content], name).slice(...args)),
  })
}

describe("readCvFile", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("returns an in-memory copy that can be uploaded after the picked file stops being readable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const sent = (init.body as FormData).get("file") as File
        await sent.arrayBuffer()
        return new Response(JSON.stringify({ text: "cv text", tooShort: false }), { status: 200 })
      }),
    )
    const picked = readOnceFile("CV Nguyen Minh An.pdf", "%PDF-1.4 hello")

    const read = await readCvFile(picked)

    expect(read).toMatchObject({ type: "pdf", text: "cv text", tooShort: false })
    expect(read.file.name).toBe("CV Nguyen Minh An.pdf")
    expect(new TextDecoder().decode(await read.file.arrayBuffer())).toBe("%PDF-1.4 hello")
    expect(new TextDecoder().decode(await read.file.arrayBuffer())).toBe("%PDF-1.4 hello")
  })

  it("explains a file that cannot be read at all", async () => {
    vi.stubGlobal("fetch", vi.fn())
    const broken = Object.assign(new File(["x"], "cv.pdf"), {
      arrayBuffer: async () => {
        throw new DOMException("The requested file could not be read", "NotReadableError")
      },
    })
    await expect(readCvFile(broken)).rejects.toThrow(/chọn lại file/)
    expect(fetch).not.toHaveBeenCalled()
  })
})
