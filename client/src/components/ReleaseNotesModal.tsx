import { useState } from "react";
import { Cloud, FolderOpen, Save, Sparkles, StickyNote, X, ZoomIn } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getAssetUrl } from "@/lib/berth-model";

// Altere este identificador sempre que uma nova implementação relevante for publicada
export const CURRENT_RELEASE_VERSION = "2026-12-25-cloud-notes";
const RELEASE_STORAGE_KEY = `caislab:release-notes:dismissed:${CURRENT_RELEASE_VERSION}`;

export function hasDismissedCurrentReleaseNotes(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(RELEASE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function markCurrentReleaseNotesDismissed(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(RELEASE_STORAGE_KEY, "1");
  } catch {
    // Ignore storage errors
  }
}

interface ReleaseNotesModalProps {
  open: boolean;
  onClose: () => void;
}

export function ReleaseNotesModal({ open, onClose }: ReleaseNotesModalProps) {
  const [zoomedImage, setZoomedImage] = useState<{ src: string; alt: string } | null>(null);

  const handleDismiss = () => {
    markCurrentReleaseNotesDismissed();
    setZoomedImage(null);
    onClose();
  };

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) handleDismiss();
        }}
      >
        <DialogContent className="flex max-h-[88vh] max-w-2xl flex-col bg-white p-0 text-slate-900 overflow-hidden">
          <div className="border-b border-slate-100 bg-gradient-to-r from-sky-50 via-white to-emerald-50/70 px-6 py-4">
            <DialogHeader>
              <div className="mb-1 inline-flex w-fit items-center gap-1.5 rounded-full bg-sky-100 px-2.5 py-0.5 text-[11px] font-bold text-sky-800">
                <Sparkles className="h-3.5 w-3.5" />
                Atualização do Sistema
              </div>
              <DialogTitle className="text-lg font-bold text-slate-900">
                Nota de Atualização — CaisLab
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-600">
                Confira as novas funcionalidades disponíveis para compartilhamento e anotações no planejamento de atracação.
              </DialogDescription>
            </DialogHeader>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
            {/* Funcionalidade 1: Salvar e Carregar */}
            <section className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                  <Cloud className="h-4 w-4" />
                </span>
                <h3 className="text-sm font-bold text-slate-900">
                  1. Salvamento e Carregamento entre Computadores
                </h3>
              </div>

              <p className="mt-2 text-xs leading-relaxed text-slate-700">
                Agora é possível gravar o planejamento completo na nuvem clicando em{" "}
                <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-700 ring-1 ring-emerald-200">
                  <Save className="h-3 w-3" /> Salvar
                </span>
                , informando o nome de quem criou, data/hora e um título opcional. Em qualquer outro
                computador da equipe, clique em{" "}
                <span className="inline-flex items-center gap-1 rounded bg-indigo-50 px-1.5 py-0.5 font-semibold text-indigo-700 ring-1 ring-indigo-200">
                  <FolderOpen className="h-3 w-3" /> Carregar
                </span>{" "}
                para buscar por navio, autor ou título e abrir o mesmo layout instantaneamente.
              </p>

              <div className="mt-3 grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() =>
                    setZoomedImage({
                      src: getAssetUrl("updates/save-plan.png"),
                      alt: "Tela de Salvamento do Planejamento",
                    })
                  }
                  className="group relative overflow-hidden rounded-lg border border-slate-200 bg-white p-1.5 text-left shadow-2xs transition hover:border-sky-300"
                >
                  <img
                    src={getAssetUrl("updates/save-plan.png")}
                    alt="Modal Salvar Planejamento"
                    className="h-28 w-full rounded object-contain bg-slate-50"
                  />
                  <div className="mt-1 flex items-center justify-between px-1 text-[10.5px] font-medium text-slate-600">
                    <span>Botão Salvar planejamento</span>
                    <ZoomIn className="h-3 w-3 text-slate-400 group-hover:text-sky-600" />
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setZoomedImage({
                      src: getAssetUrl("updates/load-plan.png"),
                      alt: "Lista de Planejamentos no Carregar",
                    })
                  }
                  className="group relative overflow-hidden rounded-lg border border-slate-200 bg-white p-1.5 text-left shadow-2xs transition hover:border-sky-300"
                >
                  <img
                    src={getAssetUrl("updates/load-plan.png")}
                    alt="Modal Carregar Planejamento"
                    className="h-28 w-full rounded object-contain bg-slate-50"
                  />
                  <div className="mt-1 flex items-center justify-between px-1 text-[10.5px] font-medium text-slate-600">
                    <span>Lista compartilhada no Carregar</span>
                    <ZoomIn className="h-3 w-3 text-slate-400 group-hover:text-sky-600" />
                  </div>
                </button>
              </div>
            </section>

            {/* Funcionalidade 2: Anotações no Croqui */}
            <section className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                  <StickyNote className="h-4 w-4" />
                </span>
                <h3 className="text-sm font-bold text-slate-900">
                  2. Anotações Diretas na Área de Planejamento
                </h3>
              </div>

              <p className="mt-2 text-xs leading-relaxed text-slate-700">
                Clique com o <strong>botão direito</strong> em qualquer ponto da área de atracação e escolha{" "}
                <strong>Adicionar nota</strong> para abrir a caixa de texto e escolher a cor da etiqueta.
                Você pode <strong>arrastar</strong> a nota para ajustar a posição e dar{" "}
                <strong>duplo clique</strong> (ou botão direito sobre ela) para editar ou excluir. Todas as
                notas são gravadas junto com o planejamento e aparecem iguais em outros computadores.
              </p>

              <div className="mt-3 grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() =>
                    setZoomedImage({
                      src: getAssetUrl("updates/note-menu.png"),
                      alt: "Menu de botão direito para adicionar nota",
                    })
                  }
                  className="group relative overflow-hidden rounded-lg border border-slate-200 bg-white p-1.5 text-left shadow-2xs transition hover:border-sky-300"
                >
                  <img
                    src={getAssetUrl("updates/note-menu.png")}
                    alt="Opção Adicionar nota com botão direito"
                    className="h-28 w-full rounded object-contain bg-slate-50"
                  />
                  <div className="mt-1 flex items-center justify-between px-1 text-[10.5px] font-medium text-slate-600">
                    <span>Botão direito → Adicionar nota</span>
                    <ZoomIn className="h-3 w-3 text-slate-400 group-hover:text-sky-600" />
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setZoomedImage({
                      src: getAssetUrl("updates/note-preview.png"),
                      alt: "Exemplo de nota posicionada junto aos navios",
                    })
                  }
                  className="group relative overflow-hidden rounded-lg border border-slate-200 bg-white p-1.5 text-left shadow-2xs transition hover:border-sky-300"
                >
                  <img
                    src={getAssetUrl("updates/note-preview.png")}
                    alt="Visualização da anotação no croqui"
                    className="h-28 w-full rounded object-contain bg-slate-50"
                  />
                  <div className="mt-1 flex items-center justify-between px-1 text-[10.5px] font-medium text-slate-600">
                    <span>Anotação visível e sincronizada</span>
                    <ZoomIn className="h-3 w-3 text-slate-400 group-hover:text-sky-600" />
                  </div>
                </button>
              </div>
            </section>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-6 py-3">
            <span className="text-[11px] text-slate-500">
              Esta nota aparece automaticamente uma única vez após cada atualização.
            </span>
            <button
              type="button"
              onClick={handleDismiss}
              className="rounded-md bg-sky-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-sky-700"
            >
              Fechar
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Visualização ampliada opcional ao clicar em uma miniatura */}
      {zoomedImage && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/75 p-4 backdrop-blur-xs"
          onClick={() => setZoomedImage(null)}
        >
          <div
            className="relative max-h-[90vh] max-w-4xl overflow-hidden rounded-xl bg-white p-2 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setZoomedImage(null)}
              className="absolute top-3 right-3 rounded-full bg-slate-900/80 p-1.5 text-white hover:bg-slate-900"
              aria-label="Fechar ampliação"
            >
              <X className="h-4 w-4" />
            </button>
            <img
              src={zoomedImage.src}
              alt={zoomedImage.alt}
              className="max-h-[82vh] max-w-full rounded-lg object-contain"
            />
            <p className="px-2 py-1.5 text-center text-xs font-medium text-slate-600">
              {zoomedImage.alt}
            </p>
          </div>
        </div>
      )}
    </>
  );
}
