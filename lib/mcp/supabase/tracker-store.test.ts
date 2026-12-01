import { describe, expect, it } from "vitest"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { Database } from "@/lib/supabase/types"
import { SupabaseTrackerStore } from "./tracker-store"

const WS = "11111111-1111-4111-8111-111111111111"
const APP = "22222222-2222-4222-8222-222222222222"
const STAGE = "33333333-3333-4333-8333-333333333333"

type Call = [string, unknown[]]
type Chain = { table: string; calls: Call[] }

/** A Supabase client that records every query chain and answers with stub rows. */
function recordingClient() {
  const chains: Chain[] = []
  const rpcs: string[] = []
  const row = { id: APP, stage_id: STAGE, company: "Acme", position: "AI", next_action: "old", stale_days: 7 }
  const builder = (chain: Chain): unknown =>
    new Proxy(
      {},
      {
        get(_t, prop: string) {
          if (prop === "then") {
            const single = chain.calls.some(([m]) => m === "single" || m === "maybeSingle")
            return (resolve: (v: unknown) => void) => resolve({ data: single ? row : [row], error: null })
          }
          return (...args: unknown[]) => {
            chain.calls.push([prop, args])
            return builder(chain)
          }
        },
      },
    )
  const client = {
    from(table: string) {
      const chain = { table, calls: [] as Call[] }
      chains.push(chain)
      return builder(chain)
    },
    rpc(name: string) {
      rpcs.push(name)
      return Promise.resolve({ data: null, error: null })
    },
  }
  return { client: client as unknown as SupabaseClient<Database>, chains, rpcs }
}

function scoped(chain: Chain): boolean {
  const filtered = chain.calls.some(([m, a]) => m === "eq" && a[0] === "workspace_id" && a[1] === WS)
  const inserts = chain.calls.filter(([m]) => m === "insert")
  const insertScoped =
    inserts.length > 0 &&
    inserts.every(([, [rows]]) => ([] as Record<string, unknown>[]).concat(rows as Record<string, unknown>).every((r) => r.workspace_id === WS))
  return filtered || insertScoped
}

describe("SupabaseTrackerStore", () => {
  async function exerciseAll() {
    const rec = recordingClient()
    const store = new SupabaseTrackerStore(rec.client, WS)
    await store.listStages()
    await store.listCvs()
    await store.searchApplications("acme", 20)
    await store.searchApplications(null, 20)
    await store.getApplication(APP)
    await store.listEvents(APP)
    await store.listAppsLite()
    await store.staleDays()
    await store.insertApplication({
      company: "Acme", position: "AI", applied_at: "2026-12-01", stage_id: STAGE, cv_version_id: null,
      source: null, jd_url: null, jd_text: null, salary: null, location: null, next_action: null, next_action_due: null,
    })
    await store.updateApplication(APP, { next_action: "new" })
    await store.moveStage(APP, STAGE, "2026-12-01")
    await store.insertEvent({ application_id: APP, type: "note", stage_id: null, event_date: "2026-12-01", interviewer: null, notes: "x", questions: null })
    await store.insertCv({ name: "CV", file_path: `${WS}/x.pdf`, file_type: "pdf", extracted_text: "t", is_default: true })
    return rec
  }

  it("scopes every query to the token's workspace", async () => {
    const { chains } = await exerciseAll()
    expect(chains.length).toBeGreaterThan(10)
    for (const chain of chains) expect({ table: chain.table, scoped: scoped(chain) }).toEqual({ table: chain.table, scoped: true })
  })

  it("never calls move_application or any other RPC (they trust auth.uid(), which the service role lacks)", async () => {
    const { rpcs } = await exerciseAll()
    expect(rpcs).toEqual([])
  })

  it("marks every event it writes as via mcp", async () => {
    const { chains } = await exerciseAll()
    const eventInserts = chains.filter((c) => c.table === "stage_events").flatMap((c) => c.calls.filter(([m]) => m === "insert"))
    expect(eventInserts.length).toBe(3)
    for (const [, [rowArg]] of eventInserts) expect(rowArg).toMatchObject({ via: "mcp", workspace_id: WS })
  })

  it("returns the previous values of an update", async () => {
    const { client } = recordingClient()
    expect(await new SupabaseTrackerStore(client, WS).updateApplication(APP, { next_action: "new" })).toEqual({ next_action: "old" })
  })

  it("neutralises PostgREST filter syntax in search text", async () => {
    const { client, chains } = recordingClient()
    await new SupabaseTrackerStore(client, WS).searchApplications('Acme, Inc.),id.eq.x', 5)
    const or = chains[0].calls.find(([m]) => m === "or")
    expect(or?.[1][0]).toBe("company.ilike.%Acme_ Inc.__id.eq.x%,position.ilike.%Acme_ Inc.__id.eq.x%")
  })
})

describe("SupabaseTrackerStore.insertCv", () => {
  it("refuses a file path outside the workspace folder", async () => {
    const { client } = recordingClient()
    await expect(
      new SupabaseTrackerStore(client, WS).insertCv({ name: "CV", file_path: "other-ws/x.pdf", file_type: "pdf", extracted_text: "", is_default: false }),
    ).rejects.toThrow(/workspace/)
  })
})
