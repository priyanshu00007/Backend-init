import { paginationQuerySchema } from "@backendos/shared";
import { z } from "zod";

export const listFilesQuerySchema = paginationQuerySchema.extend({
  visibility: z.enum(["PUBLIC", "PRIVATE"]).optional(),
  mimeType: z.string().trim().min(1).max(127).optional(),
});

export const presignUploadSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(1).max(127),
  size: z.number().int().min(1).max(1024 * 1024 * 1024),
  visibility: z.enum(["PUBLIC", "PRIVATE"]).default("PRIVATE"),
});

export const uploadQuerySchema = z.object({
  visibility: z.enum(["PUBLIC", "PRIVATE"]).default("PRIVATE"),
});

export type ListFilesQuery = z.infer<typeof listFilesQuerySchema>;
export type PresignUploadInput = z.infer<typeof presignUploadSchema>;
export type UploadQuery = z.infer<typeof uploadQuerySchema>;
