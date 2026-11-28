import { z } from "zod";
import { paginationQuerySchema } from "@backendos/shared";
import { emailSchema, roleSlugSchema } from "../../lib/validation";

export const listUsersQuerySchema = paginationQuerySchema.extend({
  role: z.string().trim().max(48).optional(),
  status: z.enum(["ACTIVE", "INACTIVE", "SUSPENDED", "PENDING_VERIFICATION"]).optional(),
});

export const createUserSchema = z.object({
  email: emailSchema,
  firstName: z.string().trim().max(80).optional(),
  lastName: z.string().trim().max(80).optional(),
  password: z.string().min(10).max(128).optional(),
  roleSlug: roleSlugSchema.default("user"),
});

export const updateUserSchema = z
  .object({
    firstName: z.string().trim().max(80).nullable().optional(),
    lastName: z.string().trim().max(80).nullable().optional(),
    displayName: z.string().trim().max(120).nullable().optional(),
    avatarUrl: z.string().url().max(2048).nullable().optional(),
    status: z.enum(["ACTIVE", "INACTIVE", "SUSPENDED", "PENDING_VERIFICATION"]).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "At least one field is required");

export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
