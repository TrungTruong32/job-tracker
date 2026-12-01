import { createHash, randomBytes } from "node:crypto"

const TOKEN_RE = /^jt_[A-Za-z0-9_-]{43}$/
const HEADER_RE = /^Bearer (\S+)$/i

/** Creates, hashes and parses personal access tokens (`jt_` + 32 random bytes, base64url). */
export class TokenCodec {
  static readonly PREFIX_LENGTH = 8

  static generate(): { token: string; hash: string; prefix: string } {
    const token = "jt_" + randomBytes(32).toString("base64url")
    return { token, hash: TokenCodec.hash(token), prefix: token.slice(0, TokenCodec.PREFIX_LENGTH) }
  }

  static hash(token: string): string {
    return createHash("sha256").update(token, "utf8").digest("hex")
  }

  /** The token from `Authorization: Bearer jt_…`, or null when the header is anything else. */
  static fromAuthorizationHeader(header: string | null): string | null {
    const match = header ? HEADER_RE.exec(header) : null
    const token = match?.[1]
    return token && TOKEN_RE.test(token) ? token : null
  }
}
