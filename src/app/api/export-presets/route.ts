import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiActor } from "@/lib/api/guard";
import type { Json } from "@/lib/supabase/types";
import {
  EXPORT_COLUMN_KEYS,
  ExportColumnSchema,
  ExportFiltersSchema,
} from "@/modules/export/schema";

const PresetSchema = z.object({
  clientId: z.string().uuid(),
  name: z.string().trim().min(1).max(200),
  format: z.enum(["csv", "xlsx"]),
  columns: z.array(ExportColumnSchema).max(EXPORT_COLUMN_KEYS.length).optional(),
  filters: ExportFiltersSchema.optional(),
}).strict().refine(
  (preset) => !preset.columns || new Set(preset.columns).size === preset.columns.length,
  { message: "Export columns must not contain duplicates", path: ["columns"] },
);

export async function GET() {
  const actor = await getApiActor();
  if (!actor) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  const { data, error } = await actor.supabase
    .from("export_preset")
    .select("*")
    .order("name");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ presets: data ?? [] });
}

export async function POST(request: Request) {
  const actor = await getApiActor();
  if (!actor) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  const parsed = PresetSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid preset", details: parsed.error.flatten() }, { status: 400 });
  }
  const body = parsed.data;
  if (body.filters?.searchId) {
    const { data: search, error: searchError } = await actor.supabase
      .from("search")
      .select("id")
      .eq("id", body.filters.searchId)
      .eq("client_id", body.clientId)
      .maybeSingle();
    if (searchError) return NextResponse.json({ error: searchError.message }, { status: 500 });
    if (!search) return NextResponse.json({ error: "Search filter is not part of this client" }, { status: 400 });
  }
  const { data, error } = await actor.supabase
    .from("export_preset")
    .insert({
      client_id: body.clientId,
      name: body.name,
      format: body.format,
      columns: body.columns ?? [],
      filters: (body.filters ?? {}) as unknown as Json,
      created_by: actor.userId,
    })
    .select("*")
    .single();
  if (error || !data) {
    return NextResponse.json({ error: error?.message ?? "Failed to create preset" }, { status: 500 });
  }
  return NextResponse.json({ preset: data }, { status: 201 });
}
