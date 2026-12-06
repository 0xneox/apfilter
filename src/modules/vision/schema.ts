import { z } from "zod";
import type { VisionAnalysisRequest } from "@/modules/providers/vision";

export const VisionResponseSchema = z.object({
  overallVisualSummary: z.string().min(1),
  frameFindings: z.array(
    z.object({
      timestampMs: z.number().int().nonnegative(),
      visualDescription: z.string().min(1),
      onScreenText: z.array(z.string()).default([]),
      containsManipulatedOrMemeContext: z.boolean().default(false),
      syntheticMediaSuspected: z.boolean().default(false),
      syntheticMediaSignals: z.array(z.string()).default([]),
    }),
  ),
});

export function buildVisionPrompt(request: VisionAnalysisRequest): string {
  return [
    "Analyze these video frames or thumbnails sequentially.",
    `Video title: ${request.title}`,
    request.promptContext ?? "",
    "Transcribe any visible on-screen text (English, Hindi/Devanagari, or regional Indian scripts), meme captions, edits, roast overlays, or clickbait labels verbatim.",
    "Also assess each frame for signs of synthetic / manipulated media: facial warping or face-swap seams, unnatural skin/eye rendering, mismatched lighting or hair edges, cloned-likeness repetition, and AI-render artifacts. Describe the specific tell you observed in syntheticMediaSignals (empty array when none).",
    "Return strict JSON matching:",
    "{ overallVisualSummary: string, frameFindings: [{ timestampMs: number, visualDescription: string, onScreenText: string[], containsManipulatedOrMemeContext: boolean, syntheticMediaSuspected: boolean, syntheticMediaSignals: string[] }] }",
  ]
    .filter(Boolean)
    .join("\n");
}
