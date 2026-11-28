import {
  ALL_PERMISSIONS,
  AUDIT_ACTIONS,
  BadRequestError,
  NotFoundError,
  generateApiKey,
} from "@backendos/shared";
import type { RequestMetadata } from "@backendos/types";
import type { FastifyInstance } from "fastify";
import { writeAuditLog } from "../../lib/audit";

export async function listApiKeys(app: FastifyInstance, organizationId: string): Promise<unknown[]> {
  const keys = await app.prisma.apiKey.findMany({
    where: { organizationId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      keyPrefix: true,
      scopes: true,
      lastUsedAt: true,
      expiresAt: true,
      revokedAt: true,
      createdAt: true,
      user: { select: { id: true, email: true } },
    },
  });

  return keys.map((key) => ({
    ...key,
    active: !key.revokedAt && (!key.expiresAt || key.expiresAt.getTime() > Date.now()),
  }));
}

export async function createApiKey(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  input: { name: string; scopes?: string[]; expiresAt?: Date },
  meta: RequestMetadata,
): Promise<unknown> {
  const scopes = input.scopes && input.scopes.length > 0 ? input.scopes : [];
  const unknown = scopes.filter(
    (scope) => !(ALL_PERMISSIONS as readonly string[]).includes(scope),
  );
  if (unknown.length > 0) {
    throw new BadRequestError("API key contains unknown scopes", unknown);
  }

  const generated = generateApiKey("bk");
  const apiKey = await app.prisma.apiKey.create({
    data: {
      organizationId,
      userId: actorUserId,
      name: input.name,
      keyPrefix: generated.keyPrefix,
      keyHash: generated.keyHash,
      scopes: scopes as never,
      expiresAt: input.expiresAt ?? null,
    },
    select: {
      id: true,
      name: true,
      keyPrefix: true,
      scopes: true,
      expiresAt: true,
      createdAt: true,
    },
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.API_KEY_CREATED,
    resource: "api_key",
    resourceId: apiKey.id,
    actorUserId,
    organizationId,
    metadata: { name: input.name, scopes },
    request: meta,
  });

  // The secret is returned exactly once.
  return { ...apiKey, key: generated.key };
}

export async function revokeApiKey(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  keyId: string,
  meta: RequestMetadata,
) {
  const apiKey = await app.prisma.apiKey.findFirst({ where: { id: keyId, organizationId } });
  if (!apiKey) throw new NotFoundError("API key");

  await app.prisma.apiKey.update({
    where: { id: apiKey.id },
    data: { revokedAt: new Date() },
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.API_KEY_REVOKED,
    resource: "api_key",
    resourceId: apiKey.id,
    actorUserId,
    organizationId,
    request: meta,
  });

  return { revoked: true };
}
