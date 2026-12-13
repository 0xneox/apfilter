import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/supabase/types";
import type {
  AssignAnalystInput,
  CreateClientInput,
  CreateProtectedEntityInput,
  UpdateClientInput,
  UpdateProtectedEntityInput,
} from "@/modules/clients/schema";

type ClientRow = Database["public"]["Tables"]["clients"]["Row"];
type ClientInsert = Database["public"]["Tables"]["clients"]["Insert"];
type ClientUpdate = Database["public"]["Tables"]["clients"]["Update"];

type AssignmentRow = Database["public"]["Tables"]["user_client_assignments"]["Row"];

type ProtectedEntityRow = Database["public"]["Tables"]["protected_entity"]["Row"];
type ProtectedEntityInsert = Database["public"]["Tables"]["protected_entity"]["Insert"];
type ProtectedEntityUpdate = Database["public"]["Tables"]["protected_entity"]["Update"];

/** Derive a URL-safe slug from a client name (CS-1). Pure for testing. */
export function slugify(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Build the insert row for a new client. Pure for testing. */
export function buildClientRow(input: CreateClientInput): ClientInsert {
  return {
    slug: input.slug ?? slugify(input.name),
    name: input.name,
    status: "active",
    categories: input.categories,
    platforms: input.platforms,
    languages: input.languages,
    retention_days: input.retentionDays,
    max_searches: input.maxSearches,
    max_scans_per_day: input.maxScansPerDay,
    monthly_spend_cap_cents: input.monthlySpendCapCents,
  };
}

/** Build a partial client update. Only provided keys are included. Pure. */
export function buildClientPatch(input: UpdateClientInput): ClientUpdate {
  const patch: ClientUpdate = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.slug !== undefined) patch.slug = input.slug;
  if (input.status !== undefined) patch.status = input.status;
  if (input.categories !== undefined) patch.categories = input.categories;
  if (input.platforms !== undefined) patch.platforms = input.platforms;
  if (input.languages !== undefined) patch.languages = input.languages;
  if (input.retentionDays !== undefined) patch.retention_days = input.retentionDays;
  if (input.maxSearches !== undefined) patch.max_searches = input.maxSearches;
  if (input.maxScansPerDay !== undefined) patch.max_scans_per_day = input.maxScansPerDay;
  if (input.monthlySpendCapCents !== undefined) {
    patch.monthly_spend_cap_cents = input.monthlySpendCapCents;
  }
  return patch;
}

/** Build the insert row for a protected entity (CS-4). Pure for testing. */
export function buildProtectedEntityRow(input: CreateProtectedEntityInput): ProtectedEntityInsert {
  const metadata: Record<string, Json> = {};
  if (input.logoUrl) metadata.logoUrl = input.logoUrl;
  if (input.avatarUrl) metadata.avatarUrl = input.avatarUrl;

  return {
    client_id: input.clientId,
    name: input.name,
    entity_type: input.entityType,
    aliases: input.aliases,
    handles: input.handles as Json,
    official_accounts: input.officialAccounts as Json,
    is_primary: input.isPrimary,
    metadata: metadata as Json,
  };
}

/** Build a partial protected-entity update. Only provided keys are included. */
export function buildProtectedEntityPatch(
  input: UpdateProtectedEntityInput,
  existingMetadata: Json = {},
): ProtectedEntityUpdate {
  const patch: ProtectedEntityUpdate = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.entityType !== undefined) patch.entity_type = input.entityType;
  if (input.aliases !== undefined) patch.aliases = input.aliases;
  if (input.handles !== undefined) patch.handles = input.handles as Json;
  if (input.officialAccounts !== undefined) patch.official_accounts = input.officialAccounts as Json;
  if (input.isPrimary !== undefined) patch.is_primary = input.isPrimary;

  if (input.logoUrl !== undefined || input.avatarUrl !== undefined) {
    const base =
      existingMetadata && typeof existingMetadata === "object" && !Array.isArray(existingMetadata)
        ? { ...(existingMetadata as Record<string, Json>) }
        : {};
    if (input.logoUrl !== undefined) {
      if (input.logoUrl) base.logoUrl = input.logoUrl;
      else delete base.logoUrl;
    }
    if (input.avatarUrl !== undefined) {
      if (input.avatarUrl) base.avatarUrl = input.avatarUrl;
      else delete base.avatarUrl;
    }
    patch.metadata = base as Json;
  }
  return patch;
}

/** Collect every string value out of a platform -> string[] JSON map. */
function collectMapValues(target: Set<string>, map: Json): void {
  if (!map || typeof map !== "object" || Array.isArray(map)) return;
  for (const value of Object.values(map)) {
    if (Array.isArray(value)) {
      for (const entry of value) {
        if (typeof entry === "string" && entry.trim()) target.add(entry.trim());
      }
    } else if (typeof value === "string" && value.trim()) {
      target.add(value.trim());
    }
  }
}

/**
 * CS-4: the client's own official handles and accounts across its protected
 * entities. Used to seed a search's exclusion_accounts so official accounts are
 * excluded from matches by default.
 */
export function collectOfficialExclusions(
  entities: Array<Pick<ProtectedEntityRow, "handles" | "official_accounts">>,
): string[] {
  const accounts = new Set<string>();
  for (const entity of entities) {
    collectMapValues(accounts, entity.handles);
    collectMapValues(accounts, entity.official_accounts);
  }
  return [...accounts];
}

// ---------------------------------------------------------------------------
// Async database access
// ---------------------------------------------------------------------------

export async function createClient(
  supabase: SupabaseClient<Database>,
  input: CreateClientInput,
): Promise<ClientRow> {
  const { data, error } = await supabase
    .from("clients")
    .insert(buildClientRow(input))
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to create client");
  return data;
}

export async function listClients(supabase: SupabaseClient<Database>): Promise<ClientRow[]> {
  const { data, error } = await supabase
    .from("clients")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function getClient(
  supabase: SupabaseClient<Database>,
  id: string,
): Promise<ClientRow | null> {
  const { data, error } = await supabase.from("clients").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

export async function updateClient(
  supabase: SupabaseClient<Database>,
  id: string,
  input: UpdateClientInput,
): Promise<ClientRow> {
  const { data, error } = await supabase
    .from("clients")
    .update(buildClientPatch(input))
    .eq("id", id)
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to update client");
  return data;
}

export async function assignAnalyst(
  supabase: SupabaseClient<Database>,
  input: AssignAnalystInput,
): Promise<AssignmentRow> {
  const { data, error } = await supabase
    .from("user_client_assignments")
    .insert({ user_id: input.userId, client_id: input.clientId })
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to assign analyst");
  return data;
}

export async function unassignAnalyst(
  supabase: SupabaseClient<Database>,
  input: AssignAnalystInput,
): Promise<void> {
  const { error } = await supabase
    .from("user_client_assignments")
    .delete()
    .eq("user_id", input.userId)
    .eq("client_id", input.clientId);
  if (error) throw new Error(error.message);
}

export async function listAssignments(
  supabase: SupabaseClient<Database>,
  clientId: string,
): Promise<AssignmentRow[]> {
  const { data, error } = await supabase
    .from("user_client_assignments")
    .select("*")
    .eq("client_id", clientId);
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function listProtectedEntities(
  supabase: SupabaseClient<Database>,
  clientId: string,
): Promise<ProtectedEntityRow[]> {
  const { data, error } = await supabase
    .from("protected_entity")
    .select("*")
    .eq("client_id", clientId)
    .order("is_primary", { ascending: false });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function createProtectedEntity(
  supabase: SupabaseClient<Database>,
  input: CreateProtectedEntityInput,
): Promise<ProtectedEntityRow> {
  const { data, error } = await supabase
    .from("protected_entity")
    .insert(buildProtectedEntityRow(input))
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to create protected entity");
  return data;
}

export async function updateProtectedEntity(
  supabase: SupabaseClient<Database>,
  id: string,
  input: UpdateProtectedEntityInput,
): Promise<ProtectedEntityRow> {
  const { data: existing, error: readError } = await supabase
    .from("protected_entity")
    .select("metadata")
    .eq("id", id)
    .maybeSingle();
  if (readError) throw new Error(readError.message);

  const { data, error } = await supabase
    .from("protected_entity")
    .update(buildProtectedEntityPatch(input, existing?.metadata ?? {}))
    .eq("id", id)
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to update protected entity");
  return data;
}

export async function deleteProtectedEntity(
  supabase: SupabaseClient<Database>,
  id: string,
): Promise<void> {
  const { error } = await supabase.from("protected_entity").delete().eq("id", id);
  if (error) throw new Error(error.message);
}
