import { AuthError } from "./errors"
import type { AccessPolicy, TokenRepository } from "./ports"
import { TokenCodec } from "./token-codec"
import type { Clock, TokenContext, TokenRecord } from "./types"

const TOUCH_EVERY_MS = 60_000

/** Turns an Authorization header into a verified caller, or throws AuthError. */
export class TokenAuthenticator {
  constructor(
    private readonly tokens: TokenRepository,
    private readonly policy: AccessPolicy,
    private readonly clock: Clock,
  ) {}

  async authenticate(authorization: string | null): Promise<TokenContext> {
    const token = TokenCodec.fromAuthorizationHeader(authorization)
    if (!token) throw new AuthError()

    const record = await this.tokens.findByHash(TokenCodec.hash(token))
    const now = this.clock.now()
    if (!record || !this.isActive(record, now)) throw new AuthError()
    if (!(await this.policy.isStillAllowed(record.userId, record.workspaceId))) throw new AuthError()

    if (!record.lastUsedAt || now.getTime() - record.lastUsedAt.getTime() > TOUCH_EVERY_MS) {
      await this.tokens.touch(record.id, now)
    }
    return {
      tokenId: record.id,
      workspaceId: record.workspaceId,
      userId: record.userId,
      scopes: new Set(record.scopes),
    }
  }

  private isActive(record: TokenRecord, now: Date): boolean {
    return record.revokedAt === null && record.expiresAt.getTime() > now.getTime()
  }
}
