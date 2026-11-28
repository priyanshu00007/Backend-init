import { paginationQuerySchema } from "@backendos/shared";
import { z } from "zod";

export const listOrganizationsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(["ACTIVE", "SUSPENDED", "DELETED"]).optional(),
});

export type ListOrganizationsQuery = z.infer<typeof listOrganizationsQuerySchema>;
