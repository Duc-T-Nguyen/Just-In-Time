import { z } from "zod";

const isValidTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

export const EmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ message: "Invalid email address" }));

export const PasswordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128, "Password must be at most 128 characters");

export const HandleSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_]{3,30}$/, "Handle must be 3–30 letters, numbers, or underscores");

export const TimezoneSchema = z.string().refine(isValidTimeZone, "Invalid IANA timezone");

export const SignupSchema = z.object({
  email: EmailSchema,
  password: PasswordSchema,
  displayName: z.string().trim().min(1).max(80),
  handle: HandleSchema,
  university: z.string().trim().max(120).optional(),
  timezone: TimezoneSchema.default("America/Chicago"),
});

export const LoginSchema = z.object({
  email: EmailSchema,
  password: z.string().min(1).max(128),
});

export const UpdateSettingsSchema = z
  .object({
    displayName: z.string().trim().min(1).max(80).optional(),
    university: z.string().trim().max(120).nullable().optional(),
    timezone: TimezoneSchema.optional(),
    privacySettings: z
      .object({
        shareAvailabilityByDefault: z.boolean().optional(),
        discoverable: z.boolean().optional(),
        shareActivity: z.boolean().optional(),
        bufferMinutes: z.number().int().min(0).max(120).optional(),
        notificationsEnabled: z.boolean().optional(),
      })
      .optional(),
  })
  .refine((d) => Object.keys(d).length > 0, {
    message: "At least one setting must be provided",
  });

export type SignupInput = z.infer<typeof SignupSchema>;
export type LoginInput = z.infer<typeof LoginSchema>;
export type UpdateSettingsInput = z.infer<typeof UpdateSettingsSchema>;
