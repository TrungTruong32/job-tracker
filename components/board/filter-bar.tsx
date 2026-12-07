"use client"

import { Search, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NativeSelect } from "@/components/ui/native-select"
import type { BoardFilters } from "@/lib/board/filter"
import type { CvVersion, Stage } from "@/lib/data/types"

type Props = {
  filters: BoardFilters
  onChange: (f: BoardFilters) => void
  stages: Stage[]
  sources: string[]
  cvs: CvVersion[]
  /** Kanban columns are already the stages, so it hides the stage filter. */
  showStage?: boolean
  shown: number
  total: number
  actions?: React.ReactNode
}

export function FilterBar({ filters: f, onChange, stages, sources, cvs, showStage = true, shown, total, actions }: Props) {
  const set = (k: keyof BoardFilters, v: string) => onChange({ ...f, [k]: v || undefined })
  const hasFilters = Object.entries(f).some(([k, v]) => v && (showStage || k !== "stageId"))
  const field = "min-w-0 flex-1 sm:w-40 sm:flex-none"

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-auto sm:min-w-64 sm:flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Tìm kiếm"
            placeholder="Tìm công ty, vị trí, địa điểm, nội dung JD…"
            className="h-9 pr-8 pl-8"
            value={f.q ?? ""}
            onChange={(e) => set("q", e.target.value)}
          />
          {f.q && (
            <button
              type="button"
              aria-label="Xoá từ khoá"
              onClick={() => set("q", "")}
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          )}
        </div>

        <div className="flex w-full gap-2 sm:w-auto">
          {showStage && (
            <NativeSelect aria-label="Lọc theo vòng" className={field} value={f.stageId ?? ""} onChange={(e) => set("stageId", e.target.value)}>
              <option value="">Mọi vòng</option>
              {stages.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </NativeSelect>
          )}
          <NativeSelect aria-label="Lọc theo nguồn" className={field} value={f.source ?? ""} onChange={(e) => set("source", e.target.value)}>
            <option value="">Mọi nguồn</option>
            {sources.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </NativeSelect>
          <NativeSelect aria-label="Lọc theo CV" className={field} value={f.cvId ?? ""} onChange={(e) => set("cvId", e.target.value)}>
            <option value="">Mọi CV</option>
            {cvs.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </NativeSelect>
        </div>

        <div className="flex w-full items-center gap-2 sm:w-auto">
          <Input type="date" aria-label="Nộp từ ngày" title="Nộp từ ngày" className="h-9 min-w-0 flex-1 sm:w-36 sm:flex-none" value={f.from ?? ""} onChange={(e) => set("from", e.target.value)} />
          <span className="text-muted-foreground">–</span>
          <Input type="date" aria-label="Nộp đến ngày" title="Nộp đến ngày" className="h-9 min-w-0 flex-1 sm:w-36 sm:flex-none" value={f.to ?? ""} onChange={(e) => set("to", e.target.value)} />
        </div>

        {actions && <div className="flex gap-2">{actions}</div>}
      </div>

      <div className="flex h-6 items-center gap-2 text-xs text-muted-foreground">
        <span>{shown} / {total} đơn</span>
        {hasFilters && (
          <Button variant="ghost" size="xs" onClick={() => onChange({})}>
            <X /> Xoá lọc
          </Button>
        )}
      </div>
    </div>
  )
}
