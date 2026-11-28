import { Prisma } from "@backendos/database";
import {
  AppError,
  ConflictError,
  InternalError,
  NotFoundError,
  ValidationError,
  failure,
  normalizeError,
} from "@backendos/shared";
import type { FastifyError, FastifyInstance } from "fastify";
import { ZodError } from "zod";

function isFastifyError(error: unknown): error is FastifyError {
  return typeof error === "object" && error !== null && "statusCode" in error;
}

export async function registerErrorHandler(app: FastifyInstance): Promise<void> {
  app.setErrorHandler((error, request, reply) => {
    const requestId = request.id;

    // Zod validation errors
    if (error instanceof ZodError) {
      const details = error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
        code: issue.code,
      }));
      request.log.info({ requestId, details }, "Request validation failed");
      void reply.status(400).send(
        failure("VALIDATION_ERROR", "Request validation failed", { requestId }, details),
      );
      return;
    }

    if (error instanceof AppError) {
      const level = error.statusCode >= 500 ? "error" : "info";
      request.log[level]({ requestId, err: error, code: error.code }, error.message);
      void reply
        .status(error.statusCode)
        .send(
          failure(
            error.code,
            error.expose ? error.message : "An unexpected error occurred",
            { requestId },
            error.expose ? error.details : undefined,
          ),
        );
      return;
    }

    // Prisma errors are translated, never leaked.
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002") {
        const target = Array.isArray(error.meta?.["target"])
          ? (error.meta?.["target"] as string[]).join(", ")
          : "unique field";
        request.log.info({ requestId, target }, "Unique constraint violation");
        void reply
          .status(409)
          .send(failure("CONFLICT", `A record with this ${target} already exists`, { requestId }));
        return;
      }
      if (error.code === "P2025") {
        void reply.status(404).send(failure("NOT_FOUND", "Resource not found", { requestId }));
        return;
      }
      if (error.code === "P2003") {
        void reply
          .status(409)
          .send(failure("CONFLICT", "Related record constraint failed", { requestId }));
        return;
      }
      request.log.error({ requestId, err: error }, "Unhandled Prisma error");
      void reply
        .status(500)
        .send(failure("INTERNAL_ERROR", "An unexpected error occurred", { requestId }));
      return;
    }

    if (isFastifyError(error)) {
      const status = error.statusCode ?? 500;
      if (status === 429) {
        void reply
          .status(429)
          .send(failure("TOO_MANY_REQUESTS", error.message || "Too many requests", { requestId }));
        return;
      }
      if (status === 413) {
        void reply
          .status(413)
          .send(failure("PAYLOAD_TOO_LARGE", "Request payload too large", { requestId }));
        return;
      }
      if (status >= 400 && status < 500) {
        void reply
          .status(status)
          .send(failure("BAD_REQUEST", error.message, { requestId }));
        return;
      }
    }

    const normalized = normalizeError(error);
    request.log.error({ requestId, err: error }, "Unhandled application error");
    void reply
      .status(normalized.statusCode)
      .send(failure("INTERNAL_ERROR", "An unexpected error occurred", { requestId }));
  });

  app.setNotFoundHandler((request, reply) => {
    void reply
      .status(404)
      .send(failure("NOT_FOUND", `Route ${request.method} ${request.url} not found`, { requestId: request.id }));
  });
}

export { ConflictError, InternalError, NotFoundError, ValidationError };
