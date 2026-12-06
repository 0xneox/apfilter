import fs from "node:fs";
import path from "node:path";
import { getEnvironmentStatus } from "@/lib/env";
import { GeminiClassificationProvider } from "@/modules/classification/gemini-classifier";
import { OpenAIClassificationProvider } from "@/modules/classification/openai-classifier";
import { SarvamClassificationProvider } from "@/modules/classification/sarvam-classifier";
import {
  evaluateClassificationPredictions,
  type EvalPrediction,
  type LabelledEvalExample,
} from "@/modules/classification/eval";
import { INITIAL_TARGET_PROFILE_TEMPLATE } from "@/modules/targets/defaults";

function loadEnvFiles(): void {
  for (const filename of [".env.local", ".env"]) {
    const fullPath = path.resolve(process.cwd(), filename);
    if (!fs.existsSync(fullPath)) continue;
    if (typeof process.loadEnvFile === "function") {
      process.loadEnvFile(fullPath);
    }
  }
}

async function main(): Promise<void> {
  loadEnvFiles();
  const envStatus = getEnvironmentStatus();
  const classifier = envStatus.sarvamConfigured
    ? new SarvamClassificationProvider()
    : envStatus.openaiConfigured
      ? new OpenAIClassificationProvider()
      : envStatus.geminiConfigured
        ? new GeminiClassificationProvider()
        : null;

  if (!classifier) {
    console.error("Set SARVAM_API_KEY, OPENAI_API_KEY, or GEMINI_API_KEY to run the live evaluation.");
    process.exitCode = 1;
    return;
  }

  const datasetPath = path.resolve(
    process.cwd(),
    "tests/fixtures/labelled-eval-set.json",
  );
  const dataset = JSON.parse(
    fs.readFileSync(datasetPath, "utf8"),
  ) as LabelledEvalExample[];

  const predictions: EvalPrediction[] = [];
  for (const example of dataset) {
    const res = await classifier.classifyVideoContext({
      videoId: example.id,
      canonicalUrl: `https://www.youtube.com/watch?v=${example.id}`,
      title: example.title,
      description: example.description,
      channelName: example.channelName,
      transcriptText: example.transcriptText,
      transcriptSegments: example.transcriptText
        ? [
            {
              startMs: 0,
              endMs: 5000,
              text: example.transcriptText,
              confidence: 0.9,
            },
          ]
        : [],
      ocrTextEntries: example.ocrText.map((text, idx) => ({
        timestampMs: idx * 1000,
        text,
      })),
      visualSummary: "",
      visionFindings: [],
      target: {
        id: "eval-target",
        slug: INITIAL_TARGET_PROFILE_TEMPLATE.slug,
        primaryName: INITIAL_TARGET_PROFILE_TEMPLATE.primaryName,
        aliases: INITIAL_TARGET_PROFILE_TEMPLATE.aliases,
        contextKeywords: INITIAL_TARGET_PROFILE_TEMPLATE.contextKeywords,
        exclusionKeywords: INITIAL_TARGET_PROFILE_TEMPLATE.exclusionKeywords,
        disambiguationNotes: INITIAL_TARGET_PROFILE_TEMPLATE.disambiguationNotes,
      },
    });

    predictions.push({
      id: example.id,
      predictedIsAboutTarget: res.output.isAboutTarget,
      predictedCategory: res.output.category,
      predictedIsAiGenerated: res.output.isAiGenerated,
      predictedManipulationType: res.output.manipulationType,
    });
  }

  const metrics = evaluateClassificationPredictions(dataset, predictions);
  console.log(JSON.stringify({ provider: classifier.name, metrics }, null, 2));
}

void main();

