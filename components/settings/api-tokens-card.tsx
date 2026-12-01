"use client"

import { useState, useTransition } from "react"
import { Check, Copy, KeyRound, Loader2, Plus } from "lucide-react"
import { toast } from "sonner"
import { ResponsiveDialog } from "@/components/responsive-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect } from "@/components/ui/native-select"
import type { ApiTokenRow } from "@/lib/data/queries"
import { createApiToken, revokeApiToken } from "@/lib/data/token-actions"
import { formatDate } from "@/lib/format"
import { mcpSetupCommand, TOKEN_DAYS } from "@/lib/mcp/token-request"

function status(t: ApiTokenRow, now: number): { label: string; active: boolean } {
  if (t.revoked_at) return { label: "Đã thu hồi", active: false }
  if (new Date(t.expires_at).getTime() <= now) return { label: "Hết hạn", active: false }
  return { label: "Đang dùng", active: true }
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <div className="flex gap-2">
        <code className="min-w-0 flex-1 rounded-lg border bg-muted/50 p-2 text-xs break-all">{value}</code>
        <Button
          type="button"
          size="icon"
          variant="outline"
          aria-label={`Copy ${label}`}
          onClick={async () => {
            await navigator.clipboard.writeText(value)
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          }}
        >
          {copied ? <Check /> : <Copy />}
        </Button>
      </div>
    </div>
  )
}

export function ApiTokensCard({ tokens, baseUrl }: { tokens: ApiTokenRow[]; baseUrl: string }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState("Claude Code")
  const [days, setDays] = useState<number>(90)
  const [secret, setSecret] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  // eslint-disable-next-line react-hooks/purity -- display-only status; a stale "now" is harmless
  const now = Date.now()

  const close = () => {
    setOpen(false)
    setSecret(null) // the secret is shown once, then forgotten
  }

  return (
    <section className="space-y-3 rounded-xl border bg-card p-4" aria-labelledby="tokens-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="tokens-title" className="flex items-center gap-2 font-semibold">
          <KeyRound className="size-4" /> Claude / API token
        </h2>
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
          <Plus /> Tạo token
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Cho Claude Code ghi nhận và cập nhật đơn ứng tuyển qua MCP. Token chỉ dùng được cho workspace này, không xoá được dữ
        liệu, và mọi thao tác đều được ghi lại.
      </p>

      {tokens.length > 0 && (
        <ul className="divide-y rounded-lg border text-sm">
          {tokens.map((t) => {
            const s = status(t, now)
            return (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <div className="min-w-0">
                  <p className="font-medium">
                    {t.name} <code className="text-xs text-muted-foreground">{t.prefix}…</code>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Tạo {formatDate(t.created_at)} · Hết hạn {formatDate(t.expires_at)} · Dùng lần cuối{" "}
                    {t.last_used_at ? formatDate(t.last_used_at) : "chưa dùng"}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={s.active ? "secondary" : "outline"}>{s.label}</Badge>
                  {s.active && (
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={pending}
                      onClick={() =>
                        startTransition(async () => {
                          if (!confirm(`Thu hồi token "${t.name}"? Claude sẽ mất quyền truy cập ngay.`)) return
                          const res = await revokeApiToken(t.id)
                          if (res.ok) toast.success("Đã thu hồi token")
                          else toast.error(res.error)
                        })
                      }
                    >
                      Thu hồi
                    </Button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <ResponsiveDialog open={open} onOpenChange={(o) => !o && close()} title={secret ? "Token mới" : "Tạo token cho Claude"}>
        {secret ? (
          <div className="space-y-4">
            <p className="text-sm text-amber-700 dark:text-amber-400">
              Token chỉ hiện một lần. Làm đúng thứ tự dưới đây rồi mới đóng hộp thoại.
            </p>
            <ol className="list-decimal space-y-3 pl-5 text-sm">
              <li className="space-y-1.5">
                <p>
                  Mở PowerShell <b>trong thư mục dự án</b> bạn dùng Claude Code, copy và chạy lệnh này. Lệnh không chứa token, và chỉ
                  đăng ký cho thư mục đó (không gắn với tài khoản Claude).
                </p>
                <CopyField label="Lệnh cài đặt" value={mcpSetupCommand(baseUrl)} />
              </li>
              <li className="space-y-1.5">
                <p>
                  Khi PowerShell hỏi <code>Paste the Job Tracker token (hidden)</code>, copy token này, dán vào (màn hình không hiện gì) rồi
                  Enter. Token được mã hoá bằng Windows DPAPI, chỉ tài khoản Windows này trên máy này đọc được.
                </p>
                <CopyField label="Token" value={secret} />
              </li>
              <li>Mở lại Claude Code trong thư mục đó.</li>
            </ol>
            <p className="text-xs text-muted-foreground">
              Lần đầu trên máy mới: copy <code>scripts/mcp/setup.ps1</code> và <code>get-header.ps1</code> của repo vào{" "}
              <code>%USERPROFILE%\.job-tracker\</code>.
            </p>
            <Button className="w-full" onClick={close}>
              Đã lưu token, đóng
            </Button>
          </div>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              startTransition(async () => {
                const res = await createApiToken({ name, days })
                if (!res.ok) return void toast.error(res.error)
                setSecret(res.data.token)
              })
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="token-name">Tên</Label>
              <Input id="token-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="token-days">Thời hạn</Label>
              <NativeSelect id="token-days" value={String(days)} onChange={(e) => setDays(Number(e.target.value))}>
                {TOKEN_DAYS.map((d) => (
                  <option key={d} value={d}>
                    {d} ngày
                  </option>
                ))}
              </NativeSelect>
            </div>
            <Button type="submit" className="w-full" disabled={pending}>
              {pending && <Loader2 className="animate-spin" />} Tạo token
            </Button>
          </form>
        )}
      </ResponsiveDialog>
    </section>
  )
}
