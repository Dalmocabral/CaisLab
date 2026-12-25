import { Link } from "wouter";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Anchor,
  AlertTriangle,
  CheckCircle2,
  CircleHelp,
  Info,
  Plus,
  Radio,
  Ruler,
  Settings,
  Ship,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
  Sliders,
  Sparkles,
  RotateCcw,
  Maximize2,
  Box,
  Layers,
  Camera,
  ExternalLink,
  FolderOpen,
  Image as ImageIcon,
  Save,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import BerthBlueprint from "@/components/berth-blueprint";
import AddVesselModal from "@/components/AddVesselModal";
import BerthViewModal from "@/components/BerthViewModal";
import Berth3DModal from "@/components/Berth3DModal";
import SystemIntegrityModal from "@/components/SystemIntegrityModal";
import { LoadPlanModal, SavePlanModal } from "@/components/PlanCloudModals";
import {
  ReleaseNotesModal,
  hasDismissedCurrentReleaseNotes,
} from "@/components/ReleaseNotesModal";
import { getBerthPlanById } from "@/lib/supabase-plans";
import { preloadContainerTextures } from "@/components/Berth3DViewer";
import {
  calculateIssues,
  createBollardInventory,
  createDemoScenario,
  defaultMooringOffset,
  makeId,
  minimumRequiredLength,
  MOORING_LINE_LABELS,
  mooringOffsetLimits,
  normalizeMooringOffset,
  normalizeScenario,
  parseBollardCsv,
  readScenario,
  remainingLength,
  STORAGE_KEY,
  totalQuayLength,
  totalShipLength,
  vesselSectionName,
  serializeBollardCsv,
  type Bollard,
  type BollardType,
  BOLLARD_TYPES,
  getAssetUrl,
  type MooringLine,
  type MooringLineType,
  VESSEL_COLORS,
  type BerthSegment,
  type BerthingSide,
  type CroquiNote,
  type Scenario,
  type Vessel,
  type VesselColor,
  type VesselType,
  VESSEL_TYPE_LABELS,
  normalizeVesselType,
  type Portainer,
  DEFAULT_PORTAINERS,
  clampPortainerPosition,
  getPortainerOperationalLimits,
  MAX_BAY_COUNT,
  normalizeBayCount,
  MAX_ROW_COUNT,
  normalizeRowCount,
  MAX_TIER_COUNT,
  normalizeTierCount,
  isManuallyConfiguredVessel,
  resolveAutoVesselLayoutPattern,
  resolveVesselSuperstructure,
  KNOWN_VESSEL_DEFAULTS,
} from "@/lib/berth-model";
import { saveVesselToCatalog, fetchVesselCatalog, type CatalogVessel } from "@/lib/vessel-catalog";

function metres(value: number) {
  return `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(value)} m`;
}

function safeWriteScenario(scenario: Scenario) {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(scenario));
    return true;
  } catch {
    return false;
  }
}

export default function Simulator() {
  const [scenario, setScenario] = useState<Scenario>(() => readScenario());
  const [selectedVesselId, setSelectedVesselId] = useState<string | null>(() => readScenario().vessels[0]?.id ?? null);
  const [catalogVessels, setCatalogVessels] = useState<CatalogVessel[]>([]);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [zoom, setZoom] = useState<number>(() => {
    try {
      const saved = localStorage.getItem("caislab:blueprint_zoom");
      if (saved) {
        const val = parseFloat(saved);
        if (!isNaN(val) && val >= 0.5 && val <= 4.0) return val;
      }
    } catch {}
    return 1.5; // Padrão 150% para telas e executáveis
  });

  useEffect(() => {
    try {
      localStorage.setItem("caislab:blueprint_zoom", String(zoom));
    } catch {}
  }, [zoom]);

  // Verificação de integridade e autoria do software (gatilhos secretos)
  const [isSystemIntegrityModalOpen, setIsSystemIntegrityModalOpen] = useState(false);
  const [isSavePlanModalOpen, setIsSavePlanModalOpen] = useState(false);
  const [isLoadPlanModalOpen, setIsLoadPlanModalOpen] = useState(false);
  const [isReleaseNotesOpen, setIsReleaseNotesOpen] = useState<boolean>(
    () => !hasDismissedCurrentReleaseNotes()
  );
  const logoClickCountRef = useRef(0);
  const logoClickTimerRef = useRef<NodeJS.Timeout | null>(null);

  const handleLogoClick = () => {
    logoClickCountRef.current += 1;
    if (logoClickTimerRef.current) clearTimeout(logoClickTimerRef.current);

    if (logoClickCountRef.current >= 5) {
      logoClickCountRef.current = 0;
      setIsSystemIntegrityModalOpen(true);
      return;
    }

    logoClickTimerRef.current = setTimeout(() => {
      logoClickCountRef.current = 0;
    }, 2500);
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Atalho secreto de verificação pericial: Ctrl + Shift + D
      if (e.ctrlKey && e.shiftKey && (e.key === "D" || e.key === "d")) {
        e.preventDefault();
        setIsSystemIntegrityModalOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  useEffect(() => {
    const planId = new URLSearchParams(window.location.search).get("plan");
    if (!planId) return;
    let cancelled = false;

    void getBerthPlanById(planId)
      .then((plan) => {
        if (cancelled) return;
        if (!plan) {
          setNotice("Planejamento compartilhado não encontrado ou removido.");
          return;
        }
        setScenario(plan.scenario);
        setSelectedVesselId(plan.scenario.vessels[0]?.id ?? null);
        setNotice(`Planejamento "${plan.plan_name || "compartilhado"}" carregado (por ${plan.created_by}).`);
      })
      .catch((error) => {
        if (cancelled) return;
        setNotice(error instanceof Error ? error.message : "Erro ao abrir planejamento compartilhado.");
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    // Pré-carrega as texturas dos contêineres 3D em background para exibição imediata na primeira abertura
    void preloadContainerTextures();

    // Sincroniza padronização de cores dos portêineres (P4-P7 verdes, P8-P9 laranjas)
    setScenario((curr) => {
      let changed = false;
      const updatedPortainers = (curr.portainers ?? DEFAULT_PORTAINERS).map((p) => {
        const isOrange = p.id === "P8" || p.id === "P9";
        const targetColor = isOrange ? "#ea580c" : "#65a30d";
        const targetBadge = isOrange ? "#c2410c" : "#4d7c0f";
        if (p.color !== targetColor || p.badgeColor !== targetBadge) {
          changed = true;
          return { ...p, color: targetColor, badgeColor: targetBadge };
        }
        return p;
      });

      if (!changed) return curr;
      return { ...curr, portainers: updatedPortainers };
    });

    // Carrega catálogo e sincroniza fotos reais e URLs MarineTraffic para todos os navios no cenário
    void fetchVesselCatalog().then((list) => {
      setCatalogVessels(list);
      setScenario((curr) => {
        let changed = false;
        const updatedVessels = curr.vessels.map((v) => {
          const cleanName = v.name.trim().toUpperCase();
          const inCat = list.find((c) => c.name.trim().toUpperCase() === cleanName);
          const def = KNOWN_VESSEL_DEFAULTS[cleanName];
          const vesselSlug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
          const targetImg = v.imageUrl || inCat?.imageUrl || def?.imageUrl || `/vessels/${vesselSlug}.jpg`;
          const targetMt = v.marineTrafficUrl || inCat?.marineTrafficUrl || def?.marineTrafficUrl || (inCat?.imo ? `https://www.marinetraffic.com/en/ais/details/ships/imo:${inCat.imo}` : undefined);

          // Sincroniza layout de baias e superestrutura caso o catálogo oficial defina (ex: CMA CGM IRON com 78 bays)
          const shouldSyncLayout = inCat?.isManualLayout || Boolean(def);
          const targetBays = inCat?.bayCount ?? inCat?.bays ?? def?.bayCount;
          const targetRows = inCat?.rowCount ?? inCat?.rows ?? def?.rowCount;
          const targetTiers = inCat?.tierCount ?? inCat?.tiers ?? def?.tierCount;
          const targetBridgePos = inCat?.bridgePosition ?? def?.bridgePosition;
          const targetBridgeBay = inCat?.bridgeBay ?? def?.bridgeBay;
          const targetSeparateFunnel = inCat?.separateFunnel ?? def?.separateFunnel;
          const targetFunnelBay = inCat?.funnelBay ?? def?.funnelBay;

          const layoutDiffers = shouldSyncLayout && (
            (targetBays !== undefined && v.bayCount !== targetBays) ||
            (targetRows !== undefined && v.rowCount !== targetRows) ||
            (targetTiers !== undefined && v.tierCount !== targetTiers) ||
            (targetBridgePos !== undefined && v.bridgePosition !== targetBridgePos) ||
            (targetBridgeBay !== undefined && v.bridgeBay !== targetBridgeBay) ||
            (targetSeparateFunnel !== undefined && v.separateFunnel !== targetSeparateFunnel) ||
            (targetFunnelBay !== undefined && v.funnelBay !== targetFunnelBay)
          );

          if (targetImg !== v.imageUrl || targetMt !== v.marineTrafficUrl || layoutDiffers) {
            changed = true;
            return {
              ...v,
              imageUrl: targetImg,
              marineTrafficUrl: targetMt,
              ...(layoutDiffers ? {
                bayCount: targetBays ?? v.bayCount,
                bays: targetBays ?? v.bays,
                rowCount: targetRows ?? v.rowCount,
                rows: targetRows ?? v.rows,
                tierCount: targetTiers ?? v.tierCount,
                tiers: targetTiers ?? v.tiers,
                bridgePosition: targetBridgePos ?? v.bridgePosition,
                bridgeBay: targetBridgeBay ?? v.bridgeBay,
                bridgeBayStart: targetBridgeBay ?? v.bridgeBayStart,
                bridgeBayEnd: targetBridgeBay ?? v.bridgeBayEnd,
                separateFunnel: targetSeparateFunnel ?? v.separateFunnel,
                funnelBay: targetFunnelBay ?? v.funnelBay,
                funnelBayStart: targetFunnelBay ?? v.funnelBayStart,
                funnelBayEnd: targetFunnelBay ?? v.funnelBayEnd,
              } : {}),
            };
          }
          return v;
        });
        if (!changed) return curr;
        return { ...curr, vessels: updatedVessels };
      });
    });
  }, []);
  const [lastSaved, setLastSaved] = useState<Date | null>(null);
  const [storageError, setStorageError] = useState(false);
  const [notice, setNotice] = useState("");
  const [isAddVesselModalOpen, setIsAddVesselModalOpen] = useState(false);
  const [isPortainerModalOpen, setIsPortainerModalOpen] = useState(false);
  const [isBerthViewModalOpen, setIsBerthViewModalOpen] = useState(false);
  const [isBerth3DModalOpen, setIsBerth3DModalOpen] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);
  const bollardImportRef = useRef<HTMLInputElement>(null);
  const baySaveTimersRef = useRef<Map<string, number>>(new Map<string, number>());

  function patchPortainer(id: string, patch: Partial<Portainer>) {
    setScenario((curr) => {
      const list = curr.portainers ?? DEFAULT_PORTAINERS.map((p) => ({ ...p }));
      return {
        ...curr,
        portainers: list.map((p) => {
          if (p.id !== id) return p;
          let nextPos = patch.position !== undefined ? patch.position : p.position;
          if (patch.position !== undefined) {
            const clamped = clampPortainerPosition(id, nextPos, curr.bollards, total, list);
            nextPos = clamped.position;
            if (clamped.hitLimit && clamped.message) {
              setNotice(clamped.message);
            }
          }
          return { ...p, ...patch, position: nextPos };
        }),
      };
    });
  }

  function alignPortainersToMidship() {
    setScenario((curr) => {
      const list = (curr.portainers ?? DEFAULT_PORTAINERS).map((p) => ({ ...p }));
      // Identificar navios atracados no cais
      const coscoLike = curr.vessels.find((v) => v.position < 450) ?? curr.vessels[0];
      const vermilionLike = curr.vessels.find((v) => v.position >= 450) ?? curr.vessels[1];

      const midship1 = coscoLike ? coscoLike.position + coscoLike.loa / 2 : 268;
      const midship2 = vermilionLike ? vermilionLike.position + vermilionLike.loa / 2 : 690;

      // P7, P6, P9, P8 em torno de midship1
      const p7 = list.find((p) => p.id === "P7");
      const p6 = list.find((p) => p.id === "P6");
      const p9 = list.find((p) => p.id === "P9");
      const p8 = list.find((p) => p.id === "P8");
      if (p7) p7.position = Math.round(midship1 - 55);
      if (p6) p6.position = Math.round(midship1 - 20);
      if (p9) p9.position = Math.round(midship1 + 15);
      if (p8) p8.position = Math.round(midship1 + 50);

      // P5, P4 em torno de midship2
      const p5 = list.find((p) => p.id === "P5");
      const p4 = list.find((p) => p.id === "P4");
      if (p5) p5.position = Math.round(midship2 - 25);
      if (p4) p4.position = Math.round(midship2 + 25);

      return {
        ...curr,
        portainers: list,
        showPortainers: true,
      };
    });
    setNotice("Portêineres posicionados a meia-nau dos navios (P7, P6, P9, P8 e P5, P4).");
  }

  function resetPortainers() {
    setScenario((curr) => ({
      ...curr,
      portainers: DEFAULT_PORTAINERS.map((p) => ({ ...p })),
      showPortainers: true,
    }));
    setNotice("Posições dos 6 portêineres (P4 a P9) restauradas para os valores padrão do terminal.");
  }

  const total = totalQuayLength(scenario.segments);
  const positionedBollards = scenario.bollards.filter((bollard) => bollard.position !== null && bollard.position <= total).length;
  const outOfRangeBollards = scenario.bollards.filter((bollard) => bollard.position !== null && bollard.position > total).length;
  const loaTotal = totalShipLength(scenario.vessels);
  const minRequired = minimumRequiredLength(scenario.vessels, scenario.clearance);
  const remaining = remainingLength(scenario.segments, scenario.vessels, scenario.clearance);
  const issues = useMemo(() => calculateIssues(scenario), [scenario]);
  const selectedVessel = scenario.vessels.find((vessel) => vessel.id === selectedVesselId) ?? null;
  const hasCapacityWarning = remaining < 0;
  const hasPositionWarning = issues.length > 0;
  const usePercent = total > 0 ? Math.min(100, (minRequired / total) * 100) : 0;

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const success = safeWriteScenario(scenario);
      setStorageError(!success);
      if (success) setLastSaved(new Date());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [scenario]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => () => {
    for (const timer of baySaveTimersRef.current.values()) window.clearTimeout(timer);
    baySaveTimersRef.current.clear();
  }, []);

  function patchScenario(patch: Partial<Scenario>) {
    setScenario((current) => ({ ...current, ...patch }));
  }

  function patchVessel(id: string, patch: Partial<Vessel>) {
    setScenario((current) => ({
      ...current,
      vessels: current.vessels.map((vessel) => vessel.id === id ? { ...vessel, ...patch } : vessel),
    }));
  }

  function scheduleContainerLayoutCatalogSave(
    vessel: Vessel,
    bayCount?: number,
    rowCount?: number,
    tierCountOrPatch?: number | Partial<Vessel>,
    patchObj?: Partial<Vessel>,
  ) {
    const patch = typeof tierCountOrPatch === "object" ? tierCountOrPatch : patchObj;
    const tierCount = typeof tierCountOrPatch === "number" ? tierCountOrPatch : undefined;
    const pendingTimer = baySaveTimersRef.current.get(vessel.id);
    if (pendingTimer !== undefined) window.clearTimeout(pendingTimer);

    const mergedVessel = { ...vessel, ...patch };
    const timer = window.setTimeout(() => {
      baySaveTimersRef.current.delete(vessel.id);
      void saveVesselToCatalog({
        name: mergedVessel.name,
        loa: mergedVessel.loa,
        beam: mergedVessel.beam,
        draft: mergedVessel.draft,
        bayCount: bayCount ?? mergedVessel.bayCount ?? mergedVessel.bays,
        bays: bayCount ?? mergedVessel.bayCount ?? mergedVessel.bays,
        rowCount: rowCount ?? mergedVessel.rowCount ?? mergedVessel.rows,
        rows: rowCount ?? mergedVessel.rowCount ?? mergedVessel.rows,
        tierCount: tierCount ?? mergedVessel.tierCount ?? mergedVessel.tiers,
        tiers: tierCount ?? mergedVessel.tierCount ?? mergedVessel.tiers,
        berthingSide: mergedVessel.berthingSide,
        bridgePosition: mergedVessel.bridgePosition,
        bridgeBay: mergedVessel.bridgeBay,
        bridgeBayStart: mergedVessel.bridgeBayStart ?? mergedVessel.bridgeBay,
        bridgeBayEnd: mergedVessel.bridgeBayEnd ?? mergedVessel.bridgeBay,
        separateFunnel: mergedVessel.separateFunnel,
        funnelBay: mergedVessel.funnelBay,
        funnelBayStart: mergedVessel.funnelBayStart ?? mergedVessel.funnelBay,
        funnelBayEnd: mergedVessel.funnelBayEnd ?? mergedVessel.funnelBay,
        vesselType: normalizeVesselType(mergedVessel.vesselType ?? (mergedVessel as any).type, mergedVessel.name),
        type: VESSEL_TYPE_LABELS[normalizeVesselType(mergedVessel.vesselType ?? (mergedVessel as any).type, mergedVessel.name)],
        imageUrl: mergedVessel.imageUrl,
        marineTrafficUrl: mergedVessel.marineTrafficUrl,
      }).then(() => setNotice(`${mergedVessel.name}: Dados salvos no catálogo com sucesso.`));
    }, 500);

    baySaveTimersRef.current.set(vessel.id, timer);
  }

  function patchSegment(id: string, patch: Partial<BerthSegment>) {
    setScenario((current) => ({
      ...current,
      segments: current.segments.map((segment) => segment.id === id ? { ...segment, ...patch } : segment),
    }));
  }

  function patchBollard(id: string, position: number | null) {
    setScenario((current) => ({ ...current, bollards: current.bollards.map((bollard) => bollard.id === id ? { ...bollard, position } : bollard) }));
  }

  function updateBollard(id: string, patch: { id?: string; position?: number | null; type?: BollardType }) {
    const trimmed = patch.id ? patch.id.trim() : id;
    if (!trimmed) {
      setNotice("O número do cabeço não pode ser vazio.");
      return;
    }
    if (trimmed !== id && scenario.bollards.some((b) => b.id.toLowerCase() === trimmed.toLowerCase())) {
      setNotice(`Já existe um cabeço com a numeração "${trimmed}".`);
      return;
    }
    setScenario((current) => ({
      ...current,
      bollards: current.bollards.map((b) => (b.id === id ? { ...b, ...patch, id: trimmed } : b)),
      vessels: trimmed !== id ? current.vessels.map((v) => ({
        ...v,
        mooringLines: v.mooringLines.map((l) => (l.bollardId === id ? { ...l, bollardId: trimmed } : l)),
      })) : current.vessels,
    }));
    setNotice(`Cabeço ${trimmed} atualizado.`);
  }

  function addBollard() {
    const bollard: Bollard = { id: makeId("cabeço"), position: null };
    setScenario((current) => ({ ...current, bollards: [...current.bollards, bollard] }));
  }

  function removeBollard(id: string) {
    setScenario((current) => ({
      ...current,
      bollards: current.bollards.filter((bollard) => bollard.id !== id),
      vessels: current.vessels.map((vessel) => ({ ...vessel, mooringLines: vessel.mooringLines.map((line) => line.bollardId === id ? { ...line, bollardId: null } : line) })),
    }));
  }

  function addCroquiNote(note: Omit<CroquiNote, "id">) {
    const newNote: CroquiNote = {
      ...note,
      id: makeId("nota"),
    };
    setScenario((current) => ({
      ...current,
      notes: [...(current.notes ?? []), newNote],
    }));
    setNotice("Nota adicionada ao croqui.");
  }

  function updateCroquiNote(id: string, patch: Partial<CroquiNote>) {
    setScenario((current) => ({
      ...current,
      notes: (current.notes ?? []).map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  }

  function deleteCroquiNote(id: string) {
    setScenario((current) => ({
      ...current,
      notes: (current.notes ?? []).filter((item) => item.id !== id),
    }));
    setNotice("Nota removida do croqui.");
  }

  function addMooringLine(vesselId: string) {
    const vessel = scenario.vessels.find((item) => item.id === vesselId);
    const type: MooringLineType = "lancante-proa";
    const line: MooringLine = { id: makeId("cabo"), type, shipOffset: vessel ? defaultMooringOffset(type, vessel.loa) : null, bollardId: null };
    setScenario((current) => ({
      ...current,
      vessels: current.vessels.map((vessel) => vessel.id === vesselId ? { ...vessel, mooringLines: [line, ...vessel.mooringLines] } : vessel),
    }));
  }

  function addMooringKit(vesselId: string) {
    const vessel = scenario.vessels.find((item) => item.id === vesselId);
    if (!vessel) return;
    const types: MooringLineType[] = ["lancante-popa", "spring-popa", "spring-proa", "lancante-proa"];
    const newLines: MooringLine[] = types.map((type) => ({
      id: makeId("cabo"),
      type,
      shipOffset: defaultMooringOffset(type, vessel.loa),
      bollardId: null,
    }));
    setScenario((current) => ({
      ...current,
      vessels: current.vessels.map((v) =>
        v.id === vesselId ? { ...v, mooringLines: newLines } : v
      ),
    }));
    setNotice(`Configuração "Cabo spring + lançante" adicionada ao navio "${vessel.name}".`);
  }

  function removeMooringKit(vesselId: string) {
    setScenario((current) => ({
      ...current,
      vessels: current.vessels.map((v) =>
        v.id === vesselId ? { ...v, mooringLines: [] } : v
      ),
    }));
    setNotice("Cabos de amarração excluídos com sucesso.");
  }

  function patchMooringLine(vesselId: string, lineId: string, patch: Partial<MooringLine>) {
    setScenario((current) => ({
      ...current,
      vessels: current.vessels.map((vessel) => vessel.id === vesselId ? {
        ...vessel,
        mooringLines: vessel.mooringLines.map((line) => line.id === lineId ? { ...line, ...patch } : line),
      } : vessel),
    }));
  }

  function removeMooringLine(vesselId: string, lineId: string) {
    setScenario((current) => ({
      ...current,
      vessels: current.vessels.map((vessel) => vessel.id === vesselId ? { ...vessel, mooringLines: vessel.mooringLines.filter((line) => line.id !== lineId) } : vessel),
    }));
  }

  function addVessel() {
    const colors: VesselColor[] = ["blue", "teal", "orange", "violet"];
    const id = makeId("navio");
    const vessel: Vessel = {
      id,
      name: `Novo navio ${String(scenario.vessels.length + 1).padStart(2, "0")}`,
      loa: 180,
      beam: 32,
      draft: 10,
      position: Math.max(0, scenario.vessels.reduce((end, item) => Math.max(end, item.position + item.loa), 0) + scenario.clearance),
      berthingSide: "boreste",
      gangwayOffset: 90,
      mooringLines: [],
      color: colors[scenario.vessels.length % colors.length],
    };
    setScenario((current) => ({ ...current, vessels: [...current.vessels, vessel] }));
    setSelectedVesselId(id);
  }

  function removeVessel(id: string) {
    const next = scenario.vessels.filter((vessel) => vessel.id !== id);
    setScenario((current) => ({ ...current, vessels: current.vessels.filter((vessel) => vessel.id !== id) }));
    if (selectedVesselId === id) setSelectedVesselId(next[0]?.id ?? null);
  }

  function addSegment() {
    const id = makeId("trecho");
    const segment: BerthSegment = {
      id,
      name: `Novo trecho ${scenario.segments.length + 1}`,
      length: 100,
    };
    setScenario((current) => ({ ...current, segments: [...current.segments, segment] }));
  }

  function removeSegment(id: string) {
    if (scenario.segments.length <= 1) return;
    setScenario((current) => ({ ...current, segments: current.segments.filter((segment) => segment.id !== id) }));
  }

  function saveNow() {
    const success = safeWriteScenario(scenario);
    setStorageError(!success);
    if (success) {
      setLastSaved(new Date());
      setNotice("Cenário salvo neste navegador.");
    } else {
      setNotice("Não foi possível salvar no armazenamento deste navegador. Exporte um arquivo JSON para não perder os dados.");
    }
  }

  function exportScenario() {
    const file = new Blob([JSON.stringify(scenario, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${scenario.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "cenario-atracacao"}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice("Arquivo JSON exportado.");
  }

  function exportBollardTemplate() {
    const file = new Blob([serializeBollardCsv(scenario.bollards)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = "modelo-posicoes-cabecos-399-367.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice("Modelo CSV baixado. Preencha as posições em metros desde o início do cais.");
  }

  async function importBollards(file: File | undefined) {
    if (!file) return;
    try {
      const updates = parseBollardCsv(await file.text(), total);
      if (!updates.length) {
        setNotice("Nenhuma posição preenchida foi encontrada no CSV; o cenário não foi alterado.");
        return;
      }
      setScenario((current) => {
        const updatedIds = new Set(updates.map((item) => item.id));
        const existing = current.bollards.filter((item) => !updatedIds.has(item.id));
        return { ...current, bollards: [...existing, ...updates] };
      });
      setNotice(`${updates.length} posição(ões) de cabeço importada(s). Confira as estações no blueprint.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Não foi possível importar o CSV. Use as colunas identificador;posicao_m.");
    } finally {
      if (bollardImportRef.current) bollardImportRef.current.value = "";
    }
  }

  async function importScenario(file: File | undefined) {
    if (!file) return;
    try {
      const normalized = normalizeScenario(JSON.parse(await file.text()));
      if (!normalized) throw new Error("Formato incompatível");
      setScenario(normalized);
      setSelectedVesselId(normalized.vessels[0]?.id ?? null);
      setNotice("Cenário importado e salvo localmente.");
    } catch {
      setNotice("Arquivo não reconhecido. Selecione um cenário JSON exportado pelo CaisLab.");
    } finally {
      if (importRef.current) importRef.current.value = "";
    }
  }

  function restoreDemo() {
    const demo = createDemoScenario();
    setScenario(demo);
    setSelectedVesselId(demo.vessels[0]?.id ?? null);
    setZoom(1.5);
    setNotice("Cenário demonstrativo restaurado; valores de cais são ilustrativos.");
  }

  function resetBollardsToPlan() {
    setScenario((current) => ({
      ...current,
      bollards: createBollardInventory(),
    }));
    setNotice("Cabeços redefinidos para os 33 cabeços com as cotas exatas da planta oficial (309 a 277).");
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div
          className="brand-lockup cursor-pointer select-none transition-opacity active:opacity-80"
          onClick={handleLogoClick}
          title="CaisLab — Planejamento Operacional de Atracação"
        >
          <img src={getAssetUrl("favicon.svg")} alt="" className="brand-mark pointer-events-none" />
          <div className="brand-copy pointer-events-none">
            <span className="brand-name">CaisLab</span>
            <span className="brand-caption">PLANEJAMENTO DE ATRACAÇÃO</span>
          </div>
        </div>
        <div className="topbar-actions">
          <span className="local-status"><span className="status-dot" /> CENÁRIO LOCAL</span>
          <span className="saved-stamp">
            {storageError ? "Armazenamento indisponível" : lastSaved ? `Salvo ${lastSaved.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : "Salvando…"}
          </span>
          {/* Salvar / Carregar Planejamento */}
          <button
            className="button button-quiet text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50 border border-emerald-200/90 shadow-xs font-semibold"
            type="button"
            onClick={() => setIsSavePlanModalOpen(true)}
            title="Salvar planejamento atual para abrir em qualquer computador"
          >
            <Save size={14} className="text-emerald-700" /> <span>Salvar</span>
          </button>

          <button
            className="button button-quiet text-indigo-700 hover:text-indigo-800 hover:bg-indigo-50 border border-indigo-200/90 shadow-xs font-semibold"
            type="button"
            onClick={() => setIsLoadPlanModalOpen(true)}
            title="Carregar planejamento salvo de qualquer computador"
          >
            <FolderOpen size={14} className="text-indigo-700" /> <span>Carregar</span>
          </button>

          {/* 1. Visualização 2D */}
          <button
            className="button button-quiet text-[#0284c7] hover:text-[#0369a1] hover:bg-sky-50 border border-sky-200/90 shadow-xs font-semibold"
            type="button"
            onClick={() => setIsBerthViewModalOpen(true)}
            title="Abrir Visualização 2D técnica com dados do navio, cabeços e exportação em alta resolução"
          >
            <Layers size={14} className="text-[#0284c7]" /> <span>Visualização 2D</span>
          </button>

          {/* 2. Visualização 3D */}
          <button
            className="button button-quiet text-[#0d9488] hover:text-[#0f766e] hover:bg-teal-50 border border-teal-200/90 shadow-xs font-semibold"
            type="button"
            onClick={() => setIsBerth3DModalOpen(true)}
            onMouseEnter={() => void preloadContainerTextures()}
            title="Abrir Visualização 3D interativa do cais, navios, portêineres e amarrações"
          >
            <Box size={14} className="text-[#0d9488]" /> <span>Visualização 3D</span>
          </button>

          {/* 3. Configurações */}
          <Dialog>
            <DialogTrigger asChild>
              <button className="button button-quiet" type="button" title="Configurações do cenário">
                <Settings size={16} /> <span>Configurações</span>
              </button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-3xl w-[780px] max-w-[95vw] p-6">
              <DialogHeader>
                <div className="section-kicker">INFRAESTRUTURA DO CENÁRIO</div>
                <DialogTitle className="text-lg font-bold text-[#1b3a48]">Trechos de cais</DialogTitle>
                <DialogDescription className="text-xs text-[#859398]">
                  Os segmentos são apresentados em sequência no eixo longitudinal. Ajuste os comprimentos demonstrativos aos valores conhecidos.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 pt-1">
                <div className="flex justify-between items-center">
                  <span className="text-xs font-semibold text-[#507079]">Segmentos configurados ({scenario.segments.length})</span>
                  <button className="button button-quiet" type="button" onClick={addSegment}>
                    <Plus size={15} /> Adicionar trecho
                  </button>
                </div>

                <div className="border border-[#e2e9eb] rounded-lg overflow-hidden bg-white shadow-xs" role="list" aria-label="Trechos de cais do cenário">
                  {scenario.segments.map((segment, index) => {
                    const start = scenario.segments.slice(0, index).reduce((sum, item) => sum + item.length, 0);
                    return (
                      <div className="segment-row" role="listitem" key={segment.id}>
                        <span className="segment-index">{String(index + 1).padStart(2, "0")}</span>
                        <div className="segment-name-edit">
                          <label className="visually-hidden" htmlFor={`cfg-segment-name-${segment.id}`}>Nome do trecho {index + 1}</label>
                          <input id={`cfg-segment-name-${segment.id}`} value={segment.name} onChange={(event) => patchSegment(segment.id, { name: event.target.value })} maxLength={40} />
                        </div>
                        <span className="segment-range">{start}–{start + segment.length} m</span>
                        <div className="segment-length-edit">
                          <label className="visually-hidden" htmlFor={`cfg-segment-length-${segment.id}`}>Comprimento do trecho em metros</label>
                          <input id={`cfg-segment-length-${segment.id}`} type="number" min="1" step="1" value={segment.length} onChange={(event) => patchSegment(segment.id, { length: Math.max(1, Number(event.target.value)) })} />
                          <span>m</span>
                        </div>
                        <button type="button" className="icon-button segment-remove" title="Remover trecho" aria-label={`Remover o trecho ${segment.name}`} disabled={scenario.segments.length <= 1} onClick={() => removeSegment(segment.id)}>
                          <X size={16} />
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="flex justify-between items-center px-1 pt-1 text-xs text-[#507079] border-t border-[#edf1f2]">
                  <span>Comprimento longitudinal total:</span>
                  <strong className="text-sm font-bold text-[#1b3a48]">{metres(total)}</strong>
                </div>

                <div className="pt-3 border-t border-[#edf1f2]">
                  <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2">
                    <div>
                      <div className="text-xs font-semibold text-[#1b3a48]">Alinhamento de cabeços ({scenario.bollards.length} cabeços cadastrados)</div>
                      <div className="text-[11px] text-[#859398]">Numeração oficial de 309 a 277 com as cotas exatas de engenharia da planta portuária.</div>
                    </div>
                    <button
                      type="button"
                      className="button button-quiet text-xs shrink-0"
                      onClick={resetBollardsToPlan}
                    >
                      Redefinir cabeços para planta oficial
                    </button>
                  </div>
                </div>
              </div>
            </DialogContent>
          </Dialog>
          <input ref={importRef} type="file" accept="application/json,.json" className="visually-hidden" onChange={(event) => void importScenario(event.target.files?.[0])} />
        </div>
      </header>

      <main className="main-content">
        <div className="page-heading">
          <div>
            <div className="eyebrow"><Anchor size={14} /> CENTRO DE OPERAÇÕES <span className="eyebrow-divider">/</span> ATRACAÇÃO</div>
            <h1>Plano de atracação</h1>
            <p className="page-subtitle">Monte cenários, localize cabeços e visualize navios, acessos e amarrações no cais.</p>
          </div>
          <div className="scenario-name-wrap">
            <label htmlFor="scenario-name">CENÁRIO</label>
            <input id="scenario-name" className="scenario-name-input" value={scenario.name} onChange={(event) => patchScenario({ name: event.target.value })} maxLength={64} />
          </div>
        </div>


        <section className="metrics-grid" aria-label="Resumo do cenário">
          <article className="metric-card">
            <div className="metric-label"><Ruler size={15} /> Extensão total do cais</div>
            <div className="metric-value">{metres(total)}</div>
            <div className="metric-foot">{scenario.segments.length} {scenario.segments.length === 1 ? "trecho configurado" : "trechos configurados"}</div>
          </article>
          <article className="metric-card">
            <div className="metric-label"><Ship size={15} /> Navios no cenário</div>
            <div className="metric-value">{String(scenario.vessels.length).padStart(2, "0")}</div>
            <div className="metric-foot">LOA total: {metres(loaTotal)}</div>
          </article>
          <article className={`metric-card ${hasCapacityWarning ? "metric-card-danger" : ""}`}>
            <div className="metric-label"><Anchor size={15} /> Comprimento requerido*</div>
            <div className="metric-value">{metres(minRequired)}</div>
            <div className="metric-foot">LOA + afastamento {metres(scenario.clearance)} nas bordas e entre posições</div>
          </article>
          <article className={`metric-card ${hasCapacityWarning ? "metric-card-danger" : "metric-card-positive"}`}>
            <div className="metric-label">{hasCapacityWarning ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />} Reserva teórica*</div>
            <div className="metric-value">{remaining < 0 ? `−${metres(Math.abs(remaining))}` : metres(remaining)}</div>
            <div className="metric-foot">{total > 0 ? `${usePercent.toFixed(0)}% do requisito mínimo` : "Defina o comprimento do cais"}</div>
          </article>
        </section>

        <section className="workspace-grid">
          <article className="panel blueprint-panel">
            <div className="panel-header blueprint-header">
              <div className="panel-title-wrap">
                <div className="section-kicker">VISTA SUPERIOR <span className="mini-live-dot" /> ATUALIZADA EM TEMPO REAL</div>
                <p>Arraste um navio para reposicionar e a ponta do cabo para escolher o cabeço.</p>
              </div>
              <div className="blueprint-controls">
                <label className="clearance-control" htmlFor="clearance-input">
                  <span>Afastamento mínimo</span>
                  <input id="clearance-input" type="number" min="0" step="1" value={scenario.clearance} onChange={(event) => patchScenario({ clearance: Math.max(0, Number(event.target.value)) })} />
                  <span>m</span>
                </label>

                {/* Opção check para os 6 portêineres (P4 a P9) */}
                <label className="flex items-center gap-1.5 px-2.5 py-1 bg-white border border-[#dfe7e9] rounded-md text-xs font-semibold text-[#1e3a47] cursor-pointer hover:bg-[#f6fafa] shadow-xs select-none">
                  <input
                    type="checkbox"
                    checked={scenario.showPortainers ?? true}
                    onChange={(e) => patchScenario({ showPortainers: e.target.checked })}
                    className="w-3.5 h-3.5 accent-[#16869a] rounded"
                  />
                  <span>Portêineres (P4–P9)</span>
                </label>

                <button
                  type="button"
                  onClick={() => setIsPortainerModalOpen(true)}
                  className="button button-quiet text-xs px-2.5 py-1 h-[29px] text-[#16869a] flex items-center gap-1.5 font-semibold"
                  title="Configurar posições e visibilidade individual dos 6 portêineres"
                >
                  <Sliders size={13} />
                  <span>Configurar PTs</span>
                </button>

                <span className="zoom-label" title="Amplia toda a vista proporcionalmente; não altera as medidas ou parâmetros cadastrados.">ZOOM DA VISTA</span>
                <div className="zoom-control" aria-label="Zoom do blueprint">
                  <button type="button" onClick={() => setZoom((value) => Math.max(0.5, Number((value - 0.25).toFixed(2))))} aria-label="Diminuir zoom" disabled={zoom <= 0.5}><ZoomOut size={16} /></button>
                  <label className="visually-hidden" htmlFor="blueprint-zoom">Selecionar ampliação do cais</label>
                  <select id="blueprint-zoom" aria-label="Selecionar ampliação do cais" value={zoom} onChange={(event) => setZoom(Number(event.target.value))}>
                    {Array.from({ length: 15 }, (_, index) => 0.5 + index * 0.25).map((value) => <option key={value} value={value}>{Math.round(value * 100)}%</option>)}
                  </select>
                  <button type="button" onClick={() => setZoom((value) => Math.min(4, Number((value + 0.25).toFixed(2))))} aria-label="Aumentar zoom" disabled={zoom >= 4}><ZoomIn size={16} /></button>
                </div>
              </div>
            </div>

            <div className="blueprint-summary-row">
              <span className={`arrangement-badge ${hasCapacityWarning || hasPositionWarning ? "arrangement-warning" : "arrangement-ok"}`}>
                {hasCapacityWarning || hasPositionWarning ? <AlertTriangle size={13} /> : <CheckCircle2 size={13} />}
                {hasCapacityWarning ? "REQUISITO ULTRAPASSA O CAIS" : hasPositionWarning ? "REVER POSIÇÕES LINEARES" : "SEM ALERTA DE OCUPAÇÃO LINEAR"}
              </span>
              <span className="blueprint-summary-explainer">Zoom proporcional: não altera medidas. Cabeços 309–277 por cor; clique no cabeço para editar ou use botão direito no croqui para adicionar nota.</span>
              <button className="reset-button" type="button" onClick={restoreDemo}>Restaurar demonstração</button>
            </div>

            <BerthBlueprint
              scenario={scenario}
              zoom={zoom}
              selectedVesselId={selectedVesselId}
              onSelectVessel={setSelectedVesselId}
              onMoveVessel={(id, position) => patchVessel(id, { position })}
              onAssignMooringLine={(vesselId, lineId, bollardId) => patchMooringLine(vesselId, lineId, { bollardId })}
              onUpdateBollard={updateBollard}
              onMovePortainer={(id, position) => patchPortainer(id, { position })}
              onPortainerLimitHit={(msg) => setNotice(msg)}
              onAddNote={addCroquiNote}
              onUpdateNote={updateCroquiNote}
              onDeleteNote={deleteCroquiNote}
            />

            <div className="blueprint-legend">
              <span><i className="legend-ship" /> Porta-contêineres</span>
              <span className="inline-flex items-center gap-1.5"><i style={{ display: "inline-block", width: 10, height: 7, background: "#4f6277", border: "1px solid #1e293b", borderRadius: 1 }} /> Carga Geral</span>
              <span className="inline-flex items-center gap-1.5"><i style={{ display: "inline-block", width: 10, height: 7, background: "#fef08a", border: "1px solid #ca8a04", borderRadius: 1 }} /> Petroleiro</span>
              <span className="inline-flex items-center gap-1.5"><i style={{ display: "inline-block", width: 12, height: 8, background: "#4d7c0f", border: "1px solid #1e293b", borderRadius: 2 }} /> PTs (P4–P7)</span>
              <span className="inline-flex items-center gap-1.5"><i style={{ display: "inline-block", width: 12, height: 8, background: "#c2410c", border: "1px solid #1e293b", borderRadius: 2 }} /> PTs (P8–P9)</span>
              <span className="inline-flex items-center gap-1.5"><i style={{ display: "inline-block", width: 11, height: 7, background: "#f8fafc", border: "1.5px solid #b91c1c", borderRadius: 1 }} /> Manifolds químicos</span>
              <span><i className="legend-quay" /> Trecho de cais</span>
              <span><i className="legend-gap" /> Afastamento</span>
              <span className="inline-flex items-center gap-1.5"><i style={{ display: "inline-block", width: 8, height: 12, background: "#3a7ebf", borderRadius: 2 }} /> Duplo</span>
              <span className="inline-flex items-center gap-1.5"><i style={{ display: "inline-block", width: 8, height: 12, background: "#6c757d", borderRadius: 2 }} /> Alto novo</span>
              <span className="inline-flex items-center gap-1.5"><i style={{ display: "inline-block", width: 8, height: 12, background: "#d62828", borderRadius: 2 }} /> Avariado</span>
              <span className="inline-flex items-center gap-1.5"><i style={{ display: "inline-block", width: 8, height: 12, background: "#e67e22", borderRadius: 2 }} /> Baixo antigo</span>
              <span className="inline-flex items-center gap-1.5"><i style={{ display: "inline-block", width: 8, height: 12, background: "#3d4529", borderRadius: 2 }} /> Alto antigo</span>
              <span><i className="legend-line legend-line-lancante" /> Lançante</span>
              <span><i className="legend-line legend-line-spring" /> Spring</span>
              <span><i className="legend-gangway" /> Marcações Proa / Popa</span>
              <span className="drag-hint">Arraste navios, portêineres e pontas amarelas; use ← → no navio ou no cabo selecionado</span>
            </div>
          </article>

          <aside className="panel vessel-panel">
            <div className="panel-header vessel-panel-header">
              <div>
                <div className="section-kicker">FROTA DO CENÁRIO</div>
                <h2>Navios</h2>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  className="button button-quiet text-xs px-2 py-1 h-[29px] text-emerald-700 flex items-center gap-1 font-semibold"
                  type="button"
                  onClick={() => setIsAddVesselModalOpen(true)}
                  title="Consultar chegadas da Praticagem RJ e Navios Salvos"
                >
                  <Radio size={13} className="text-emerald-600" />
                  <span>Praticagem / Salvos</span>
                </button>
                <button className="button button-add" type="button" onClick={() => setIsAddVesselModalOpen(true)}><Plus size={16} /> Adicionar</button>
              </div>
            </div>
            <div className="vessel-list">
              {scenario.vessels.map((vessel) => {
                const selected = selectedVesselId === vessel.id;
                const vesselIssues = issues.filter((issue) => issue.vesselId === vessel.id);
                const resolvedType = normalizeVesselType(vessel.vesselType ?? (vessel as any).type, vessel.name);
                const typeLabel = VESSEL_TYPE_LABELS[resolvedType] || "Contêiner";
                return (
                  <button key={vessel.id} type="button" className={`vessel-list-item ${selected ? "vessel-list-item-selected" : ""}`} onClick={() => setSelectedVesselId(vessel.id)}>
                    <span className="vessel-color-chip" style={{ background: VESSEL_COLORS[vessel.color].fill }} />
                    <span className="vessel-list-copy">
                      <strong>
                        {vessel.name || "Navio sem nome"}
                        {isManuallyConfiguredVessel(vessel) && (
                          <span title="Layout configurado manualmente" className="ml-1 text-xs select-none">🛠️</span>
                        )}
                      </strong>
                      <small>{Math.round(vessel.loa)} m LOA <span>·</span> <span className="font-semibold text-[#16869a]">{typeLabel}</span> <span>·</span> {vesselSectionName(vessel, scenario.segments)}{vessel.service && vessel.service !== "OUTROS" && <span className="ml-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">Serviço: {vessel.service}</span>}</small>
                    </span>
                    {vesselIssues.length > 0 && <span className="list-warning-dot" title={vesselIssues[0].message}><AlertTriangle size={15} /></span>}
                    {vesselIssues.length === 0 && <span className="list-check-dot"><CheckCircle2 size={15} /></span>}
                  </button>
                );
              })}
              {scenario.vessels.length === 0 && <div className="empty-list"><Ship size={23} /><span>Nenhum navio no cenário.</span><button type="button" onClick={() => setIsAddVesselModalOpen(true)}>Adicionar embarcação</button></div>}
            </div>

            {selectedVessel ? (
              <div className="vessel-editor">
                <div className="editor-heading">
                  <div><span className="section-kicker">DADOS DO NAVIO</span><h3>Editar embarcação</h3></div>
                  <button type="button" className="icon-button delete-vessel" title="Remover navio" aria-label="Remover navio" onClick={() => removeVessel(selectedVessel.id)}><Trash2 size={16} /></button>
                </div>
                <label className="field-label" htmlFor="vessel-name">Nome do navio</label>
                <input id="vessel-name" className="text-input" value={selectedVessel.name} onChange={(event) => patchVessel(selectedVessel.id, { name: event.target.value })} placeholder="Ex.: Navio Alvorada" maxLength={54} />

                {selectedVessel.service && selectedVessel.service !== "OUTROS" && (
                  <div className="mb-3 p-2.5 rounded-lg bg-indigo-50/70 border border-indigo-200/90 text-xs flex items-center justify-between">
                    <div>
                      <span className="font-bold text-indigo-900">Serviço: {selectedVessel.service}</span>
                      {selectedVessel.consorcio && <span className="text-[10px] text-indigo-500 block">{selectedVessel.consorcio}</span>}
                    </div>
                    {selectedVessel.operator && (
                      <span className="text-[10px] font-bold text-indigo-700 bg-white px-2 py-0.5 rounded border border-indigo-200">
                        {selectedVessel.operator}
                      </span>
                    )}
                  </div>
                )}

                <div className="field-row">
                  <div>
                    <label className="field-label" htmlFor="vessel-loa">Comprimento · LOA</label>
                    <div className="unit-input"><input id="vessel-loa" type="number" min="1" step="1" value={selectedVessel.loa} onChange={(event) => { const loa = Math.max(1, Number(event.target.value)); patchVessel(selectedVessel.id, { loa, gangwayOffset: Math.min(selectedVessel.gangwayOffset, loa), mooringLines: selectedVessel.mooringLines.map((line) => ({ ...line, shipOffset: normalizeMooringOffset(line.type, loa, line.shipOffset) })) }); }} /><span>m</span></div>
                  </div>
                  <div>
                    <label className="field-label" htmlFor="vessel-beam">Boca</label>
                    <div className="unit-input"><input id="vessel-beam" type="number" min="0" step="0.1" value={selectedVessel.beam} onChange={(event) => patchVessel(selectedVessel.id, { beam: Math.max(0, Number(event.target.value)) })} /><span>m</span></div>
                  </div>
                </div>
                <div className="field-row">
                  <div>
                    <label className="field-label" htmlFor="vessel-draft">Calado</label>
                    <div className="unit-input"><input id="vessel-draft" type="number" min="0" step="0.1" value={selectedVessel.draft} onChange={(event) => patchVessel(selectedVessel.id, { draft: Math.max(0, Number(event.target.value)) })} /><span>m</span></div>
                  </div>
                  <div>
                    <label className="field-label" htmlFor="vessel-position">Posição inicial</label>
                    <div className="unit-input"><input id="vessel-position" type="number" step="1" value={selectedVessel.position} onChange={(event) => patchVessel(selectedVessel.id, { position: Number(event.target.value) })} /><span>m</span></div>
                  </div>
                </div>
                <div className="position-context"><Anchor size={13} /> Medida desde o início do cais · {vesselSectionName(selectedVessel, scenario.segments)}</div>

                <div className="field-row">
                  <div className="berthing-side-field">
                    <label className="field-label" htmlFor="vessel-berthing-side">Lado de atracação</label>
                    <select id="vessel-berthing-side" className="side-select" value={selectedVessel.berthingSide} onChange={(event) => patchVessel(selectedVessel.id, { berthingSide: event.target.value as BerthingSide })}>
                      <option value="bombordo">Bombordo</option>
                      <option value="boreste">Boreste</option>
                    </select>
                  </div>
                  <div>
                    <label className="field-label" htmlFor="vessel-type-select">Tipo de embarcação</label>
                    <select
                      id="vessel-type-select"
                      className="side-select"
                      value={normalizeVesselType(selectedVessel.vesselType ?? (selectedVessel as any).type, selectedVessel.name)}
                      onChange={(event) => patchVessel(selectedVessel.id, { vesselType: event.target.value as VesselType })}
                    >
                      <option value="container">Porta-Contêineres</option>
                      <option value="chemical-tanker">Navio Tanque Químico</option>
                      <option value="product-tanker">Petroleiro de Produtos</option>
                      <option value="tanker">Petroleiro / Químico (Geral)</option>
                      <option value="general-cargo">Carga Geral / Graneleiro</option>
                      <option value="offshore">Apoio Offshore (PSV / AHTS / Supply)</option>
                      <option value="diving-support">Apoio a Mergulho (Diving Support Vessel - DSV)</option>
                      <option value="research-survey">Pesquisa / Hidrográfico</option>
                    </select>
                  </div>
                </div>
                {normalizeVesselType(selectedVessel.vesselType ?? (selectedVessel as any).type, selectedVessel.name) === "container" && (() => {
                  const autoPattern = !isManuallyConfiguredVessel(selectedVessel) ? resolveAutoVesselLayoutPattern(selectedVessel) : null;
                  return (
                  <>
                    <div className="field-row" style={{ gridTemplateColumns: "1fr 1fr 1fr" }}>
                      <div>
                        <label className="field-label" htmlFor="vessel-bay-count">Bays</label>
                        <div className="unit-input">
                          <input
                            id="vessel-bay-count"
                            type="number"
                            min="1"
                            max={MAX_BAY_COUNT}
                            step="1"
                            inputMode="numeric"
                            placeholder={autoPattern ? String(autoPattern.bayCount) : `1–${MAX_BAY_COUNT}`}
                            value={selectedVessel.bayCount ?? selectedVessel.bays ?? selectedVessel.maxBayNumber ?? ""}
                            onChange={(event) => {
                              const bayCount = event.target.value === "" ? undefined : normalizeBayCount(event.target.value);
                              patchVessel(selectedVessel.id, { bayCount, bays: bayCount });
                              scheduleContainerLayoutCatalogSave(selectedVessel, bayCount, selectedVessel.rowCount ?? selectedVessel.rows, selectedVessel.tierCount ?? selectedVessel.tiers);
                            }}
                          />
                          <span>Bay</span>
                        </div>
                      </div>
                      <div>
                        <label className="field-label" htmlFor="vessel-row-count">Rows</label>
                        <div className="unit-input">
                          <input
                            id="vessel-row-count"
                            type="number"
                            min="1"
                            max={MAX_ROW_COUNT}
                            step="1"
                            inputMode="numeric"
                            placeholder={autoPattern ? String(autoPattern.rowCount) : `1–${MAX_ROW_COUNT}`}
                            value={selectedVessel.rowCount ?? selectedVessel.rows ?? ""}
                            onChange={(event) => {
                              const rowCount = event.target.value === "" ? undefined : normalizeRowCount(event.target.value);
                              patchVessel(selectedVessel.id, { rowCount, rows: rowCount });
                              scheduleContainerLayoutCatalogSave(selectedVessel, selectedVessel.bayCount ?? selectedVessel.bays, rowCount, selectedVessel.tierCount ?? selectedVessel.tiers);
                            }}
                          />
                          <span>Row</span>
                        </div>
                      </div>
                      <div>
                        <label className="field-label" htmlFor="vessel-tier-count">Tiers Convés</label>
                        <div className="unit-input">
                          <input
                            id="vessel-tier-count"
                            type="number"
                            min="1"
                            max={MAX_TIER_COUNT}
                            step="1"
                            inputMode="numeric"
                            placeholder={autoPattern ? String(autoPattern.tierCount) : `1–${MAX_TIER_COUNT}`}
                            value={selectedVessel.tierCount ?? selectedVessel.tiers ?? ""}
                            onChange={(event) => {
                              const tierCount = event.target.value === "" ? undefined : normalizeTierCount(event.target.value);
                              patchVessel(selectedVessel.id, { tierCount, tiers: tierCount });
                              scheduleContainerLayoutCatalogSave(selectedVessel, selectedVessel.bayCount ?? selectedVessel.bays, selectedVessel.rowCount ?? selectedVessel.rows, tierCount);
                            }}
                          />
                          <span>Tier</span>
                        </div>
                      </div>
                    </div>
                  </>
                  );
                })()}

                {/* Foto da Embarcação (Exibida para QUALQUER tipo de navio: Carga Geral / BBC, Porta-Contêineres, Petroleiro, etc.) */}
                {(() => {
                  const cleanName = selectedVessel.name.trim().toUpperCase();
                  const vesselSlug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
                  const inCat = catalogVessels.find((c) => c.name.trim().toUpperCase() === cleanName);
                  const effectiveImageUrl = selectedVessel.imageUrl || inCat?.imageUrl || (cleanName.startsWith("BBC") && !inCat ? "/vessels/bbc_amber.jpg" : `/vessels/${vesselSlug}.jpg`);
                  const effectiveMtUrl = selectedVessel.marineTrafficUrl || inCat?.marineTrafficUrl || (inCat?.imo ? `https://www.marinetraffic.com/en/ais/details/ships/imo:${inCat.imo}` : `https://www.marinetraffic.com/en/ais/index/ships/all/keyword:${encodeURIComponent(selectedVessel.name)}`);
                  const hasImage = Boolean(effectiveImageUrl && !failedImages[effectiveImageUrl]);

                  if (!hasImage) return null;

                  return (
                    <div className="mt-3 pt-3 border-t border-[#edf1f2]">
                      <a
                        href={effectiveMtUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block rounded-xl overflow-hidden border border-slate-200 shadow-xs bg-slate-900 group cursor-pointer"
                        title={`Ver ${selectedVessel.name} no MarineTraffic`}
                      >
                        <img
                          src={getAssetUrl(effectiveImageUrl)}
                          alt={selectedVessel.name}
                          onError={() => setFailedImages((prev) => ({ ...prev, [effectiveImageUrl]: true }))}
                          className="w-full h-44 object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                      </a>
                    </div>
                  );
                })()}

                {/* Layout da Superestrutura (Posição do Passadiço & Chaminé - colocado abaixo da imagem) */}
                {normalizeVesselType(selectedVessel.vesselType ?? (selectedVessel as any).type, selectedVessel.name) === "container" && (() => {
                  const autoPattern = !isManuallyConfiguredVessel(selectedVessel) ? resolveAutoVesselLayoutPattern(selectedVessel) : null;
                  const resolvedSuper = resolveVesselSuperstructure(selectedVessel);
                  const activeBridgePosition = selectedVessel.bridgePosition ?? resolvedSuper.bridgePosition;
                  const activeSeparateFunnel = selectedVessel.separateFunnel ?? resolvedSuper.separateFunnel;
                  return (
                  <div className="mt-3 pt-3 border-t border-[#edf1f2] space-y-2.5">
                    {autoPattern && (
                      <div className="rounded-md bg-sky-50 border border-sky-200 px-2.5 py-1.5 text-[11px] text-sky-900">
                        <span className="font-semibold">Padrão automático estimado:</span> {autoPattern.patternLabel} · {autoPattern.bayCount} bays, {autoPattern.rowCount} rows
                        {autoPattern.bridgePosition === "all-aft"
                          ? ", casaria na popa"
                          : `, passadiço bay ${autoPattern.bridgeBay}${autoPattern.separateFunnel ? `, chaminé bay ${autoPattern.funnelBay}` : ""}`}
                      </div>
                    )}
                    <div>
                      <label className="field-label" htmlFor="vessel-bridge-position">Posição do Passadiço</label>
                      <select
                        id="vessel-bridge-position"
                        className="side-select"
                        value={activeBridgePosition}
                        onChange={(event) => {
                          const bridgePosition = event.target.value as "all-aft" | "between-bays";
                          patchVessel(selectedVessel.id, { bridgePosition, isManualLayout: true });
                          scheduleContainerLayoutCatalogSave(selectedVessel, undefined, undefined, { bridgePosition, isManualLayout: true });
                        }}
                      >
                        <option value="all-aft">Na Popa Extrema (All Aft - Ex: CMA CGM Veracruz)</option>
                        <option value="between-bays">Entre as Bays (Meio / Ilha de comando)</option>
                      </select>
                    </div>

                    {activeBridgePosition === "between-bays" && (
                      <div className="space-y-2.5 bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                        <div>
                          <label className="field-label" htmlFor="vessel-bridge-bay">Bay do Passadiço (onde morre a bay)</label>
                          <div className="unit-input">
                            <input
                              id="vessel-bridge-bay"
                              type="number"
                              min="1"
                              max={MAX_BAY_COUNT}
                              step="1"
                              placeholder={String(resolvedSuper.bridgeBay ?? 34)}
                              value={selectedVessel.bridgeBay !== undefined && selectedVessel.bridgeBay !== null ? selectedVessel.bridgeBay : ""}
                              onChange={(event) => {
                                const raw = event.target.value;
                                const bridgeBay = raw === "" ? undefined : Math.max(1, Math.min(MAX_BAY_COUNT, Number(raw)));
                                patchVessel(selectedVessel.id, {
                                  bridgePosition: "between-bays",
                                  bridgeBay,
                                  bridgeBayStart: bridgeBay,
                                  bridgeBayEnd: bridgeBay,
                                  isManualLayout: true,
                                });
                                scheduleContainerLayoutCatalogSave(selectedVessel, undefined, undefined, {
                                  bridgePosition: "between-bays",
                                  bridgeBay,
                                  bridgeBayStart: bridgeBay,
                                  bridgeBayEnd: bridgeBay,
                                  isManualLayout: true,
                                });
                              }}
                            />
                            <span>Bay</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 pt-1">
                          <input
                            id="vessel-separate-funnel"
                            type="checkbox"
                            className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                            checked={Boolean(activeSeparateFunnel)}
                            onChange={(event) => {
                              const separateFunnel = event.target.checked;
                              patchVessel(selectedVessel.id, { bridgePosition: "between-bays", separateFunnel, isManualLayout: true });
                              scheduleContainerLayoutCatalogSave(selectedVessel, undefined, undefined, { bridgePosition: "between-bays", separateFunnel, isManualLayout: true });
                            }}
                          />
                          <label htmlFor="vessel-separate-funnel" className="text-xs font-semibold text-[#2d4b58] cursor-pointer">
                            Chaminé separada do passadiço (Duas Ilhas)
                          </label>
                        </div>

                        {activeSeparateFunnel && (
                          <div>
                            <label className="field-label" htmlFor="vessel-funnel-bay">Bay da Chaminé (onde morre a bay)</label>
                            <div className="unit-input">
                              <input
                                id="vessel-funnel-bay"
                                type="number"
                                min="1"
                                max={MAX_BAY_COUNT}
                                step="1"
                                placeholder={String(resolvedSuper.funnelBay ?? 54)}
                                value={selectedVessel.funnelBay !== undefined && selectedVessel.funnelBay !== null ? selectedVessel.funnelBay : ""}
                                onChange={(event) => {
                                  const raw = event.target.value;
                                  const funnelBay = raw === "" ? undefined : Math.max(1, Math.min(MAX_BAY_COUNT, Number(raw)));
                                  patchVessel(selectedVessel.id, {
                                    bridgePosition: "between-bays",
                                    separateFunnel: true,
                                    funnelBay,
                                    funnelBayStart: funnelBay,
                                    funnelBayEnd: funnelBay,
                                    isManualLayout: true,
                                  });
                                  scheduleContainerLayoutCatalogSave(selectedVessel, undefined, undefined, {
                                    bridgePosition: "between-bays",
                                    separateFunnel: true,
                                    funnelBay,
                                    funnelBayStart: funnelBay,
                                    funnelBayEnd: funnelBay,
                                    isManualLayout: true,
                                  });
                                }}
                              />
                              <span>Bay</span>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  );
                })()}

                <div className="field-row gangway-field-row">
                  <div>
                    <span className="field-label">Estação da Popa (Seta Roxa)</span>
                    <div className="gangway-station" style={{ borderColor: "#d5ceed", background: "#f5f3fa" }}><strong style={{ color: "#5a4b8a" }}>{metres(selectedVessel.berthingSide === "bombordo" ? selectedVessel.position + selectedVessel.loa : selectedVessel.position)}</strong></div>
                  </div>
                  <div>
                    <span className="field-label">Estação da Proa (Seta Roxa)</span>
                    <div className="gangway-station" style={{ borderColor: "#d5ceed", background: "#f5f3fa" }}><strong style={{ color: "#5a4b8a" }}>{metres(selectedVessel.berthingSide === "bombordo" ? selectedVessel.position : selectedVessel.position + selectedVessel.loa)}</strong></div>
                  </div>
                </div>
                <p className="form-hint">As setas roxas marcam o bico da proa e o espelho da popa da embarcação projetados sobre o cais.</p>

                <section className="mooring-editor" aria-label="Amarrações do navio">
                  <div className="mooring-editor-heading">
                    <div><span className="section-kicker">CONEXÕES VISUAIS</span><h4>Cabos de amarração</h4></div>
                    {selectedVessel.mooringLines.length === 0 && (
                      <button
                        className="button button-add mooring-add-button"
                        type="button"
                        title="Adicionar configuração padrão de amarração (Spring + Lançante)"
                        onClick={() => addMooringKit(selectedVessel.id)}
                      >
                        <Sparkles size={14} /> Inserir cabos
                      </button>
                    )}
                  </div>
                  {selectedVessel.mooringLines.length === 0 ? (
                    <div className="mooring-empty">
                      Nenhum cabo inserido para este navio. Clique no botão acima para adicionar a amarração.
                    </div>
                  ) : (
                    <div className="mooring-kit-card">
                      <div className="mooring-kit-header">
                        <div className="mooring-kit-title-group">
                          <h5 className="mooring-kit-title">Cabo spring + lançante</h5>
                        </div>
                        <button
                          type="button"
                          className="mooring-kit-delete"
                          title="Excluir amarrações deste navio"
                          onClick={() => removeMooringKit(selectedVessel.id)}
                        >
                          <Trash2 size={13} /> Excluir
                        </button>
                      </div>

                      <div className="mooring-kit-lines">
                        {selectedVessel.mooringLines.map((line) => {
                          const connectedBollard = scenario.bollards.find((bollard) => bollard.id === line.bollardId);
                          const isConfigured = connectedBollard !== undefined && connectedBollard.position !== null && connectedBollard.position <= total;
                          return (
                            <div className="mooring-kit-line-row" key={line.id}>
                              <div className="mooring-line-meta">
                                <span className={`mooring-line-dot ${isConfigured ? "mooring-dot-connected" : ""}`} />
                                <span className="mooring-line-name">{MOORING_LINE_LABELS[line.type]}</span>
                                <span className="mooring-line-location">
                                  {line.type === "lancante-popa" && "Popa (centro)"}
                                  {line.type === "spring-popa" && "Popa (costado)"}
                                  {line.type === "spring-proa" && "Proa (costado)"}
                                  {line.type === "lancante-proa" && "Proa (bico)"}
                                </span>
                              </div>
                              <div className="mooring-line-bollard-select">
                                <select
                                  id={`line-bollard-${line.id}`}
                                  className="mooring-select"
                                  value={line.bollardId ?? ""}
                                  onChange={(event) => patchMooringLine(selectedVessel.id, line.id, { bollardId: event.target.value || null })}
                                >
                                  <option value="">Selecionar cabeço…</option>
                                  {scenario.bollards.map((bollard) => (
                                    <option key={bollard.id} value={bollard.id}>
                                      Cabeço {bollard.id}{bollard.position === null ? " · sem pos" : bollard.position > total ? " · fora" : ` · ${metres(bollard.position)}`}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      <p className="form-hint" style={{ marginTop: "7px", marginBottom: "0" }}>
                        Cabos fixados nos 4 pontos estruturais. Selecione os cabeços acima ou arraste as pontas amarelas no blueprint.
                      </p>
                    </div>
                  )}
                </section>

                <label className="field-label color-field-label">Identificação visual</label>
                <div className="color-choices" role="radiogroup" aria-label="Cor de identificação do navio">
                  {(Object.entries(VESSEL_COLORS) as [VesselColor, typeof VESSEL_COLORS.blue][]).map(([key, color]) => (
                    <button key={key} type="button" role="radio" aria-checked={selectedVessel.color === key} aria-label={color.label} title={color.label} className={`color-choice ${selectedVessel.color === key ? "color-choice-selected" : ""}`} style={{ background: color.fill }} onClick={() => patchVessel(selectedVessel.id, { color: key })} />
                  ))}
                </div>

                {issues.filter((issue) => issue.vesselId === selectedVessel.id).map((issue, index) => (
                  <div key={`${issue.kind}-${index}`} className="vessel-inline-warning"><AlertTriangle size={14} /> {issue.message}</div>
                ))}
                {issues.every((issue) => issue.vesselId !== selectedVessel.id) && <div className="vessel-inline-info"><Info size={14} /> Boca e calado são exibidos, mas não validados neste protótipo.</div>}
              </div>
            ) : (
              <div className="editor-placeholder"><CircleHelp size={20} /><p>Selecione um navio no blueprint ou adicione uma embarcação para editar seus dados.</p></div>
            )}
          </aside>
        </section>





        <section className="calculation-note">
          <div className="calculation-note-icon"><Info size={17} /></div>
          <p><strong>* Leitura do requisito mínimo:</strong> soma dos LOAs mais o afastamento configurado nas duas bordas do cais e entre navios. Cabeços, cabos e escada são mostrados a partir das posições inseridas; o app não calcula tensão, ângulo admissível, capacidade dos cabeços, passarela segura ou autoriza a operação. <a href={getAssetUrl("arquitetura-e-limites.md")} target="_blank" rel="noreferrer">Consulte arquitetura, premissas e limites.</a></p>
        </section>

        <footer className="page-footer" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px", padding: "14px 0", borderTop: "1px solid #e2e8ea", marginTop: "24px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontWeight: 600, color: "#48626c" }}>
              <span className="footer-dot" /> Modo operacional
            </span>
            <span style={{ color: "#94a3a8" }}>•</span>
            <span style={{ color: "#64748b" }}>Simulador de atracação portuária</span>
            <span style={{ color: "#94a3a8" }}>•</span>
            <button
              type="button"
              onClick={() => setIsReleaseNotesOpen(true)}
              style={{
                background: "transparent",
                border: 0,
                padding: 0,
                color: "#0284c7",
                fontWeight: 600,
                fontSize: "11px",
                cursor: "pointer",
              }}
            >
              Nota de atualização
            </button>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "14px", flexWrap: "wrap" }}>
            <span style={{ color: "#475569", fontWeight: 500, fontSize: "11px" }}>
              Desenvolvido por <strong style={{ color: "#16869a", fontWeight: 700 }}>Dalmo dos Santos Cabral</strong>
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <a
                href="https://www.linkedin.com/in/dalmo-cabral-062374131/"
                target="_blank"
                rel="noopener noreferrer"
                title="LinkedIn de Dalmo dos Santos Cabral"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "5px",
                  padding: "4px 9px",
                  borderRadius: "6px",
                  backgroundColor: "#0a66c2",
                  color: "#ffffff",
                  fontSize: "11px",
                  fontWeight: 600,
                  textDecoration: "none",
                  transition: "opacity 0.2s",
                }}
                onMouseEnter={(e) => (e.currentTarget.style.opacity = "0.85")}
                onMouseLeave={(e) => (e.currentTarget.style.opacity = "1")}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M19 0h-14c-2.761 0-5 2.239-5 5v14c0 2.761 2.239 5 5 5h14c2.762 0 5-2.239 5-5v-14c0-2.761-2.238-5-5-5zm-11 19h-3v-11h3v11zm-1.5-12.268c-.966 0-1.75-.79-1.75-1.764s.784-1.764 1.75-1.764 1.75.79 1.75 1.764-.783 1.764-1.75 1.764zm13.5 12.268h-3v-5.604c0-3.368-4-3.113-4 0v5.604h-3v-11h3v1.765c1.396-2.586 7-2.777 7 2.476v6.759z"/>
                </svg>
                LinkedIn
              </a>
              <a
                href="https://github.com/Dalmocabral"
                target="_blank"
                rel="noopener noreferrer"
                title="GitHub de Dalmo dos Santos Cabral"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "5px",
                  padding: "4px 9px",
                  borderRadius: "6px",
                  backgroundColor: "#24292f",
                  color: "#ffffff",
                  fontSize: "11px",
                  fontWeight: 600,
                  textDecoration: "none",
                  transition: "opacity 0.2s",
                }}
                onMouseEnter={(e) => (e.currentTarget.style.opacity = "0.85")}
                onMouseLeave={(e) => (e.currentTarget.style.opacity = "1")}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                  <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"/>
                </svg>
                GitHub
              </a>
            </div>
          </div>
        </footer>
        <div className="live-notice" aria-live="polite">{notice}</div>

        <AddVesselModal
          open={isAddVesselModalOpen}
          onOpenChange={setIsAddVesselModalOpen}
          onAddVessel={(vessel, noticeMsg) => {
            setScenario((current) => ({
              ...current,
              vessels: [...current.vessels, vessel],
            }));
            setSelectedVesselId(vessel.id);
            if (noticeMsg) {
              setNotice(noticeMsg);
            }
          }}
          currentVessels={scenario.vessels}
          quayClearance={scenario.clearance}
        />

        {/* Modal de Configuração dos Portêineres (P4 a P9) */}
        <Dialog open={isPortainerModalOpen} onOpenChange={setIsPortainerModalOpen}>
          <DialogContent className="sm:max-w-3xl max-h-[92vh] flex flex-col p-6 bg-white border border-[#d8e1e4] rounded-xl shadow-2xl">
            <DialogHeader>
              <div className="section-kicker">INFRAESTRUTURA DE CARGA</div>
              <DialogTitle className="text-lg font-bold text-[#102d40] flex items-center justify-between">
                <span>Portêineres STS ZPMC do Terminal (P4 a P9)</span>
                <span className="text-xs font-mono font-bold bg-[#e0f2fe] text-[#0369a1] px-2.5 py-1 rounded-full border border-[#bae6fd]">
                  6 Guindastes ZPMC (P8 e P9 Super Post-Panamax)
                </span>
              </DialogTitle>
              <DialogDescription className="text-xs text-[#64748b]">
                Gerenciamento operacional e dimensional dos 6 guindastes de contêineres STS (Ship-to-Shore) ZPMC do cais.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 pt-2 overflow-y-auto pr-1">
              {/* Barra superior com interruptor geral e ações rápidas */}
              <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-[#f8fafc] border border-[#e2e8f0] rounded-lg">
                <label className="flex items-center gap-2 text-xs font-bold text-[#0f172a] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={scenario.showPortainers ?? true}
                    onChange={(e) => patchScenario({ showPortainers: e.target.checked })}
                    className="w-4 h-4 accent-[#16869a] rounded"
                  />
                  <span>Exibir portêineres no blueprint</span>
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={alignPortainersToMidship}
                    className="button button-primary text-xs px-2.5 py-1 h-[30px] flex items-center gap-1.5 shadow-xs"
                    title="Posicionar portêineres a meia-nau das embarcações conforme instrução operacional do terminal"
                  >
                    <Sparkles size={13} />
                    <span>Meia-nau dos navios</span>
                  </button>

                  <button
                    type="button"
                    onClick={resetPortainers}
                    className="button button-quiet text-xs px-2.5 py-1 h-[30px] text-[#64748b] flex items-center gap-1.5 hover:text-[#0f172a]"
                    title="Restaurar posições originais dos 6 portêineres"
                  >
                    <RotateCcw size={13} />
                    <span>Redefinir</span>
                  </button>
                </div>
              </div>

              {/* Lista dos 6 Portêineres */}
              <div className="space-y-3">
                {(scenario.portainers ?? DEFAULT_PORTAINERS).map((pt) => {
                  const ptLimits = getPortainerOperationalLimits(scenario.bollards)[pt.id];
                  const section = scenario.segments.length > 0
                    ? (() => {
                        let cur = 0;
                        for (const seg of scenario.segments) {
                          if (pt.position >= cur && pt.position <= cur + seg.length) {
                            return seg.name;
                          }
                          cur += seg.length;
                        }
                        return "Fora do cais";
                      })()
                    : "Cais";

                  const overVessel = scenario.vessels.find(
                    (v) => pt.position >= v.position && pt.position <= v.position + v.loa
                  );

                  const isSuper = pt.id === "P8" || pt.id === "P9" || pt.category === "super-post-panamax";
                  const defaultOutreach = isSuper ? 65 : 60;
                  const defaultHeight = isSuper ? 48 : 44;
                  const outreach = pt.boomOutreach ?? defaultOutreach;
                  const height = pt.boomHeight ?? defaultHeight;

                  return (
                    <div
                      key={pt.id}
                      className={`p-3 rounded-lg border transition-all space-y-2.5 ${
                        pt.enabled
                          ? "bg-white border-[#cbd5e1] hover:border-[#94a3b8] shadow-xs"
                          : "bg-[#f8fafc] border-[#e2e8f0] opacity-65"
                      }`}
                    >
                      {/* Linha 1: Identificação, Fabricante, Categoria e Limites */}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#f1f5f9] pb-2">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <input
                            type="checkbox"
                            checked={pt.enabled}
                            onChange={(e) => patchPortainer(pt.id, { enabled: e.target.checked })}
                            className="w-4 h-4 accent-[#16869a] rounded cursor-pointer"
                            title={`Ativar ou ocultar ${pt.name}`}
                          />
                          <span
                            className="w-9 h-6 rounded flex items-center justify-center text-white text-[11px] font-black font-mono shadow-xs shrink-0"
                            style={{ background: pt.badgeColor }}
                          >
                            {pt.name}
                          </span>
                          <span className="text-xs font-bold text-[#0f172a]">Portêiner {pt.name}</span>

                          {/* Fabricante e Categoria ZPMC */}
                          {isSuper ? (
                            <span className="text-[10px] font-extrabold text-[#be123c] bg-[#ffe4e6] border border-[#fecdd3] px-2 py-0.5 rounded-full flex items-center gap-1 shadow-xs">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#be123c]"></span>
                              ZPMC · Super Post-Panamax
                            </span>
                          ) : (
                            <span className="text-[10px] font-semibold text-[#1e293b] bg-[#f1f5f9] border border-[#cbd5e1] px-2 py-0.5 rounded-full flex items-center gap-1">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#64748b]"></span>
                              ZPMC · Post-Panamax
                            </span>
                          )}

                          <span className="text-[11px] text-[#64748b] font-medium">· {section}</span>
                        </div>

                        {/* Limites Operacionais de Deslocamento */}
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {ptLimits?.min !== undefined && (
                            <span className="text-[10px] font-bold text-[#7e22ce] bg-[#f3e8ff] px-2 py-0.5 rounded border border-[#d8b4fe] whitespace-nowrap">
                              Limite mín: {ptLimits.minLabel ?? `${ptLimits.min} m`}
                            </span>
                          )}
                          {ptLimits?.max !== undefined && (
                            <span className="text-[10px] font-bold text-[#1d4ed8] bg-[#dbeafe] px-2 py-0.5 rounded border border-[#93c5fd] whitespace-nowrap">
                              Limite máx: {ptLimits.maxLabel ?? `${ptLimits.max} m`}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Linha 2: Inputs Operacionais e Cobertura da Boca */}
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                        {/* Inputs à esquerda */}
                        <div className="md:col-span-7 flex flex-wrap items-center gap-3">
                          {/* Posição no cais */}
                          <div className="flex items-center gap-1.5">
                            <label className="text-[11px] text-[#475569] font-semibold whitespace-nowrap" title="Posição do pórtico ao longo do cais">
                              Estação:
                            </label>
                            <div className="flex items-center">
                              <input
                                type="number"
                                step="0.5"
                                min={ptLimits?.min ?? 0}
                                max={ptLimits?.max ?? total}
                                value={pt.position}
                                onChange={(e) => patchPortainer(pt.id, { position: Math.max(0, Number(e.target.value)) })}
                                className="w-16 h-7 px-2 border border-[#cbd5e1] rounded-l-md text-xs font-mono font-bold text-[#0f172a] focus:outline-none focus:border-[#16869a]"
                              />
                              <span className="h-7 px-1.5 bg-[#f1f5f9] border border-l-0 border-[#cbd5e1] rounded-r-md text-[10px] font-bold text-[#64748b] flex items-center">
                                m
                              </span>
                            </div>
                          </div>

                          {/* Alcance da Lança (Outreach Mar) */}
                          <div className="flex items-center gap-1.5">
                            <label className="text-[11px] text-[#475569] font-semibold whitespace-nowrap" title="Alcance útil da lança sobre o mar medido do trilho marítimo até a ponta (ISO/STS)">
                              Lança:
                            </label>
                            <div className="flex items-center">
                              <input
                                type="number"
                                step="1"
                                min="30"
                                max="85"
                                value={outreach}
                                onChange={(e) => patchPortainer(pt.id, { boomOutreach: Math.max(25, Number(e.target.value) || defaultOutreach) })}
                                className="w-14 h-7 px-2 border border-[#cbd5e1] rounded-l-md text-xs font-mono font-bold text-[#0f172a] focus:outline-none focus:border-[#16869a]"
                              />
                              <span className="h-7 px-1.5 bg-[#f1f5f9] border border-l-0 border-[#cbd5e1] rounded-r-md text-[10px] font-bold text-[#64748b] flex items-center">
                                m
                              </span>
                            </div>
                          </div>

                          {/* Altura sob a lança (Clearance) */}
                          <div className="flex items-center gap-1.5">
                            <label className="text-[11px] text-[#475569] font-semibold whitespace-nowrap" title="Altura livre da viga inferior da lança acima do trilho do cais">
                              Altura:
                            </label>
                            <div className="flex items-center">
                              <input
                                type="number"
                                step="1"
                                min="20"
                                max="75"
                                value={height}
                                onChange={(e) => patchPortainer(pt.id, { boomHeight: Math.max(15, Number(e.target.value) || defaultHeight) })}
                                className="w-14 h-7 px-2 border border-[#cbd5e1] rounded-l-md text-xs font-mono font-bold text-[#0f172a] focus:outline-none focus:border-[#16869a]"
                              />
                              <span className="h-7 px-1.5 bg-[#f1f5f9] border border-l-0 border-[#cbd5e1] rounded-r-md text-[10px] font-bold text-[#64748b] flex items-center">
                                m
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Status da Embarcação e Cobertura da Boca à direita */}
                        <div className="md:col-span-5 flex flex-col justify-center min-w-0">
                          {overVessel ? (
                            (() => {
                              const reachOverShip = outreach - 4;
                              const diff = reachOverShip - overVessel.beam;
                              const coversAll = diff >= 0;
                              return (
                                <div className="bg-[#f0f9ff] border border-[#bae6fd] rounded-md px-2.5 py-1.5 space-y-1">
                                  <div className="text-[11px] font-bold text-[#0369a1] truncate flex items-center gap-1">
                                    <span>🚢 {overVessel.name}</span>
                                    <span className="text-[#64748b] font-medium text-[10px]">(Boca: {overVessel.beam} m)</span>
                                  </div>
                                  <div>
                                    {coversAll ? (
                                      <span className="inline-flex items-center text-[10px] font-bold text-emerald-800 bg-emerald-100/90 px-1.5 py-0.5 rounded border border-emerald-300">
                                        ✓ Cobre 100% da boca (+{diff.toFixed(1)} m de margem)
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center text-[10px] font-bold text-amber-900 bg-amber-100/95 px-1.5 py-0.5 rounded border border-amber-300">
                                        ⚠ Lança curta: faltam {Math.abs(diff).toFixed(1)} m na boca
                                      </span>
                                    )}
                                  </div>
                                </div>
                              );
                            })()
                          ) : (
                            <div className="text-[11px] text-[#94a3b8] italic px-1">
                              Sem navio sob a lança no momento
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="p-2.5 bg-[#f0f9ff] border border-[#bae6fd] rounded-md text-[11px] text-[#0369a1] space-y-1">
                <div>
                  <strong>📐 Padrão de Medição Técnica (Norma ISO 4301 / FEM):</strong>
                </div>
                <div className="text-[10.5px] leading-relaxed text-[#0c4a6e]">
                  • <strong>Fabricante & Tipologia:</strong> Todos os 6 portêineres são do fabricante <strong>ZPMC</strong>, sendo <strong>P8 e P9 do tipo Super Post-Panamax</strong> (lança estendida de 65m para navios com até 22–24 fileiras de contêineres).<br />
                  • <strong>Alcance da Lança (Waterside Outreach):</strong> Medido a partir do <strong>eixo do trilho marítimo</strong> até a extremidade frontal sobre a água. Descontando a distância cais-costado (~4 m), você confere se a lança cobre todas as fileiras (rows) do navio.<br />
                  • <strong>Altura sob a Lança (Lift Height / Clearance):</strong> Medida da cota do <strong>topo do trilho do cais</strong> até a face inferior da lança.
                </div>
              </div>

              <div className="p-2.5 bg-[#fefce8] border border-[#fef08a] rounded-md text-[11px] text-[#854d0e] flex items-start gap-2">
                <Info size={15} className="shrink-0 mt-0.5" />
                <span>
                  <strong>Limites Operacionais:</strong> o <strong>P5</strong> não pode ultrapassar o ponto médio entre os cabeços <strong>297 e 296</strong>. O <strong>P6</strong> não pode ultrapassar o ponto médio entre os cabeços <strong>291 e 290</strong>. Se tentar ultrapassar, o portêiner trava imediatamente e exibe o alerta.
                </span>
              </div>

              <div className="flex justify-end pt-2 border-t border-[#edf1f2]">
                <button
                  type="button"
                  className="button button-primary"
                  onClick={() => setIsPortainerModalOpen(false)}
                >
                  Concluir
                </button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Modal de Vista Operacional da Atracação 2D */}
        <BerthViewModal
          isOpen={isBerthViewModalOpen}
          onClose={() => setIsBerthViewModalOpen(false)}
          scenario={scenario}
          selectedVesselId={selectedVesselId}
          onSelectVessel={setSelectedVesselId}
          onMoveVessel={(id, position) => patchVessel(id, { position })}
          onAssignMooringLine={(vesselId, lineId, bollardId) => patchMooringLine(vesselId, lineId, { bollardId })}
          onUpdateBollard={updateBollard}
          onMovePortainer={(id, position) => patchPortainer(id, { position })}
          onPortainerLimitHit={(msg) => setNotice(msg)}
        />

        {/* Modal de Visualização 3D Interativa */}
        <Berth3DModal
          isOpen={isBerth3DModalOpen}
          onClose={() => setIsBerth3DModalOpen(false)}
          scenario={scenario}
        />

        {/* Modal Secreto de Integridade e Autoria Digital */}
        <SystemIntegrityModal
          isOpen={isSystemIntegrityModalOpen}
          onClose={() => setIsSystemIntegrityModalOpen(false)}
        />

        {/* Modais de Persistência Compartilhada (Supabase) */}
        <SavePlanModal
          open={isSavePlanModalOpen}
          onOpenChange={setIsSavePlanModalOpen}
          scenario={scenario}
          onSaved={(plan) => {
            setNotice(
              plan.storage_source === "supabase"
                ? `Planejamento "${plan.plan_name}" salvo na nuvem.`
                : `Planejamento "${plan.plan_name}" salvo localmente neste navegador.`
            );
          }}
        />

        <LoadPlanModal
          open={isLoadPlanModalOpen}
          onOpenChange={setIsLoadPlanModalOpen}
          onLoadPlan={(plan) => {
            setScenario(plan.scenario);
            setSelectedVesselId(plan.scenario.vessels[0]?.id ?? null);
            setNotice(`Planejamento "${plan.plan_name}" carregado (criado por ${plan.created_by}).`);
          }}
        />

        {/* Modal de Nota de Atualização (exibido automaticamente 1x por versão) */}
        <ReleaseNotesModal
          open={isReleaseNotesOpen}
          onClose={() => setIsReleaseNotesOpen(false)}
        />
      </main>
    </div>
  );
}
