import type { PrismaClient } from "@backendos/database";
import { createHash } from "node:crypto";

export interface IdempotencyRecord {
  status: number;
  body: unknown;
}

/** Canonicalises a value so object key order never changes its hash. */
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((key) => [key, canonicalize((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

/** Stable hash of a request body so a replayed key with a different payload is rejected. */
export function hashRequestBody(body: unknown): string {
  return createHash("sha256").update(JSON.stringify(canonicalize(body ?? {}))).digest("hex");
}

export function getHeader(headers: Record<string, unknown>, name: string): string | undefined {
  const value = headers[name.toLowerCase()];
  if (Array.isArray(value)) return typeof value[0] === "string" ? value[0] : undefined;
  return typeof value === "string" ? value : undefined;
}

/** Looks up a previously stored response for this key. */
export async function findIdempotentResponse(
  prisma: PrismaClient,
  scope: string,
  key: string,
): Promise<IdempotencyRecord | undefined> {
  const record = await prisma.idempotencyKey.findUnique({
    where: { scope_key: { scope, key } },
  });
  if (!record) return undefined;
  if (record.expiresAt.getTime() < Date.now()) return undefined;
  return { status: record.responseStatus, body: record.responseBody };
}

/** Stores the response so retries replay it byte-for-byte. */
export async function storeIdempotentResponse(
  prisma: PrismaClient,
  scope: string,
  key: string,
  requestHash: string,
  status: number,
  body: unknown,
  ttlSeconds = 24 * 60 * 60,
): Promise<void> {
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
  await prisma.idempotencyKey.upsert({
    where: { scope_key: { scope, key } },
    create: {
      scope,
      key,
      requestHash,
      responseStatus: status,
      responseBody: body as never,
      expiresAt,
    },
    update: { responseStatus: status, responseBody: body as never, expiresAt },
  });
}
