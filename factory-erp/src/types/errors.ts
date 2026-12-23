export class AuthorizationError extends Error {
  constructor(
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'AuthorizationError';
  }
}

export class TransactionError extends Error {
  constructor(
    message: string,
    public readonly operation?: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'TransactionError';
  }
}

/**
 * Thrown when an accounting journal entry could not be posted for a business
 * transaction that requires it. Carries the reason (e.g. auto-posting disabled,
 * account not configured, period closed) so callers can surface a useful
 * message and roll back the business mutation.
 */
export class AccountingPostingError extends Error {
  constructor(
    message: string,
    public readonly reason?: string,
  ) {
    super(message);
    this.name = 'AccountingPostingError';
  }
}
