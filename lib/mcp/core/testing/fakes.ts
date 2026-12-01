// In-memory implementations of the core ports, for unit tests only.
import type { AccessPolicy, AuditEntry, AuditLog, CvFileStorage, RateLimiter, TokenRepository } from "../ports"
import type { Clock, TokenRecord } from "../types"

export class FixedClock implements Clock {
  constructor(private current: Date) {}
  now(): Date {
    return new Date(this.current)
  }
  set(date: Date) {
    this.current = date
  }
}

export class FakeTokenRepository implements TokenRepository {
  readonly lookups: string[] = []
  readonly touched: { id: string; at: Date }[] = []
  private readonly byHash = new Map<string, TokenRecord>()

  add(hash: string, record: TokenRecord): this {
    this.byHash.set(hash, record)
    return this
  }
  async findByHash(hash: string): Promise<TokenRecord | null> {
    this.lookups.push(hash)
    return this.byHash.get(hash) ?? null
  }
  async touch(id: string, at: Date): Promise<void> {
    this.touched.push({ id, at })
  }
}

export class FakeAccessPolicy implements AccessPolicy {
  constructor(public allowed = true) {}
  async isStillAllowed(): Promise<boolean> {
    return this.allowed
  }
}

export class FakeRateLimiter implements RateLimiter {
  constructor(public allowed = true) {}
  async allow(): Promise<boolean> {
    return this.allowed
  }
}

export class MemoryAuditLog implements AuditLog {
  readonly entries: AuditEntry[] = []
  async record(entry: AuditEntry): Promise<void> {
    this.entries.push(entry)
  }
}

export class FakeCvStorage implements CvFileStorage {
  readonly files = new Map<string, Uint8Array>()
  async createUploadUrl(path: string): Promise<string> {
    return `https://storage.test/upload/${path}`
  }
  async read(path: string): Promise<Uint8Array | null> {
    return this.files.get(path) ?? null
  }
  async remove(path: string): Promise<void> {
    this.files.delete(path)
  }
}
