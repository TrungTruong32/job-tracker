import { describe, expect, it, vi } from "vitest"
import { handleCvUpload, type StoreCv } from "./upload-request"

const WS = "11111111-2222-4333-8444-555555555555"
const TEX = String.raw`\documentclass{article}\begin{document}\section{Skills} Python, SQL, dashboards for Acme\end{document}`

function form(fields: Record<string, string | File>) {
  const f = new FormData()
  for (const [k, v] of Object.entries(fields)) f.append(k, v)
  return f
}
const texFile = () => new File([TEX], "CV Nguyen Minh An.tex", { type: "text/x-tex" })

describe("handleCvUpload", () => {
  it("extracts and stores the file when a workspace is given", async () => {
    const store = vi.fn<StoreCv>().mockResolvedValue(`${WS}/x.tex`)
    const res = await handleCvUpload(form({ file: texFile(), workspaceId: WS }), store)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ type: "tex", path: `${WS}/x.tex` })
    expect(res.body.text).toContain("Python, SQL")
    expect(store).toHaveBeenCalledWith(WS, new TextEncoder().encode(TEX), "tex")
  })

  it("only extracts without a workspace", async () => {
    const store = vi.fn<StoreCv>()
    const res = await handleCvUpload(form({ file: texFile() }), store)
    expect(res.status).toBe(200)
    expect(res.body).not.toHaveProperty("path")
    expect(store).not.toHaveBeenCalled()
  })

  it("rejects a workspace id that is not a uuid", async () => {
    const store = vi.fn<StoreCv>()
    const res = await handleCvUpload(form({ file: texFile(), workspaceId: "../other" }), store)
    expect(res.status).toBe(400)
    expect(store).not.toHaveBeenCalled()
  })

  it("rejects unsupported files and missing files", async () => {
    const store = vi.fn<StoreCv>()
    expect((await handleCvUpload(form({ file: new File(["x"], "cv.docx") }), store)).status).toBe(400)
    expect((await handleCvUpload(form({}), store)).status).toBe(400)
    expect((await handleCvUpload(null, store)).status).toBe(400)
  })

  it("reports a storage failure", async () => {
    const store = vi.fn<StoreCv>().mockRejectedValue(new Error("new row violates row-level security policy"))
    const res = await handleCvUpload(form({ file: texFile(), workspaceId: WS }), store)
    expect(res).toEqual({ status: 500, body: { error: "Upload file thất bại: new row violates row-level security policy" } })
  })
})
