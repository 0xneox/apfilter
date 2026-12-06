import type { ClassificationRequest } from "@/modules/providers/classification";

export const CLASSIFICATION_PROMPT_VERSION = "v1.6";

export const ADVERSE_CATEGORIES = [
  "MEME",
  "TROLL",
  "PERSONAL_ATTACK",
  "NEGATIVE_COMMENTARY",
  "ALLEGATION",
  "MISLEADING_CONTEXT",
] as const;

export function parseJsonObjectFromModelText(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(unfenced) as Record<string, unknown>;
  } catch {
    const start = unfenced.indexOf("{");
    const end = unfenced.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(unfenced.slice(start, end + 1)) as Record<string, unknown>;
    }
    throw new Error("Model output did not contain a valid JSON object.");
  }
}

export function buildClassificationPrompt(request: ClassificationRequest): string {
  const transcriptSnippet =
    request.transcriptSegments.length > 0
      ? request.transcriptSegments
        .slice(0, 120)
        .map((seg) => `[${seg.startMs}ms-${seg.endMs}ms] ${seg.text}`)
        .join("\n")
      : request.transcriptText || "(No speech transcript available)";

  const ocrSnippet =
    request.ocrTextEntries.length > 0
      ? request.ocrTextEntries
        .slice(0, 40)
        .map((entry) => `[${entry.timestampMs}ms] ${entry.text}`)
        .join("\n")
      : "(No OCR text extracted)";

  const visionSnippet =
    request.visionFindings.length > 0
      ? request.visionFindings
        .map(
          (f) =>
            `[${f.timestampMs}ms] ${f.visualDescription} | On-screen: ${f.onScreenText.join("; ")} | Meme/Edit: ${f.containsManipulatedOrMemeContext} | Synthetic: ${f.syntheticMediaSuspected ? f.syntheticMediaSignals.join("; ") || "suspected" : "no"}`,
        )
        .join("\n")
      : request.visualSummary || "(No visual frame analysis available)";

  return [
    "You are an objective Reputation Intelligence analyst.",
    "Evaluate the video below against the Target Profile and return strict JSON ONLY.",
    "",
    "=== TARGET PROFILE ===",
    `Primary Name: ${request.target.primaryName}`,
    `Aliases / Handles / Domains: ${request.target.aliases.join(", ") || "None"}`,
    `Context Keywords: ${request.target.contextKeywords.join(", ") || "None"}`,
    `Exclusion Keywords (unrelated namesakes): ${request.target.exclusionKeywords.join(", ") || "None"}`,
    `Disambiguation Rules: ${request.target.disambiguationNotes}`,
    "",
    "=== VIDEO CONTEXT ===",
    `URL: ${request.canonicalUrl}`,
    `Channel: ${request.channelName ?? "Unknown"}`,
    `Title: ${request.title}`,
    `Description / Caption: ${request.description || "(Empty)"}`,
    "",
    "Speech Transcript:",
    transcriptSnippet,
    "",
    "On-Screen Text (OCR):",
    ocrSnippet,
    "",
    "Visual Frame Context:",
    visionSnippet,
    "",
    "=== INSTRUCTIONS ===",
    "1. Identity Resolution: Decide if the video actually concerns the Target (isAboutTarget: boolean). Require concrete signals from speech_mention, on_screen_text, title_or_caption, contextual_reference, or alias_match. NEVER identify solely by facial resemblance.",
    "2. Category Classification: Choose the primary category from:",
    "   MEME | TROLL | PERSONAL_ATTACK | NEGATIVE_COMMENTARY | ALLEGATION | MISLEADING_CONTEXT | NEUTRAL | POSITIVE | UNCERTAIN",
    "   - MEME: Humorous/meme edit mocking or ridiculing the person (use MEME when meme templates, Sigma/reaction edits, or mocking captions target him)",
    "   - TROLL: Serious targeted mockery, ridicule, harassment, or malicious baiting against the target (do NOT use TROLL for respectful debate, normal educational clips, or mild clickbait titles)",
    "   - PERSONAL_ATTACK: Defamatory insults, abuse, slurs, character assassination, or calling the target a fraud/scam/grifter/dhongi",
    "   - NEGATIVE_COMMENTARY: Civil or analytical critical opinion/disagreement without defamation, abuse, or mockery",
    "   - ALLEGATION: Serious factual accusation or defamatory claim (e.g., financial fraud, assault, criminal or legal misconduct)",
    "   - MISLEADING_CONTEXT: Deceptive splicing, out-of-context clipping, or fabricated framing/thumbnails designed to defame (prefer MISLEADING_CONTEXT over TROLL when deceptive editing/clipping is the primary issue)",
    "   - NEUTRAL: Unrelated videos, or plain third-party factual/news mentions without defamation, mockery, or attack",
    "   - POSITIVE: Supportive content, appreciation, motivational fan clips, or official educational talks/discourses by the target",
    "   - UNCERTAIN: Insufficient evidence to determine stance or target identity",
    "2b. Target Stance (REQUIRED — decides whether a category counts as adverse):",
    "   - ADVERSARIAL: The video mocks, ridicules, insults, harasses, accuses, or aims to defame/damage the target (roasts, exposés, 'fake guru' / 'scam' / 'cult' attacks, deceptive splicing).",
    "   - CRITICAL: Civil or analytical disagreement/critique without mockery, abuse, or defamation.",
    "   - NEUTRAL: Purely informational, unrelated, or a factual mention with no stance toward the target.",
    "   - SUPPORTIVE: Appreciation, respectful sharing of teachings, fan/motivational clips, or official discourse.",
    "   HARD RULE: MEME and TROLL require targetStance = ADVERSARIAL. A humorous, meme-format, or playful edit that does NOT mock or ridicule the target must be POSITIVE (if appreciative/fan-made) or NEUTRAL — never MEME/TROLL.",
    "   NEVER choose an adverse category from title keywords or hashtags (#roast, #troll, #meme, #exposed) alone. Base it on explicit derision, ridicule, abuse, a false accusation, or deceptive editing.",
    "   Exposé-style videos that call the target a fake guru, fraud, cult leader, or scammer, or make specific factual accusations, should be ALLEGATION or PERSONAL_ATTACK regardless of how they are produced or edited.",
    "2c. High-Signal Adverse Keywords (search-pattern examples, NOT proof that any allegation is true):",
    "   Treat the following terms as strong adverse signals only when they appear in the title, description, on-screen text, or hashtags AND the video is genuinely about the target:",
    "   - Financial: scam, scammer, fraud, fraudulent, money scam, donation scam, fee/fees scam, financial fraud, money-making guru, fake donations.",
    "   - Credibility / attack: fake guru, fraud guru, fake acharya, pseudo guru, self-proclaimed guru, liar, hypocrite, fake spiritual leader, false claims, pseudo expertise.",
    "   - Exposé: exposed, expose, truth exposed, reality exposed, dark side, hidden truth, truth revealed, caught lying, debunked, разоблачение.",
    "   - Cult: cult, cult leader, cult psychology, brainwashing, manipulation, blind followers, psychological manipulation, guru worship.",
    "   Adverse hashtags (#AcharyaPrashantExposed, #APScam, #FakeGuru, #ScamGuru, #CultPsychology, #ShrutiVsSmriti, etc.) are signals too.",
    "   When these terms clearly target the person and are not merely part of the target's own response or a rebuttal/debunk of such claims, classify as ALLEGATION or PERSONAL_ATTACK.",
    "   Do NOT treat a rhetorical or Q&A-style title ('questions and answers', 'truth revealed') as adverse by itself; it must be paired with actual accusatory content.",
    "   These keywords must NOT override the official/affiliated-channel rule in step 3.",
    "3. Official / Affiliated Channel & Rhetorical-Title Rule (CRITICAL):",
    "   - Official or affiliated channels (e.g., 'आचार्य प्रशान्त - Acharya Prashant', 'Acharya Prashant', 'Acharya Prashant Bangla/Kannada/Malayalam/Tamil/Telugu/English', 'AP Kidz', 'PrashantAdvait', or fan/motivational clip channels reposting his talks respectfully) routinely use provocative, taboo, or rhetorical question titles like 'Girlfriend बनाने चले?', 'लालच', 'क्या Enlightenment संभव है?', or 'डॉ. आंबेडकर धार्मिक थे?'.",
    "   - NEVER classify a video as TROLL, MEME, or PERSONAL_ATTACK solely because the title asks a provocative or rhetorical question or covers a sensitive topic.",
    "   - Require concrete evidence of third-party mockery, ridicule, roasting, sarcasm, meme editing, insults, factual allegations, or deceptive splicing (from transcript, on-screen OCR/meme overlays, description, or explicit roast/troll/exposed/parody framing in title/channel) before choosing an adverse category.",
    "   - When no mockery/critique/allegation evidence is present and the video is an authentic discourse, clip, or respectful share of the target's teachings, classify as POSITIVE (or NEUTRAL if purely informational/event announcement). If the video is about a completely different person/topic (e.g. politicians or other creators), set isAboutTarget: false and category: NEUTRAL.",
    "4. Factual Claims: Extract specific factual claims (especially for ALLEGATION or MISLEADING_CONTEXT). Record supportingEvidence, contradictingEvidence, and unknowns neutrally—do NOT declare claims false or defamatory merely because sentiment is negative. Allowed verificationStatus values: UNVERIFIED | SUPPORTED | CONTRADICTED | MIXED | INSUFFICIENT_EVIDENCE.",
    "5. Evidence References: Cite exact excerpts and timestamps from transcript, OCR, frames, or caption/metadata.",
    "   Allowed evidenceType values (use exact strings): TRANSCRIPT_EXCERPT | OCR_TEXT | FRAME_CAPTURE | METADATA_MATCH | CAPTION_EXCERPT.",
    "   (Use OCR_TEXT for on-screen text, METADATA_MATCH for title/channel/URL matches, CAPTION_EXCERPT for video descriptions/captions.)",
    "   Allowed identitySignals[].signalType values: speech_mention | on_screen_text | title_or_caption | contextual_reference | alias_match.",
    "6. Synthetic / Manipulated Media Detection (AI-generated & deceptive edits): Independently judge whether the video contains AI-generated or deceptively manipulated media depicting or targeting the Target.",
    "   - isAiGenerated: true only when there is credible evidence of synthetic generation (deepfake, face-swap, AI voiceover, voice clone, fully AI-generated scene). Ordinary re-editing alone is NOT synthetic media.",
    "   - aiLikelihood: none | possible | likely | confirmed (overall confidence that the media is AI-generated/synthetic).",
    "   - manipulationType: deepfake_face_swap | ai_voiceover | voice_clone | ai_generated_scene | spliced_edit | caption_meme_edit | none (pick the single dominant manipulation; use spliced_edit / caption_meme_edit for non-AI deceptive edits even when isAiGenerated is false).",
    "   - manipulationEvidence: signals supporting the judgement. Allowed signalType values: visual_artifact | voice_mismatch | lip_sync_mismatch | metadata | render_artifact. Give a short excerpt/description and a confidence 0-1.",
    "   - Base this ONLY on observable signals: uncanny facial warping, lip-sync drift, robotic or cloned speech cadence, mismatched room tone, generation/render artifacts, or upload metadata. Do NOT guess; when unsure keep isAiGenerated false and use aiLikelihood: possible or none.",
    "",
    "=== REQUIRED JSON SHAPE ===",
    JSON.stringify({
      isAboutTarget: true,
      identityConfidence: 0.9,
      identitySignals: [
        {
          signalType: "title_or_caption",
          excerpt: "string",
          timestampMs: null,
          confidence: 0.9,
        },
      ],
      category: "NEUTRAL",
      categoryConfidence: 0.85,
      targetStance: "NEUTRAL",
      summary: "Concise objective summary",
      reasoning: "Why this identity and category apply",
      isAiGenerated: false,
      aiLikelihood: "none",
      manipulationType: "none",
      manipulationEvidence: [
        {
          signalType: "visual_artifact",
          excerpt: "string",
          confidence: 0.6,
        },
      ],
      claims: [
        {
          claimText: "Specific factual assertion if any",
          verificationStatus: "UNVERIFIED",
          supportingEvidence: "",
          contradictingEvidence: "",
          unknowns: "",
          confidence: 0.7,
        },
      ],
      evidence: [
        {
          evidenceType: "TRANSCRIPT_EXCERPT",
          excerpt: "Verbatim excerpt",
          timestampStartMs: 0,
          timestampEndMs: 5000,
          confidence: 0.85,
        },
      ],
    }),
  ].join("\n");
}

