"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, TriangleAlert, ChevronsRight, Maximize2, PanelRight, PictureInPicture2, X } from "lucide-react";
import Editor from "./Editor";
import { toIds, toNamed } from "@/lib/db-schema";
import { api, ApiError, DbColumn, propsDiff } from "./types";
import type { PageData } from "./PageView";
import RowProperties, { type MemberT } from "./db/RowProperties";
import type { OpenMode } from "./db/viewModel";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

/** Anteprima ("peek") di una riga, come in Notion: pannello laterale (predefinito) o finestra centrata,
 *  con proprietà modificabili, contenuto dell'editor e salvataggio automatico. */
export default function RowPanel({
  rowId,
  onClose,
  onExpand,
  onChanged,
  mode = "side",
  onMode,
}: {
  rowId: string;
  onClose: () => void;
  onExpand: (id: string) => void;
  onChanged: () => void;
  mode?: Exclude<OpenMode, "page">;
  onMode?: (m: OpenMode) => void;
}) {
  const [rawRow, setRow] = useState<PageData | null>(null);
  const [columns, setColumns] = useState<DbColumn[]>([]);
  // valori salvati per ID di colonna → esposti per nome all'interfaccia
  const row = useMemo(() => (rawRow ? { ...rawRow, properties: toNamed(rawRow.properties, columns) } : null), [rawRow, columns]);
  const [members, setMembers] = useState<MemberT[]>([]);
  const [title, setTitle] = useState("");
  const [icon, setIcon] = useState("");
  const [blocks, setBlocks] = useState<PageData["content"]>([]);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  // contenuto modificato altrove nel frattempo: non si sovrascrive mai in automatico (come in PageView)
  const [conflict, setConflict] = useState(false);
  const [editorNonce, setEditorNonce] = useState(0);
  const conflictContent = useRef<PageData["content"] | null>(null);

  const versionRef = useRef(1);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  /** Solo la riga (dopo un salvataggio): schema del database e membri non cambiano. */
  const reloadRow = useCallback(async () => {
    const p = await api<PageData>(`/api/pages/${rowId}`);
    setRow(p);
    versionRef.current = p.version;
    return p;
  }, [rowId]);

  const load = useCallback(async () => {
    const p = await reloadRow();
    setTitle(p.title);
    setIcon(p.icon || "");
    setBlocks(p.content);
    if (p.parentId) {
      try {
        const parent = await api<PageData>(`/api/pages/${p.parentId}`);
        setColumns(parent.databaseSchema || []);
      } catch { /* schema non accessibile */ }
    }
    api<MemberT[]>(`/api/users?workspace_id=${p.workspaceId}`).then(setMembers).catch(() => {});
  }, [reloadRow]);

  useEffect(() => { load(); }, [load]);

  /** PATCH della riga: le proprietà si inviano come differenza (nessun conflitto con altre modifiche); il contenuto ha il blocco di versione. */
  const patchRow = async (data: Record<string, unknown>) => {
    let body: Record<string, unknown> = data;
    if (data.properties && typeof data.properties === "object") {
      const { properties, ...rest } = data;
      body = { ...rest, propertiesPatch: toIds(propsDiff(row?.properties, properties as Record<string, unknown>), columns) };
    }
    if (body.content !== undefined) body = body.force ? body : { ...body, expectedVersion: versionRef.current };
    try {
      const r = await api<{ version: number }>(`/api/pages/${rowId}`, { method: "PATCH", body: JSON.stringify(body) });
      versionRef.current = r.version;
      if (body.content !== undefined) { conflictContent.current = null; setConflict(false); }
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        // la riga è cambiata altrove: avviso con «ricarica» o «sovrascrivi», nessuna sovrascrittura silenziosa
        if (body.content !== undefined) conflictContent.current = body.content as PageData["content"];
        setConflict(true);
        return;
      }
      throw e;
    }
    setSavedAt(new Date());
    if ("title" in data || "icon" in data) onChanged();
    // il contenuto è già nell'editor: si rilegge la riga solo se sono cambiate proprietà o titolo
    if (body.content === undefined || Object.keys(data).length > 1) await reloadRow();
  };

  // ultimo contenuto non ancora inviato: si salva anche chiudendo il pannello prima dell'attesa
  const pendingContent = useRef<PageData["content"] | null>(null);
  const saveContent = (newBlocks: PageData["content"]) => {
    pendingContent.current = newBlocks;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      pendingContent.current = null;
      void patchRow({ content: newBlocks });
    }, 800);
  };
  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (!pendingContent.current) return;
    void fetch(`/api/pages/${rowId}`, {
      method: "PATCH",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: pendingContent.current, expectedVersion: versionRef.current }),
    }).catch(() => {});
  }, [rowId]);

  const reloadAfterConflict = async () => {
    conflictContent.current = null;
    setConflict(false);
    await load();
    setEditorNonce((n) => n + 1);
  };
  const overwriteAfterConflict = () => {
    const c = conflictContent.current;
    if (c) void patchRow({ content: c, force: true });
  };

  /** Salvataggio dalle celle delle proprietà (stesso editor della tabella). */
  const saveProps = (properties: Record<string, unknown>, extra?: Record<string, unknown>) => {
    void patchRow({ properties, ...(extra || {}) });
  };

  // anteprima laterale: un clic fuori la chiude, tranne su un'altra riga (che la sostituisce) o su menu e popup
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (mode !== "side") return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Element;
      if (!t.isConnected || panelRef.current?.contains(t)) return; // bersaglio già rimosso dal DOM (es. editor rimontato)
      if (t.closest?.("[data-row-id], [data-card-id], [data-radix-popper-content-wrapper], [role=menu], [role=dialog], [data-db-popover], .bn-container")) return;
      onClose();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [mode, onClose]);

  const header = (
    <div className="flex shrink-0 items-center gap-0.5 px-2 py-1.5">
      <button onClick={onClose} className="db-tool" title="Chiudi (Esc)" aria-label="Chiudi">
        {mode === "side" ? <ChevronsRight className="size-4" aria-hidden /> : <X className="size-4" aria-hidden />}
      </button>
      {row && (
        <button onClick={() => onExpand(row.id)} className="db-tool" title="Apri come pagina intera" aria-label="Espandi">
          <Maximize2 className="size-3.5" aria-hidden />
        </button>
      )}
      {onMode && (
        <DropdownMenu>
          <DropdownMenuTrigger className="db-tool" aria-label="Modo di apertura" title="Apri le pagine in…">
            {mode === "side" ? <PanelRight className="size-4" aria-hidden /> : <PictureInPicture2 className="size-4" aria-hidden />}
            <ChevronDown className="size-3" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem onSelect={() => onMode("side")} className={mode === "side" ? "text-app-accent" : ""}><PanelRight aria-hidden />Anteprima laterale</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onMode("center")} className={mode === "center" ? "text-app-accent" : ""}><PictureInPicture2 aria-hidden />Anteprima centrata</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => { onMode("page"); if (row) onExpand(row.id); }}><Maximize2 aria-hidden />Pagina intera</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {conflict && (
        <span className="neu-badge ml-2 text-[11px]" role="alert" data-testid="row-save-conflict" style={{ color: "var(--app-amber-ink)" }}>
          <TriangleAlert className="size-3" aria-hidden />
          Riga modificata altrove
          <button onClick={() => void reloadAfterConflict()} className="ml-1 underline" data-testid="row-conflict-reload">ricarica</button>
          <button onClick={overwriteAfterConflict} className="ml-1 underline" data-testid="row-conflict-overwrite">sovrascrivi</button>
        </span>
      )}
      <span className="jv-num ml-auto pr-1 text-[11px] text-app-text3">
        {row && (savedAt ? `Salvata alle ${savedAt.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}` : `Modificata ${new Date(row.updatedAt).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`)}
      </span>
    </div>
  );

  const body = !row ? (
    <div className="p-10 text-sm text-app-text3">Caricamento…</div>
  ) : (
    <div className="min-h-0 flex-1 overflow-y-auto px-8 pb-10 pt-6 md:px-14">
      {/* Icona + titolo, come una pagina */}
      <div className="mb-3">
        <input
          value={icon}
          onChange={(e) => setIcon(e.target.value.slice(0, 4))}
          onBlur={() => { if (icon !== (row.icon || "")) patchRow({ icon }); }}
          placeholder="＋ Icona"
          disabled={!row.canWrite}
          aria-label="Icona della pagina"
          className={`neu-bare mb-1 block outline-none ${icon ? "w-14 text-4xl" : "h-6 w-24 text-xs text-app-text3"}`}
        />
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => { if (title !== row.title) patchRow({ title }); }}
          onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
          disabled={!row.canWrite}
          placeholder="Senza titolo"
          aria-label="Titolo della riga"
          className="neu-bare w-full min-w-0 text-2xl font-bold outline-none md:text-3xl"
        />
      </div>

      {columns.length > 0 ? (
        <RowProperties
          row={{ ...row, parentId: row.parentId || "", properties: row.properties }}
          columns={columns}
          members={members}
          canWrite={row.canWrite}
          onSave={saveProps}
          onOpenPage={onExpand}
        />
      ) : (
        <p className="text-xs text-app-text3">Nessuna proprietà: lo schema del database non è disponibile.</p>
      )}

      {/* Contenuto della riga (è una pagina vera) */}
      <div className="-mx-12 mt-4">
        {row.canWrite ? <Editor key={editorNonce} initialContent={blocks} onChange={saveContent} /> : <Editor key={editorNonce} initialContent={blocks} readOnly />}
      </div>
    </div>
  );

  if (mode === "side") {
    return (
      <div
        ref={panelRef}
        className="db-line anim-slide-in-right fixed bottom-0 right-0 top-0 z-40 flex w-full max-w-[min(820px,100vw)] flex-col border-l bg-app-bg"
        style={{ boxShadow: "-12px 0 32px -12px rgba(15,15,20,0.25)" }}
        role="dialog"
        aria-label="Scheda della riga"
        data-peek="side"
      >
        {header}
        {body}
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center p-4 md:p-8" onClick={onClose}>
      <div className="anim-fade-in absolute inset-0 bg-black/40" />
      <div
        className="db-pop anim-pop-in relative flex h-[min(88vh,1000px)] w-full max-w-[960px] flex-col overflow-hidden bg-app-bg"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Scheda della riga"
        data-peek="center"
      >
        {header}
        {body}
      </div>
    </div>
  );
}
