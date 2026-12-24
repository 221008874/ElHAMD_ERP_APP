export interface ErrorContext {
  code: string;
  message: string;
  details?: Record<string, unknown>;
  recoverable?: boolean;
  retryAction?: () => Promise<void>;
  helpUrl?: string;
}