import { z } from "zod";
import { emailSchema, roleSlugSchema } from "../../lib/validation";

export const createOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9-]+$/, "Slug may only contain lowercase letters, numbers and dashes")
    .optional(),
});

export const updateOrganizationSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    planTier: z.string().trim().min(1).max(40).optional(),
    metadata: z.record(z.unknown()).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "At least one field is required");

export const addMemberSchema = z.object({
  email: emailSchema,
  roleSlug: roleSlugSchema.default("user"),
});

export const updateMemberSchema = z.object({
  roleSlug: roleSlugSchema,
  status: z.enum(["ACTIVE", "INVITED", "SUSPENDED"]).optional(),
});

export const switchOrganizationSchema = z.object({
  organizationId: z.string().uuid(),
});
