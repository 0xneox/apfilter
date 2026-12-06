"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Upload } from "lucide-react";

interface MediaUploadFormProps {
  videoId: string;
}

export function MediaUploadForm({ videoId }: MediaUploadFormProps) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleUpload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) return;

    setBusy(true);
    setFeedback(null);
    setError(null);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch(`/api/videos/${videoId}/media`, {
        method: "POST",
        body: formData,
      });

      const payload = (await res.json()) as {
        storagePath?: string;
        error?: string;
      };

      if (!res.ok) {
        setError(payload.error ?? "Upload failed.");
      } else {
        setFeedback(
          `Uploaded permitted clip (${payload.storagePath}). Click "Run / Re-run AI Analysis" above (or let the worker run) to extract frames, Whisper audio transcript, OCR, and classification.`,
        );
        setFile(null);
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={handleUpload}
      className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-6"
    >
      <div className="flex items-center gap-2 text-sm font-semibold text-white">
        <Upload className="h-4 w-4 text-sky-400" />
        Upload Permitted Video / Audio Clip (Worker FFmpeg + Whisper + Vision)
      </div>
      <p className="text-xs text-slate-400">
        Supply a permitted video or audio file (max 50 MB) for deep FFmpeg frame/scene extraction, OpenAI Whisper transcription, Gemini Vision OCR, and perceptual duplicate hashing.
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <input
          type="file"
          accept="video/*,audio/*"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="text-xs text-slate-300 file:mr-3 file:rounded-lg file:border file:border-slate-700 file:bg-slate-950 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-200 hover:file:bg-slate-800"
        />
        <button
          type="submit"
          disabled={!file || busy}
          className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3.5 py-2 text-xs font-medium text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-50"
        >
          <Upload className="h-3.5 w-3.5" />
          {busy ? "Uploading..." : "Upload Permitted Clip"}
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
          {error}
        </div>
      )}
      {feedback && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
          {feedback}
        </div>
      )}
    </form>
  );
}

