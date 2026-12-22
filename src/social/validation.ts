import { z } from "zod";
import { UuidSchema } from "@/ingestion/validation";

export const PeerSearchQuerySchema = z.object({
  q: z.string().trim().min(1, "Search query is required").max(80),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
});

export const RequestConnectionSchema = z.object({
  addresseeId: UuidSchema,
  shareAvailability: z.boolean().optional().default(false),
});

export type RequestConnectionInput = z.infer<typeof RequestConnectionSchema>;

export const UpdateConnectionSchema = z.object({
  action: z.enum(["accept", "decline", "block", "toggle_availability"]),
  shareAvailability: z.boolean().optional(),
});

export type UpdateConnectionInput = z.infer<typeof UpdateConnectionSchema>;

export const SendMessageSchema = z
  .object({
    recipientId: UuidSchema.optional(),
    groupId: UuidSchema.optional(),
    body: z.string().trim().min(1, "Message cannot be empty").max(4000),
  })
  .refine((d) => Boolean(d.recipientId) !== Boolean(d.groupId), {
    message: "Specify exactly one of recipientId or groupId",
  });

export type SendMessageInput = z.infer<typeof SendMessageSchema>;

export const ListMessagesQuerySchema = z
  .object({
    peerId: UuidSchema.optional(),
    groupId: UuidSchema.optional(),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
  })
  .refine((d) => Boolean(d.peerId) !== Boolean(d.groupId), {
    message: "Specify exactly one of peerId or groupId",
  });

export type ListMessagesQuery = z.infer<typeof ListMessagesQuerySchema>;

const IsoDateSchema = z
  .string()
  .datetime({ offset: true })
  .transform((s) => new Date(s));

export const PeerAvailabilityQuerySchema = z.object({
  from: IsoDateSchema.optional(),
  to: IsoDateSchema.optional(),
});
