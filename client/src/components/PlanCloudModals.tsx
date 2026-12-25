import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Calendar,
  Check,
  Cloud,
  Copy,
  FolderOpen,
  HardDrive,
  Loader2,
  RefreshCw,
  Save,
  Search,
  Settings2,
  Ship,
  Trash2,
  User,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Scenario } from "@/lib/berth-model";
import {
  clearLocalSupabaseConfig,
  deleteBerthPlan,
  getLastAuthorName,
  getSupabaseConfig,
  listBerthPlans,
  saveBerthPlan,
  saveLocalSupabaseConfig,
  type SavedBerthPlan,
} from "@/lib/supabase-plans";

const VESSEL_COLOR_HEX: Record<string, string> = {
  blue: "#0284c7",
  teal: "#0d9488",
  orange: "#ea580c",
  violet: "#7c3aed",
};

function toLocalDateTimeInputValue(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function formatPlanDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function buildShareUrl(planId: string): string {
  const url = new URL(window.location.href);
  url.searchParams.set("plan", planId);
  return url.toString();
}

interface SupabaseQuickConfigProps {
  onConfigSaved: () => void;
}

function SupabaseQuickConfig({ onConfigSaved }: SupabaseQuickConfigProps) {
  const current = getSupabaseConfig();
  const [expanded, setExpanded] = useState(false);
  const [urlInput, setUrlInput] = useState(current.url);
  const [keyInput, setKeyInput] = useState(current.anonKey);

  if (current.source === "env" || current.source === "default") {
    return null;
  }

  const handleSaveConfig = () => {
    saveLocalSupabaseConfig(urlInput, keyInput);
    setExpanded(false);
    onConfigSaved();
  };

  const handleClearConfig = () => {
    clearLocalSupabaseConfig();
    setUrlInput("");
    setKeyInput("");
    setExpanded(false);
    onConfigSaved();
  };

  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-900">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-start gap-2">
          <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <div>
            {current.source === "local" ? (
              <p className="font-semibold text-emerald-800">
                Supabase conectado via configuração deste navegador.
              </p>
            ) : (
              <>
                <p className="font-semibold">
                  Supabase ainda não configurado neste ambiente (salvando apenas localmente).
                </p>
                <p className="mt-0.5 text-amber-800/90">
                  Para compartilhar entre computadores, configure{" "}
                  <code className="rounded bg-amber-100 px-1">VITE_SUPABASE_URL</code> e{" "}
                  <code className="rounded bg-amber-100 px-1">VITE_SUPABASE_ANON_KEY</code> ou conecte
                  abaixo.
                </p>
              </>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1 font-medium text-amber-900 hover:bg-amber-100/60"
        >
          <Settings2 className="h-3.5 w-3.5" />
          {expanded ? "Fechar" : "Configurar Supabase"}
        </button>
      </div>

      {expanded && (
        <div className="mt-3 space-y-2 border-t border-amber-200 pt-3">
          <div>
            <label className="mb-1 block font-medium text-slate-700">Project URL (Supabase)</label>
            <input
              type="url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://seu-projeto.supabase.co"
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-sky-500"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-700">Anon / Public Key</label>
            <input
              type="password"
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              placeholder="eyJhbGciOi..."
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-sky-500"
            />
          </div>
          <div className="flex items-center justify-end gap-2 pt-1">
            {current.source === "local" && (
              <button
                type="button"
                onClick={handleClearConfig}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
              >
                Remover configuração
              </button>
            )}
            <button
              type="button"
              onClick={handleSaveConfig}
              disabled={!urlInput.trim() || !keyInput.trim()}
              className="rounded-md bg-sky-600 px-3 py-1 font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
            >
              Salvar conexão
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

interface SavePlanModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  scenario: Scenario;
  onSaved?: (plan: SavedBerthPlan) => void;
}

export function SavePlanModal({ open, onOpenChange, scenario, onSaved }: SavePlanModalProps) {
  const [createdBy, setCreatedBy] = useState("");
  const [planName, setPlanName] = useState("");
  const [plannedDate, setPlannedDate] = useState(() => toLocalDateTimeInputValue(new Date()));
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedPlan, setSavedPlan] = useState<SavedBerthPlan | null>(null);
  const [, setConfigVersion] = useState(0);

  const vesselNames = useMemo(
    () => scenario.vessels.map((v) => v.name.trim()).filter(Boolean),
    [scenario.vessels]
  );

  const defaultPlanName = useMemo(
    () => (vesselNames.length > 0 ? vesselNames.join(" + ") : "Planejamento sem navios"),
    [vesselNames]
  );

  useEffect(() => {
    if (open) {
      setCreatedBy(getLastAuthorName());
      setPlanName("");
      setPlannedDate(toLocalDateTimeInputValue(new Date()));
      setErrorMsg(null);
      setSavedPlan(null);
    }
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createdBy.trim()) {
      setErrorMsg("Informe o nome de quem criou o planejamento.");
      return;
    }

    setIsSaving(true);
    setErrorMsg(null);
    try {
      const created = await saveBerthPlan({
        planName: planName.trim() || defaultPlanName,
        createdBy: createdBy.trim(),
        plannedDate,
        scenario,
      });
      setSavedPlan(created);
      onSaved?.(created);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Não foi possível salvar o planejamento.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg bg-white text-slate-900">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <Save className="h-5 w-5 text-sky-600" />
            Salvar Planejamento
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-600">
            Grave o layout atual do cais (navios e anotações) para abrir e apresentar em qualquer outro computador.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <SupabaseQuickConfig onConfigSaved={() => setConfigVersion((v) => v + 1)} />

          {savedPlan ? (
            <div className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
              <div className="flex items-start gap-2.5">
                <Check className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                <div>
                  <p className="font-bold">Planejamento salvo com sucesso!</p>
                  <p className="mt-0.5 text-xs text-emerald-800">
                    <strong>{savedPlan.plan_name}</strong> — por {savedPlan.created_by} em{" "}
                    {formatPlanDate(savedPlan.planned_date)}.
                  </p>
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  className="rounded-md bg-emerald-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                >
                  Concluir
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                    <Ship className="h-3.5 w-3.5 text-sky-600" />
                    Navios planejados neste cenário
                  </label>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                    {scenario.vessels.length} {scenario.vessels.length === 1 ? "navio" : "navios"}
                  </span>
                </div>
                {scenario.vessels.length === 0 ? (
                  <p className="rounded-md border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-500">
                    Nenhum navio posicionado no cais no momento (o cenário vazio será salvo).
                  </p>
                ) : (
                  <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto rounded-md border border-slate-200 bg-slate-50 p-2">
                    {scenario.vessels.map((vessel) => (
                      <span
                        key={vessel.id}
                        className="inline-flex items-center gap-1.5 rounded-md border border-sky-200 bg-white px-2 py-1 text-xs font-semibold text-slate-800 shadow-2xs"
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: VESSEL_COLOR_HEX[vessel.color] || "#0284c7" }}
                        />
                        {vessel.name}
                        <span className="font-normal text-slate-500">
                          ({Math.round(vessel.position)}–{Math.round(vessel.position + vessel.loa)}m)
                        </span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="plan-author-input"
                    className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-slate-700"
                  >
                    <User className="h-3.5 w-3.5 text-sky-600" />
                    Nome de quem criou *
                  </label>
                  <input
                    id="plan-author-input"
                    type="text"
                    required
                    value={createdBy}
                    onChange={(e) => setCreatedBy(e.target.value)}
                    placeholder="Ex: Dalmo"
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="plan-date-input"
                    className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-slate-700"
                  >
                    <Calendar className="h-3.5 w-3.5 text-sky-600" />
                    Data e hora *
                  </label>
                  <input
                    id="plan-date-input"
                    type="datetime-local"
                    required
                    value={plannedDate}
                    onChange={(e) => setPlannedDate(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="plan-name-input"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  Título do planejamento (opcional)
                </label>
                <input
                  id="plan-name-input"
                  type="text"
                  value={planName}
                  onChange={(e) => setPlanName(e.target.value)}
                  placeholder={defaultPlanName}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
                />
              </div>

              {errorMsg && (
                <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-sky-700 disabled:opacity-60"
                >
                  {isSaving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  {isSaving ? "Salvando..." : "Salvar planejamento"}
                </button>
              </div>
            </form>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface LoadPlanModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLoadPlan: (plan: SavedBerthPlan) => void;
}

export function LoadPlanModal({
  open,
  onOpenChange,
  onLoadPlan,
}: LoadPlanModalProps) {
  const [plans, setPlans] = useState<SavedBerthPlan[]>([]);
  const [storageSource, setStorageSource] = useState<"supabase" | "local">("supabase");
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [configVersion, setConfigVersion] = useState(0);

  const fetchPlans = async () => {
    setIsLoading(true);
    setErrorMsg(null);
    setConfirmDeleteId(null);
    try {
      const result = await listBerthPlans();
      setPlans(result.plans);
      setStorageSource(result.source);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Erro ao carregar a lista de planejamentos."
      );
      setPlans([]);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void fetchPlans();
    }
  }, [open, configVersion]);

  const filteredPlans = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return plans;
    return plans.filter((plan) => {
      const haystack = [plan.plan_name, plan.created_by, ...plan.vessel_names]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [plans, searchTerm]);

  const handleDelete = async (plan: SavedBerthPlan) => {
    if (confirmDeleteId !== plan.id) {
      setConfirmDeleteId(plan.id);
      return;
    }
    setDeletingId(plan.id);
    setErrorMsg(null);
    try {
      await deleteBerthPlan(plan.id, plan.storage_source);
      setPlans((prev) => prev.filter((item) => item.id !== plan.id));
      setConfirmDeleteId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Falha ao excluir planejamento.");
    } finally {
      setDeletingId(null);
    }
  };

  const handleCopyLink = async (planId: string) => {
    try {
      await navigator.clipboard.writeText(buildShareUrl(planId));
      setCopiedId(planId);
      setTimeout(() => setCopiedId((prev) => (prev === planId ? null : prev)), 2200);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] max-w-2xl flex-col bg-white text-slate-900">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <FolderOpen className="h-5 w-5 text-sky-600" />
            Carregar Planejamento
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-600">
            Escolha qualquer planejamento salvo por você ou por outro computador da equipe.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-1 flex-col gap-3 overflow-hidden">
          <SupabaseQuickConfig onConfigSaved={() => setConfigVersion((v) => v + 1)} />

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar por navio, autor ou título..."
                className="w-full rounded-md border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-sm text-slate-900 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
              />
            </div>

            <button
              type="button"
              onClick={() => void fetchPlans()}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              title="Atualizar lista"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`} />
              Atualizar
            </button>
          </div>

          <div className="flex items-center justify-between text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              {storageSource === "supabase" ? (
                <>
                  <Cloud className="h-3.5 w-3.5 text-emerald-600" />
                  Lista sincronizada na nuvem (expira após 30 dias)
                </>
              ) : (
                <>
                  <HardDrive className="h-3.5 w-3.5 text-amber-600" />
                  Lista local deste navegador (expira após 30 dias)
                </>
              )}
            </span>
            <span>
              {filteredPlans.length}{" "}
              {filteredPlans.length === 1 ? "planejamento encontrado" : "planejamentos encontrados"}
            </span>
          </div>

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex-1 space-y-2.5 overflow-y-auto pr-1">
            {isLoading ? (
              <div className="flex flex-col items-center justify-center py-12 text-slate-500">
                <Loader2 className="mb-2 h-6 w-6 animate-spin text-sky-600" />
                <span className="text-xs font-medium">Buscando planejamentos...</span>
              </div>
            ) : filteredPlans.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-10 text-center text-xs text-slate-500">
                {plans.length === 0
                  ? "Nenhum planejamento salvo ainda. Clique em 'Salvar' para gravar o primeiro."
                  : "Nenhum planejamento corresponde à busca."}
              </div>
            ) : (
              filteredPlans.map((plan) => {
                const isConfirmingDelete = confirmDeleteId === plan.id;
                const isDeleting = deletingId === plan.id;
                return (
                  <div
                    key={plan.id}
                    className="rounded-lg border border-slate-200 bg-white p-3.5 shadow-2xs transition-colors hover:border-sky-300 hover:bg-sky-50/20"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="truncate text-sm font-bold text-slate-900">
                            {plan.plan_name || "Planejamento sem título"}
                          </h3>
                          <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700 ring-1 ring-sky-200">
                            {plan.vessel_count} {plan.vessel_count === 1 ? "navio" : "navios"}
                          </span>
                        </div>

                        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                          <span className="inline-flex items-center gap-1">
                            <User className="h-3.5 w-3.5 text-slate-400" />
                            Criado por: <strong className="text-slate-800">{plan.created_by}</strong>
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="h-3.5 w-3.5 text-slate-400" />
                            {formatPlanDate(plan.planned_date)}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {plan.storage_source === "supabase" && (
                          <button
                            type="button"
                            onClick={() => void handleCopyLink(plan.id)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                            title="Copiar link direto para abrir em outro computador"
                          >
                            {copiedId === plan.id ? (
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => void handleDelete(plan)}
                          disabled={isDeleting}
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1.5 text-xs font-medium ${
                            isConfirmingDelete
                              ? "border-red-300 bg-red-600 text-white hover:bg-red-700"
                              : "border-slate-200 bg-white text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                          }`}
                          title={
                            isConfirmingDelete
                              ? "Clique novamente para confirmar a exclusão"
                              : "Excluir planejamento"
                          }
                        >
                          {isDeleting ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                          {isConfirmingDelete && <span>Confirmar</span>}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            onLoadPlan(plan);
                            onOpenChange(false);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white shadow-2xs hover:bg-sky-700"
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                          Carregar
                        </button>
                      </div>
                    </div>

                    {plan.vessel_names.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {plan.vessel_names.map((vesselName, index) => (
                          <span
                            key={`${plan.id}-${vesselName}-${index}`}
                            className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700"
                          >
                            <Ship className="h-3 w-3 text-sky-600" />
                            {vesselName}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
