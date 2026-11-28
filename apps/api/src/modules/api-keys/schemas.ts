import { z } from "zod";
import { ALL_PERMISSIONS } from "@backendos/shared";

export const createApiKeySchema = z.object({
  name: z.string().trim().min(2).max(80),
  scopes: z.array(z.string()).max(100).optional(),
  expiresAt: z.coerce.date().optional(),
});

export const apiKeyIdSchema = z.object({ id: z.string().uuid() });

export const validScopeSchema = z.enum(ALL_PERMISSIONS as [string, ...string[]]);
