import { z } from "zod";

export const uuidSchema = z.string().uuid("Must be a valid identifier");

export const idParamSchema = z.object({ id: uuidSchema });

export const emailSchema = z.string().trim().toLowerCase().email().max(254);

export const roleSlugSchema = z
  .string()
  .trim()
  .min(2)
  .max(48)
  .regex(/^[a-z][a-z0-9_:-]*$/, "Role slug must be lowercase with underscores or dashes");

export const dateRangeSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
