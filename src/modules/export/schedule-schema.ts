import { z } from "zod";

export const SchedulePatchSchema = z.object({
  presetId: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(200).optional(),
  cadence: z.enum(["daily", "weekly"]).optional(),
  weekday: z.number().int().min(0).max(6).nullable().optional(),
  hourUtc: z.number().int().min(0).max(23).optional(),
  enabled: z.boolean().optional(),
}).strict().refine((patch) => Object.keys(patch).length > 0, {
  message: "At least one schedule field is required",
});

export type SchedulePatch = z.infer<typeof SchedulePatchSchema>;
