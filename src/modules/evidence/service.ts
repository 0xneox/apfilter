/**
 * Sprint 6 — Evidence service (reads + downloads).
 *
 * Exposes the read-side of the evidence pack: listing packs for a match,
 * fetching one pack with its files, and streaming the ZIP for download.
 * Captures are triggered through the queue (see capture.ts) — this module only
 * reads.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";

type PackRow = Database["public"]["Tables"]["evidence_pack"]["Row"];
type FileRow = Database["public"]["Tables"]["evidence_file"]["Row"];

export interface EvidencePackWithFiles extends PackRow {
  files: FileRow[];
}

/** List all evidence packs for a match, newest version first. */
export async function listEvidencePacks(
  supabase: SupabaseClient<Database>,
  matchId: string,
): Promise<{ packs: PackRow[]; error?: string }> {
  const { data, error } = await supabase
    .from("evidence_pack")
    .select("*")
    .eq("match_id", matchId)
    .order("version", { ascending: false });

  if (error) return { packs: [], error: error.message };
  return { packs: data ?? [] };
}

/** Fetch one pack with all its files. */
export async function getEvidencePack(
  supabase: SupabaseClient<Database>,
  packId: string,
): Promise<EvidencePackWithFiles | null> {
  const [{ data: pack }, { data: files }] = await Promise.all([
    supabase.from("evidence_pack").select("*").eq("id", packId).maybeSingle(),
    supabase.from("evidence_file").select("*").eq("pack_id", packId).order("created_at", { ascending: true }),
  ]);

  if (!pack) return null;
  return { ...pack, files: files ?? [] };
}

/** Get the latest pack for a match (highest version), or null. */
export async function getLatestEvidencePack(
  supabase: SupabaseClient<Database>,
  matchId: string,
): Promise<EvidencePackWithFiles | null> {
  const { data } = await supabase
    .from("evidence_pack")
    .select("id")
    .eq("match_id", matchId)
    .order("version", { ascending: false })
    .limit(1);

  const latestId = data?.[0]?.id;
  if (!latestId) return null;
  return getEvidencePack(supabase, latestId);
}

/** Download the packed ZIP for a pack; returns null if no pack file exists. */
export async function downloadEvidencePack(
  supabase: SupabaseClient<Database>,
  pack: EvidencePackWithFiles,
): Promise<{ buffer: Buffer; fileName: string } | null> {
  if (!pack.storage_bucket || !pack.storage_path) return null;

  const { data: blob, error } = await supabase.storage
    .from(pack.storage_bucket)
    .download(pack.storage_path);

  if (error || !blob) return null;
  const buffer = Buffer.from(await blob.arrayBuffer());
  const fileName = `evidence-${pack.match_id}-v${pack.version}.zip`;
  return { buffer, fileName };
}
