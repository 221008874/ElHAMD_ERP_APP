/**
 * A "next step" attached to a refusal: the page that unblocks the action.
 *
 * Carried by errors so the UI can offer a LINK beside the message instead of a
 * sentence the user has to decode into a destination ("activate a BOM first" →
 * which page?).
 */
export interface ErrorAction {
  /** What the user will do, in Arabic ("فتح قوائم المواد"). */
  label: string;
  /** In-app route to that page. */
  to: string;
}

/**
 * An error that knows where the user has to go next.
 *
 * Services throw this when a refusal names a prerequisite document or setting
 * (an inactive BOM, a missing warehouse, a closed fiscal period, accounting
 * not configured). It is a plain `Error` subclass, so every existing
 * `catch (e) { e.message }` path keeps working; the UI additionally reads
 * `action` to render the link.
 */
export class ActionRequiredError extends Error {
  constructor(
    message: string,
    public readonly action: ErrorAction,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'ActionRequiredError';
  }
}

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
