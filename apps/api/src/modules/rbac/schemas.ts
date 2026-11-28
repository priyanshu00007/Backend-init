import { z } from "zod";
import { ALL_PERMISSIONS } from "@backendos/shared";

export const createRoleSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).optional(),
  permissions: z.array(z.string().trim().min(3).max(80)).default([]),
});

export const updateRoleSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    description: z.string().trim().max(300).nullable().optional(),
    permissions: z.array(z.string().trim().min(3).max(80)).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "At least one field is required");

export const assignRoleSchema = z.object({
  roleId: z.string().uuid(),
});

export const permissionKeySchema = z.enum(ALL_PERMISSIONS as [string, ...string[]]);
