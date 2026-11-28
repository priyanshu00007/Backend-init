/**
 * Typed application errors.
 *
 * Every failure the API returns is one of these. The HTTP layer maps them to
 * the standard error envelope and never leaks stack traces to clients.
 */

export type ErrorCode =
  | "BAD_REQUEST"
  | "VALIDATION_ERROR"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "UNPROCESSABLE_ENTITY"
  | "TOO_MANY_REQUESTS"
  | "PAYLOAD_TOO_LARGE"
  | "INTERNAL_ERROR"
  | "SERVICE_UNAVAILABLE"
  | "PAYMENT_ERROR"
  | "WEBHOOK_SIGNATURE_INVALID";

export interface AppErrorOptions {
  details?: unknown;
  cause?: unknown;
  /** When false the message is replaced by a generic one in responses. */
  expose?: boolean;
}

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: ErrorCode;
  readonly details?: unknown;
  readonly expose: boolean;

  constructor(
    message: string,
    statusCode: number,
    code: ErrorCode = "INTERNAL_ERROR",
    options: AppErrorOptions = {},
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = options.details;
    this.expose = options.expose ?? statusCode < 500;
    Error.captureStackTrace?.(this, new.target);
  }

  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      details: this.details,
    };
  }
}

export class BadRequestError extends AppError {
  constructor(message = "Bad request", details?: unknown) {
    super(message, 400, "BAD_REQUEST", { details });
  }
}

export class ValidationError extends AppError {
  constructor(message = "Validation failed", details?: unknown) {
    super(message, 400, "VALIDATION_ERROR", { details });
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Authentication required", details?: unknown) {
    super(message, 401, "UNAUTHORIZED", { details });
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "You do not have permission to perform this action", details?: unknown) {
    super(message, 403, "FORBIDDEN", { details });
  }
}

export class NotFoundError extends AppError {
  constructor(resource = "Resource", details?: unknown) {
    super(`${resource} not found`, 404, "NOT_FOUND", { details });
  }
}

export class ConflictError extends AppError {
  constructor(message = "Resource already exists", details?: unknown) {
    super(message, 409, "CONFLICT", { details });
  }
}

export class UnprocessableEntityError extends AppError {
  constructor(message = "Unprocessable entity", details?: unknown) {
    super(message, 422, "UNPROCESSABLE_ENTITY", { details });
  }
}

export class TooManyRequestsError extends AppError {
  constructor(message = "Too many requests", details?: unknown) {
    super(message, 429, "TOO_MANY_REQUESTS", { details });
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(message = "Request payload too large", details?: unknown) {
    super(message, 413, "PAYLOAD_TOO_LARGE", { details });
  }
}

export class InternalError extends AppError {
  constructor(message = "An unexpected error occurred", options: AppErrorOptions = {}) {
    super(message, 500, "INTERNAL_ERROR", { ...options, expose: false });
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = "Service unavailable", details?: unknown) {
    super(message, 503, "SERVICE_UNAVAILABLE", { details });
  }
}

export class PaymentError extends AppError {
  constructor(message = "Payment processing failed", details?: unknown, statusCode = 402) {
    super(message, statusCode, "PAYMENT_ERROR", { details });
  }
}

export class WebhookSignatureError extends AppError {
  constructor(message = "Invalid webhook signature", details?: unknown) {
    super(message, 400, "WEBHOOK_SIGNATURE_INVALID", { details });
  }
}

export interface NormalizedError {
  statusCode: number;
  code: ErrorCode;
  message: string;
  details?: unknown;
  expose: boolean;
  isOperational: boolean;
}

/** Converts anything thrown into a safe, serialisable error shape. */
export function normalizeError(error: unknown): NormalizedError {
  if (error instanceof AppError) {
    return {
      statusCode: error.statusCode,
      code: error.code,
      message: error.expose ? error.message : "An unexpected error occurred",
      details: error.expose ? error.details : undefined,
      expose: error.expose,
      isOperational: true,
    };
  }

  return {
    statusCode: 500,
    code: "INTERNAL_ERROR",
    message: "An unexpected error occurred",
    details: undefined,
    expose: false,
    isOperational: false,
  };
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
