import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { hammingDistanceHex } from "@/modules/dedup/url";

const execFileAsync = promisify(execFile);

/**
 * Computes a 64-bit difference hash (dHash) from a 9x8 grayscale pixel buffer
 * and returns a 16-character lowercase hexadecimal string.
 */
export function computeDHashFrom9x8Grayscale(pixels: Uint8Array): string {
  if (pixels.length < 72) {
    throw new Error(`Expected at least 72 grayscale bytes for 9x8 dHash, got ${pixels.length}.`);
  }

  let hash = 0n;
  for (let row = 0; row < 8; row += 1) {
    const rowOffset = row * 9;
    for (let col = 0; col < 8; col += 1) {
      const left = pixels[rowOffset + col]!;
      const right = pixels[rowOffset + col + 1]!;
      hash = (hash << 1n) | (left > right ? 1n : 0n);
    }
  }

  return hash.toString(16).padStart(16, "0");
}

export async function computeImagePerceptualHashWithFfmpeg(
  imagePath: string,
): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(
      "ffmpeg",
      [
        "-v",
        "error",
        "-i",
        imagePath,
        "-vf",
        "scale=9:8:flags=area,format=gray",
        "-frames:v",
        "1",
        "-f",
        "rawvideo",
        "pipe:1",
      ],
      {
        encoding: "buffer",
        maxBuffer: 1024 * 64,
        timeout: 10_000,
      },
    );

    if (!Buffer.isBuffer(stdout) || stdout.length < 72) {
      return null;
    }

    return computeDHashFrom9x8Grayscale(stdout);
  } catch {
    return null;
  }
}

export interface PerceptualDuplicateMatch {
  duplicateOfVideoId: string;
  matchedFrames: number;
  bestDistance: number;
}

export function matchPerceptualHashes(options: {
  candidateHashes: string[];
  existingFrameRows: Array<{ video_id: string; perceptual_hash: string | null }>;
  maxHammingDistance?: number;
}): PerceptualDuplicateMatch | null {
  const maxDist = options.maxHammingDistance ?? 6;
  const cleanCandidates = options.candidateHashes.filter(
    (h) => /^[0-9a-f]{16}$/i.test(h),
  );
  if (cleanCandidates.length === 0) {
    return null;
  }

  const hitsByVideo = new Map<string, { count: number; bestDistance: number }>();

  for (const row of options.existingFrameRows) {
    const existingHash = row.perceptual_hash;
    if (!existingHash || existingHash.length !== 16) continue;

    let rowMatched = false;
    let rowBestDist = Number.POSITIVE_INFINITY;

    for (const candidate of cleanCandidates) {
      const dist = hammingDistanceHex(candidate, existingHash);
      if (dist <= maxDist) {
        rowMatched = true;
        if (dist < rowBestDist) {
          rowBestDist = dist;
        }
      }
    }

    if (rowMatched) {
      const current = hitsByVideo.get(row.video_id) ?? {
        count: 0,
        bestDistance: Number.POSITIVE_INFINITY,
      };
      current.count += 1;
      current.bestDistance = Math.min(current.bestDistance, rowBestDist);
      hitsByVideo.set(row.video_id, current);
    }
  }

  const minFramesRequired = cleanCandidates.length >= 2 ? 2 : 1;
  let winner: PerceptualDuplicateMatch | null = null;

  for (const [duplicateOfVideoId, stats] of hitsByVideo.entries()) {
    if (stats.count < minFramesRequired) continue;
    if (cleanCandidates.length === 1 && stats.bestDistance > 4) continue;

    if (
      !winner ||
      stats.count > winner.matchedFrames ||
      (stats.count === winner.matchedFrames && stats.bestDistance < winner.bestDistance)
    ) {
      winner = {
        duplicateOfVideoId,
        matchedFrames: stats.count,
        bestDistance: stats.bestDistance,
      };
    }
  }

  return winner;
}

export async function findPerceptualDuplicateVideo(options: {
  videoId: string;
  targetId: string;
  candidateHashes: string[];
  maxHammingDistance?: number;
}): Promise<PerceptualDuplicateMatch | null> {
  if (options.candidateHashes.length === 0) {
    return null;
  }

  const admin = createAdminSupabaseClient();
  const { data: targetVideos } = await admin
    .from("discovered_videos")
    .select("id")
    .eq("target_id", options.targetId)
    .neq("id", options.videoId)
    .order("discovered_at", { ascending: false })
    .limit(500);

  const otherVideoIds = (targetVideos ?? []).map((v) => v.id);
  if (otherVideoIds.length === 0) {
    return null;
  }

  const existingFrameRows: Array<{ video_id: string; perceptual_hash: string | null }> =
    [];
  for (let i = 0; i < otherVideoIds.length; i += 200) {
    const chunk = otherVideoIds.slice(i, i + 200);
    const { data } = await admin
      .from("video_assets")
      .select("video_id, perceptual_hash")
      .in("video_id", chunk)
      .eq("asset_type", "frame")
      .not("perceptual_hash", "is", null);
    if (data) {
      existingFrameRows.push(...data);
    }
  }

  return matchPerceptualHashes({
    candidateHashes: options.candidateHashes,
    existingFrameRows,
    maxHammingDistance: options.maxHammingDistance,
  });
}

