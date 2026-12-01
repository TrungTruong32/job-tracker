import { beforeEach, describe, expect, it } from "vitest"
import { CvUploadService } from "./cv-upload-service"
import { InputError, NotFoundError } from "./errors"
import { FakeCvStorage } from "./testing/fakes"
import { InMemoryTrackerStore } from "./testing/memory-store"

const WS = "11111111-1111-4111-8111-111111111111"
const ID = "22222222-2222-4222-8222-222222222222"
const PDF = new TextEncoder().encode("%PDF-1.5 fake cv")

describe("CvUploadService", () => {
  let storage: FakeCvStorage
  let store: InMemoryTrackerStore
  let extracted: { bytes: Uint8Array; type: string }[]
  let service: CvUploadService

  beforeEach(() => {
    storage = new FakeCvStorage()
    store = new InMemoryTrackerStore()
    extracted = []
    service = new CvUploadService(WS, storage, store, async (bytes, type) => {
      extracted.push({ bytes, type })
      return { text: "Truong Quoc Trung AI Engineer", tooShort: false }
    }, () => ID)
  })

  describe("begin", () => {
    it("returns a one-file upload URL inside the workspace folder", async () => {
      const r = await service.begin({ file_type: "pdf" })
      expect(r.upload_id).toBe(`${WS}/${ID}.pdf`)
      expect(r.upload_url).toBe(`https://storage.test/upload/${WS}/${ID}.pdf`)
      expect(r.method).toBe("PUT")
      expect(r.headers).toEqual({ "content-type": "application/pdf" })
      expect(r.max_bytes).toBe(4 * 1024 * 1024)
    })

    it("rejects other file types", async () => {
      await expect(service.begin({ file_type: "docx" })).rejects.toBeInstanceOf(InputError)
    })
  })

  describe("finish", () => {
    it("registers the uploaded PDF as a CV version with its text (not default unless asked)", async () => {
      store.addCv("Old", true)
      storage.files.set(`${WS}/${ID}.pdf`, PDF)
      const r = await service.finish({ upload_id: `${WS}/${ID}.pdf`, name: "  CV Senior Engineer  " })
      expect(r).toMatchObject({ name: "CV Senior Engineer", file_type: "pdf", characters: 29, too_short: false })
      expect(store.cvs[1]).toEqual(expect.objectContaining({ id: r.id, name: "CV Senior Engineer", is_default: false }))
      expect(store.cvRows[0]).toMatchObject({ file_path: `${WS}/${ID}.pdf`, file_type: "pdf", extracted_text: "Truong Quoc Trung AI Engineer" })
      expect(extracted[0].type).toBe("pdf")
    })

    it("can make it the default CV", async () => {
      store.addCv("Old", true)
      storage.files.set(`${WS}/${ID}.pdf`, PDF)
      await service.finish({ upload_id: `${WS}/${ID}.pdf`, name: "New", set_default: true })
      expect(store.cvs.filter((c) => c.is_default).map((c) => c.name)).toEqual(["New"])
    })

    it.each([
      ["another workspace's folder", `33333333-3333-4333-8333-333333333333/${ID}.pdf`],
      ["path traversal", `${WS}/../x/${ID}.pdf`],
      ["a non-uuid file name", `${WS}/cv.pdf`],
      ["another extension", `${WS}/${ID}.exe`],
    ])("refuses %s", async (_label, uploadId) => {
      await expect(service.finish({ upload_id: uploadId, name: "x" })).rejects.toBeInstanceOf(InputError)
      expect(store.cvs).toEqual([])
    })

    it("says so when nothing was uploaded yet", async () => {
      await expect(service.finish({ upload_id: `${WS}/${ID}.pdf`, name: "x" })).rejects.toBeInstanceOf(NotFoundError)
    })

    it("deletes and refuses a file that is not really a PDF", async () => {
      storage.files.set(`${WS}/${ID}.pdf`, new TextEncoder().encode("MZ executable"))
      await expect(service.finish({ upload_id: `${WS}/${ID}.pdf`, name: "x" })).rejects.toThrow(/not a PDF/)
      expect(storage.files.has(`${WS}/${ID}.pdf`)).toBe(false)
      expect(store.cvs).toEqual([])
    })

    it("deletes and refuses a file over 4 MB", async () => {
      const big = new Uint8Array(4 * 1024 * 1024 + 1)
      big.set(PDF)
      storage.files.set(`${WS}/${ID}.pdf`, big)
      await expect(service.finish({ upload_id: `${WS}/${ID}.pdf`, name: "x" })).rejects.toThrow(/4 MB/)
      expect(storage.files.size).toBe(0)
    })

    it("deletes the file when its text cannot be read", async () => {
      service = new CvUploadService(WS, storage, store, async () => {
        throw new Error("broken pdf")
      }, () => ID)
      storage.files.set(`${WS}/${ID}.pdf`, PDF)
      await expect(service.finish({ upload_id: `${WS}/${ID}.pdf`, name: "x" })).rejects.toBeInstanceOf(InputError)
      expect(storage.files.size).toBe(0)
    })

    it("accepts a .tex source", async () => {
      storage.files.set(`${WS}/${ID}.tex`, new TextEncoder().encode("\\documentclass{article}"))
      const r = await service.finish({ upload_id: `${WS}/${ID}.tex`, name: "CV tex" })
      expect(r.file_type).toBe("tex")
    })
  })
})
