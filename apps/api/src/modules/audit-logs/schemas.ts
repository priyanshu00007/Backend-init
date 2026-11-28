import { paginationQuerySchema } from "@backendos/shared";
import { z } from "zod";
import { uuidSchema } from "../../lib/validation";

export const listAuditLogsQuerySchema = paginationQuerySchema.extend({
  action: z.string().trim().max(120).optional(),
  resource: z.string().trim().max(80).optional(),
  actorUserId: uuidSchema.optional(),
  /** Cross-tenant inspection is restricted to super admins. */
  organizationId: uuidSchema.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export type ListAuditLogsQuery = z.infer<typeof listAuditLogsQuerySchema>;
