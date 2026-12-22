import { z } from "zod";
import { UuidSchema } from "@/ingestion/validation";

export const CreateGroupSchema = z.object({
  name: z.string().trim().min(1, "Group name is required").max(120),
  courseCode: z.string().trim().max(32).nullable().optional(),
  memberIds: z.array(UuidSchema).max(20).optional().default([]),
});

export type CreateGroupInput = z.infer<typeof CreateGroupSchema>;

export const AddGroupMemberSchema = z.object({
  userId: UuidSchema.optional(),
  handle: z.string().trim().min(3).max(30).optional(),
});

export type AddGroupMemberInput = z.infer<typeof AddGroupMemberSchema>;

export const CreateProposalSchema = z.object({
  durationMinutes: z.number().int().min(30).max(240).optional().default(90),
  lookaheadDays: z.number().int().min(1).max(14).optional().default(7),
  preferredStartHour: z.number().int().min(7).max(20).optional().default(9),
  preferredEndHour: z.number().int().min(10).max(23).optional().default(21),
});

export type CreateProposalInput = z.infer<typeof CreateProposalSchema>;

export const VoteProposalSchema = z.object({
  decision: z.enum(["approve", "veto"]),
  windowIndex: z.number().int().min(0).max(10).default(0),
});

export type VoteProposalInput = z.infer<typeof VoteProposalSchema>;

export const ConfirmProposalSchema = z.object({
  windowIndex: z.number().int().min(0).max(10).default(0),
});

export type ConfirmProposalInput = z.infer<typeof ConfirmProposalSchema>;
