import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { Database } from "@/lib/supabase/types"
import type { CvFileStorage } from "../core/ports"

const BUCKET = "cvs"

/** The private `cvs` bucket, through the service role. Callers pass workspace-scoped paths only. */
export class SupabaseCvStorage implements CvFileStorage {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async createUploadUrl(path: string): Promise<string> {
    const { data, error } = await this.db.storage.from(BUCKET).createSignedUploadUrl(path)
    if (error) throw error
    return data.signedUrl
  }

  async read(path: string): Promise<Uint8Array | null> {
    const { data, error } = await this.db.storage.from(BUCKET).download(path)
    if (error) {
      const status = (error as { status?: number; statusCode?: string }).status ?? Number((error as { statusCode?: string }).statusCode)
      if (status === 400 || status === 404) return null
      throw error
    }
    return new Uint8Array(await data.arrayBuffer())
  }

  async remove(path: string): Promise<void> {
    const { error } = await this.db.storage.from(BUCKET).remove([path])
    if (error) throw error
  }
}
