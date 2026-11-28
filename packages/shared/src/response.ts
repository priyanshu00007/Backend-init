import type { ErrorCode } from "./errors";

/** Standard success envelope used by every endpoint. */
export interface ApiSuccess<T> {
  success: true;
  message: string;
  data: T;
  meta: Record<string, unknown>;
}

/** Standard error envelope. */
export interface ApiFailure {
  success: false;
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
  };
  meta: Record<string, unknown>;
}

export interface SuccessOptions {
  message?: string;
  meta?: Record<string, unknown>;
}

export function success<T>(data: T, options: SuccessOptions = {}): ApiSuccess<T> {
  return {
    success: true,
    message: options.message ?? "Operation completed",
    data,
    meta: options.meta ?? {},
  };
}

export function failure(
  code: ErrorCode,
  message: string,
  meta: Record<string, unknown> = {},
  details?: unknown,
): ApiFailure {
  return {
    success: false,
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
    meta,
  };
}
