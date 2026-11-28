import { success } from "@backendos/shared";
import type { FastifyReply } from "fastify";

export interface SendOptions {
  message?: string;
  status?: number;
  meta?: Record<string, unknown>;
}

/** Sends the standard success envelope with the request id attached. */
export function sendSuccess<T>(reply: FastifyReply, data: T, options: SendOptions = {}): FastifyReply {
  return reply.status(options.status ?? 200).send(
    success(data, {
      ...(options.message ? { message: options.message } : {}),
      meta: { requestId: reply.request.id, ...(options.meta ?? {}) },
    }),
  );
}

/** Adds pagination metadata to a list response. */
export function sendPaginated<T>(
  reply: FastifyReply,
  items: T[],
  pagination: Record<string, unknown>,
  message?: string,
): FastifyReply {
  return sendSuccess(reply, { items }, {
    ...(message ? { message } : {}),
    meta: { requestId: reply.request.id, pagination },
  });
}
