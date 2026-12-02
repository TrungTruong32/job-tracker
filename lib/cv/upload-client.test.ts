import { afterEach, describe, expect, it, vi } from "vitest"

const storage = vi.hoisted(() => ({ upload: vi.fn(), remove: vi.fn() }))
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ storage: { from: () => storage } }) }))

import { readCvFile } from "./upload-client"

const WS = "11111111-2222-4333-8444-555555555555"

/** A file picked from Google Drive on a tablet: the browser can send it, but the page can't read it. */
function unreadableFile(name: string) {
  const file = new File(["%PDF-1.4 hello"], name, { type: "application/pdf" })
  const reads = { arrayBuffer: vi.fn(), stream: vi.fn(), text: vi.fn(), slice: vi.fn(), bytes: vi.fn() }
  for (const fn of Object.values(reads)) fn.mockImplementation(() => {
    throw new DOMException("The requested file could not be read", "NotReadableError")
  })
  return { file: Object.assign(file, reads), reads }
}

function stubFetch(response: () => Response) {
  const fetchMock = vi.fn(async (...args: [url: string, init: RequestInit]) => (void args, response()))
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

describe("readCvFile", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it("sends the picked file once, never reads it in the page, and leaves storing to the server", async () => {
    const fetchMock = stubFetch(() => Response.json({ text: "cv text", tooShort: false, type: "pdf", path: `${WS}/a.pdf` }))
    const { file, reads } = unreadableFile("CV Nguyen Minh An.pdf")

    const read = await readCvFile(file, WS)

    expect(read).toEqual({ type: "pdf", text: "cv text", tooShort: false, path: `${WS}/a.pdf` })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const sent = fetchMock.mock.calls[0][1].body as FormData
    expect(sent.get("workspaceId")).toBe(WS)
    expect((sent.get("file") as File).name).toBe("CV Nguyen Minh An.pdf")
    for (const fn of Object.values(reads)) expect(fn).not.toHaveBeenCalled()
    expect(storage.upload).not.toHaveBeenCalled()
  })

  it("only extracts text when no workspace is given", async () => {
    const fetchMock = stubFetch(() => Response.json({ text: "cv text", tooShort: true, type: "pdf" }))
    const read = await readCvFile(new File(["x"], "cv.pdf"))
    expect(read.path).toBeNull()
    expect((fetchMock.mock.calls[0][1].body as FormData).has("workspaceId")).toBe(false)
  })

  it("shows the real cause when the browser cannot send the file", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")))
    await expect(readCvFile(new File(["x"], "cv.pdf"), WS)).rejects.toThrow("TypeError: Failed to fetch")
  })

  it("passes on the server's error message", async () => {
    stubFetch(() => Response.json({ error: "Upload file thất bại: denied" }, { status: 500 }))
    await expect(readCvFile(new File(["x"], "cv.pdf"), WS)).rejects.toThrow("Upload file thất bại: denied")
  })
})
