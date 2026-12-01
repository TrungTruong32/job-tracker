/**
 * Errors the MCP layer may show to a caller. `publicMessage` is the only text
 * that leaves the server; anything else (DB errors, stack traces) is replaced
 * by a generic message and kept in the audit log.
 */
export abstract class McpError extends Error {
  abstract readonly kind: "auth" | "forbidden" | "rate_limited" | "invalid_input" | "not_found"
  constructor(readonly publicMessage: string) {
    super(publicMessage)
    this.name = new.target.name
  }
}

export class AuthError extends McpError {
  readonly kind = "auth"
  constructor() {
    super("unauthorized") // one message for every reason: no oracle for guessing tokens
  }
}

export class ForbiddenError extends McpError {
  readonly kind = "forbidden"
}

export class RateLimitError extends McpError {
  readonly kind = "rate_limited"
  constructor() {
    super("Too many requests, try again in a minute")
  }
}

export class InputError extends McpError {
  readonly kind = "invalid_input"
}

export class NotFoundError extends McpError {
  readonly kind = "not_found"
}
