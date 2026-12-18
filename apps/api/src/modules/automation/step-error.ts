/** A failure of a step: a code (the one of an `AppError` when an operation refused), a message for people, and whether trying again can help. */
export class StepError extends Error {
  constructor(readonly code: string, message: string, readonly details?: unknown, readonly retryable = false) {
    super(message);
  }
}
