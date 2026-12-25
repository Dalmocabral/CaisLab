import { normalizeScenario, type Scenario } from "@/lib/berth-model";

export interface SavedBerthPlan {
  id: string;
  plan_name: string;
  vessel_names: string[];
  vessel_count: number;
  created_by: string;
  planned_date: string;
  scenario: Scenario;
  created_at: string;
  storage_source?: "supabase" | "local";
}

export interface SaveBerthPlanInput {
  planName: string;
  createdBy: string;
  plannedDate: string;
  scenario: Scenario;
}

export interface SupabaseConfigStatus {
  url: string;
  anonKey: string;
  source: "env" | "local" | "default" | "none";
}

// Chave publishable pública do projeto Supabase (segura para frontend com RLS habilitado)
const DEFAULT_SUPABASE_URL = "https://ieygnnpzajmcpztawjmu.supabase.co";
const DEFAULT_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_T6dph-ksxfuEzJ9GMAUsWw_v-rg8cqa";

const SUPABASE_LOCAL_CONFIG_KEY = "caislab:supabase-config:v1";
const LOCAL_PLANS_FALLBACK_KEY = "caislab:local-saved-plans:v1";
const LAST_AUTHOR_STORAGE_KEY = "caislab:last-plan-author:v1";
export const PLAN_RETENTION_DAYS = 30;

function getRetentionCutoffIso(): string {
  return new Date(Date.now() - PLAN_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

function sanitizeUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

export function getSupabaseConfig(): SupabaseConfigStatus {
  const envUrl = sanitizeUrl(String(import.meta.env.VITE_SUPABASE_URL ?? ""));
  const envKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY ?? "").trim();

  if (envUrl && envKey) {
    return { url: envUrl, anonKey: envKey, source: "env" };
  }

  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(SUPABASE_LOCAL_CONFIG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { url?: string; anonKey?: string };
        const localUrl = sanitizeUrl(String(parsed?.url ?? ""));
        const localKey = String(parsed?.anonKey ?? "").trim();
        if (localUrl && localKey) {
          return { url: localUrl, anonKey: localKey, source: "local" };
        }
      }
    } catch {
      // Ignore malformed localStorage config
    }
  }

  if (DEFAULT_SUPABASE_URL && DEFAULT_SUPABASE_PUBLISHABLE_KEY) {
    return {
      url: DEFAULT_SUPABASE_URL,
      anonKey: DEFAULT_SUPABASE_PUBLISHABLE_KEY,
      source: "default",
    };
  }

  return { url: "", anonKey: "", source: "none" };
}

export function isSupabaseConfigured(): boolean {
  const config = getSupabaseConfig();
  return Boolean(config.url && config.anonKey);
}

export function saveLocalSupabaseConfig(url: string, anonKey: string): void {
  if (typeof window === "undefined") return;
  const cleanedUrl = sanitizeUrl(url);
  const cleanedKey = anonKey.trim();
  if (!cleanedUrl || !cleanedKey) {
    window.localStorage.removeItem(SUPABASE_LOCAL_CONFIG_KEY);
    return;
  }
  window.localStorage.setItem(
    SUPABASE_LOCAL_CONFIG_KEY,
    JSON.stringify({ url: cleanedUrl, anonKey: cleanedKey })
  );
}

export function clearLocalSupabaseConfig(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(SUPABASE_LOCAL_CONFIG_KEY);
}

export function getLastAuthorName(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(LAST_AUTHOR_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setLastAuthorName(name: string): void {
  if (typeof window === "undefined") return;
  try {
    const trimmed = name.trim();
    if (trimmed) {
      window.localStorage.setItem(LAST_AUTHOR_STORAGE_KEY, trimmed);
    }
  } catch {
    // Ignore storage failures
  }
}

function parseSupabaseRow(row: unknown, source: "supabase" | "local"): SavedBerthPlan | null {
  if (!row || typeof row !== "object") return null;
  const record = row as Record<string, unknown>;
  const normalizedScenario = normalizeScenario(record.scenario);
  if (!normalizedScenario) return null;

  const rawVessels = Array.isArray(record.vessel_names)
    ? record.vessel_names.map((item) => String(item).trim()).filter(Boolean)
    : normalizedScenario.vessels.map((v) => v.name.trim()).filter(Boolean);

  return {
    id: String(record.id ?? ""),
    plan_name: String(record.plan_name ?? "").trim(),
    vessel_names: rawVessels,
    vessel_count:
      typeof record.vessel_count === "number" && Number.isFinite(record.vessel_count)
        ? record.vessel_count
        : normalizedScenario.vessels.length,
    created_by: String(record.created_by ?? "").trim() || "Operador",
    planned_date: String(record.planned_date ?? record.created_at ?? new Date().toISOString()),
    scenario: normalizedScenario,
    created_at: String(record.created_at ?? record.planned_date ?? new Date().toISOString()),
    storage_source: source,
  };
}

function buildSupabaseHeaders(anonKey: string, extra?: Record<string, string>): HeadersInit {
  const headers: Record<string, string> = {
    apikey: anonKey,
    "Content-Type": "application/json",
    ...extra,
  };
  if (!anonKey.startsWith("sb_publishable_")) {
    headers.Authorization = `Bearer ${anonKey}`;
  }
  return headers;
}

async function parseErrorResponse(response: Response): Promise<string> {
  try {
    const payload = (await response.json()) as {
      message?: string;
      hint?: string;
      details?: string;
      code?: string;
    };
    if (payload?.code === "42P01" || response.status === 404) {
      return "A tabela 'berth_plans' ainda não existe no Supabase. Execute o script SQL em supabase/berth_plans.sql.";
    }
    if (response.status === 401 || response.status === 403) {
      return "Chave anon do Supabase inválida ou política RLS bloqueando acesso à tabela 'berth_plans'.";
    }
    const parts = [payload?.message, payload?.details, payload?.hint].filter(Boolean);
    if (parts.length > 0) return parts.join(" — ");
  } catch {
    // Ignore JSON parse errors
  }
  return `Erro HTTP ${response.status} ao comunicar com o Supabase.`;
}

function readLocalFallbackPlans(): SavedBerthPlan[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_PLANS_FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cutoffMs = Date.now() - PLAN_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    const valid = parsed
      .map((item) => parseSupabaseRow(item, "local"))
      .filter((item): item is SavedBerthPlan => {
        if (!item) return false;
        const createdMs = new Date(item.created_at).getTime();
        return Number.isNaN(createdMs) || createdMs >= cutoffMs;
      })
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    if (valid.length !== parsed.length) {
      writeLocalFallbackPlans(valid);
    }
    return valid;
  } catch {
    return [];
  }
}

function writeLocalFallbackPlans(plans: SavedBerthPlan[]): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(LOCAL_PLANS_FALLBACK_KEY, JSON.stringify(plans));
}

async function purgeExpiredSupabasePlans(url: string, anonKey: string, cutoffIso: string): Promise<void> {
  try {
    const endpoint = `${url}/rest/v1/berth_plans?created_at=lt.${encodeURIComponent(cutoffIso)}`;
    await fetch(endpoint, {
      method: "DELETE",
      headers: buildSupabaseHeaders(anonKey),
    });
  } catch {
    // Best-effort background cleanup
  }
}

export async function listBerthPlans(): Promise<{
  plans: SavedBerthPlan[];
  source: "supabase" | "local";
}> {
  const config = getSupabaseConfig();
  if (!config.url || !config.anonKey) {
    return { plans: readLocalFallbackPlans(), source: "local" };
  }

  const cutoffIso = getRetentionCutoffIso();
  void purgeExpiredSupabasePlans(config.url, config.anonKey, cutoffIso);

  const endpoint = `${config.url}/rest/v1/berth_plans?select=id,plan_name,vessel_names,vessel_count,created_by,planned_date,scenario,created_at&created_at=gte.${encodeURIComponent(cutoffIso)}&order=created_at.desc&limit=100`;
  const response = await fetch(endpoint, {
    method: "GET",
    headers: buildSupabaseHeaders(config.anonKey),
  });

  if (!response.ok) {
    throw new Error(await parseErrorResponse(response));
  }

  const rows = (await response.json()) as unknown[];
  const plans = Array.isArray(rows)
    ? rows
        .map((row) => parseSupabaseRow(row, "supabase"))
        .filter((item): item is SavedBerthPlan => item !== null)
    : [];

  return { plans, source: "supabase" };
}

export async function getBerthPlanById(id: string): Promise<SavedBerthPlan | null> {
  const trimmedId = id.trim();
  if (!trimmedId) return null;

  const config = getSupabaseConfig();
  if (!config.url || !config.anonKey) {
    return readLocalFallbackPlans().find((p) => p.id === trimmedId) ?? null;
  }

  const endpoint = `${config.url}/rest/v1/berth_plans?id=eq.${encodeURIComponent(trimmedId)}&select=id,plan_name,vessel_names,vessel_count,created_by,planned_date,scenario,created_at&limit=1`;
  const response = await fetch(endpoint, {
    method: "GET",
    headers: buildSupabaseHeaders(config.anonKey),
  });

  if (!response.ok) {
    throw new Error(await parseErrorResponse(response));
  }

  const rows = (await response.json()) as unknown[];
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return parseSupabaseRow(rows[0], "supabase");
}

export async function saveBerthPlan(input: SaveBerthPlanInput): Promise<SavedBerthPlan> {
  const vesselNames = input.scenario.vessels.map((v) => v.name.trim()).filter(Boolean);
  const nowIso = new Date().toISOString();
  const parsedDate = input.plannedDate ? new Date(input.plannedDate) : new Date();
  const plannedDateIso = Number.isNaN(parsedDate.getTime()) ? nowIso : parsedDate.toISOString();
  const trimmedAuthor = input.createdBy.trim();
  const fallbackName =
    vesselNames.length > 0 ? vesselNames.join(" + ") : "Planejamento sem navios";
  const planName = input.planName.trim() || fallbackName;

  setLastAuthorName(trimmedAuthor);

  const config = getSupabaseConfig();
  if (!config.url || !config.anonKey) {
    const localPlan: SavedBerthPlan = {
      id:
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      plan_name: planName,
      vessel_names: vesselNames,
      vessel_count: input.scenario.vessels.length,
      created_by: trimmedAuthor,
      planned_date: plannedDateIso,
      scenario: input.scenario,
      created_at: nowIso,
      storage_source: "local",
    };
    const current = readLocalFallbackPlans();
    writeLocalFallbackPlans([localPlan, ...current].slice(0, 50));
    return localPlan;
  }

  const endpoint = `${config.url}/rest/v1/berth_plans`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: buildSupabaseHeaders(config.anonKey, {
      Prefer: "return=representation",
    }),
    body: JSON.stringify({
      plan_name: planName,
      vessel_names: vesselNames,
      vessel_count: input.scenario.vessels.length,
      created_by: trimmedAuthor,
      planned_date: plannedDateIso,
      scenario: input.scenario,
    }),
  });

  if (!response.ok) {
    throw new Error(await parseErrorResponse(response));
  }

  const rows = (await response.json()) as unknown[];
  const created = Array.isArray(rows) ? parseSupabaseRow(rows[0], "supabase") : null;
  if (!created) {
    throw new Error("Planejamento salvo, mas a resposta do Supabase veio em formato inesperado.");
  }
  return created;
}

export async function deleteBerthPlan(id: string, source?: "supabase" | "local"): Promise<void> {
  const config = getSupabaseConfig();
  if (source === "local" || !config.url || !config.anonKey) {
    const filtered = readLocalFallbackPlans().filter((p) => p.id !== id);
    writeLocalFallbackPlans(filtered);
    return;
  }

  const endpoint = `${config.url}/rest/v1/berth_plans?id=eq.${encodeURIComponent(id)}`;
  const response = await fetch(endpoint, {
    method: "DELETE",
    headers: buildSupabaseHeaders(config.anonKey),
  });

  if (!response.ok) {
    throw new Error(await parseErrorResponse(response));
  }
}
