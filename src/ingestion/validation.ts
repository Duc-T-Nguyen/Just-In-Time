import { z } from "zod";

const HttpUrlSchema = z
  .string()
  .trim()
  .url("Must be a valid URL")
  .refine((u) => /^https?:\/\//i.test(u), "URL must start with http:// or https://");

export const UuidSchema = z.string().uuid("Invalid ID format");

export const CreateSourceSchema = z.object({
  type: z.enum(["lms_ics", "ical"]).default("lms_ics"),
  name: z.string().trim().min(1).max(120).optional(),
  feedUrl: HttpUrlSchema,
  /** When true, immediately perform an initial sync after creating the source. */
  syncNow: z.boolean().optional().default(false),
});

export type CreateSourceInput = z.infer<typeof CreateSourceSchema>;

export const EventTypeSchema = z.enum(["exam", "assignment", "class", "study_session", "personal"]);

export const EventStatusSchema = z.enum(["scheduled", "completed", "cancelled"]);

const IsoDateSchema = z
  .string()
  .datetime({ offset: true, message: "Must be an ISO-8601 timestamp with timezone/offset" })
  .transform((s) => new Date(s));

const BaseEventFields = {
  title: z.string().trim().min(1, "Title is required").max(200),
  description: z.string().trim().max(4000).nullable().optional(),
  startAt: IsoDateSchema,
  endAt: IsoDateSchema,
  isAllDay: z.boolean().optional().default(false),
  sourceUrl: HttpUrlSchema.nullable().optional(),
  eventType: EventTypeSchema.optional().default("personal"),
  priorityScore: z.number().int().min(0).max(100).optional().default(0),
  priorityOverride: z.number().int().min(0).max(100).nullable().optional(),
  status: EventStatusSchema.optional().default("scheduled"),
};

export const CreateEventSchema = z.object(BaseEventFields).refine((d) => d.endAt >= d.startAt, {
  message: "endAt must be on or after startAt",
  path: ["endAt"],
});

export type CreateEventInput = z.infer<typeof CreateEventSchema>;

export const UpdateEventSchema = z
  .object({
    title: BaseEventFields.title.optional(),
    description: BaseEventFields.description,
    startAt: IsoDateSchema.optional(),
    endAt: IsoDateSchema.optional(),
    isAllDay: z.boolean().optional(),
    sourceUrl: HttpUrlSchema.nullable().optional(),
    eventType: EventTypeSchema.optional(),
    priorityScore: z.number().int().min(0).max(100).optional(),
    priorityOverride: z.number().int().min(0).max(100).nullable().optional(),
    status: EventStatusSchema.optional(),
  })
  .refine((d) => Object.keys(d).length > 0, {
    message: "At least one field must be provided",
  })
  .refine((d) => !(d.startAt && d.endAt) || d.endAt >= d.startAt, {
    message: "endAt must be on or after startAt",
    path: ["endAt"],
  });

export type UpdateEventInput = z.infer<typeof UpdateEventSchema>;

export const ListEventsQuerySchema = z.object({
  from: IsoDateSchema.optional(),
  to: IsoDateSchema.optional(),
  sourceId: UuidSchema.optional(),
  status: EventStatusSchema.optional(),
  eventType: EventTypeSchema.optional(),
  limit: z.coerce.number().int().min(1).max(500).optional().default(200),
});

export type ListEventsQuery = z.infer<typeof ListEventsQuerySchema>;
