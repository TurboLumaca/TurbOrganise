"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, FolderInput, Link2, MessageSquare, TriangleAlert, Undo2, X } from "lucide-react";
import Editor from "./Editor";
import dynamic from "next/dynamic";
import { PagePropertiesBlock } from "./db/RowProperties";
import { usePages } from "./PagesContext";
import { api, DbColumn, EditorBlockT, PageNode } from "./types";
import { InputDialog } from "./dialogs";
import PageCover from "./PageCover";
import Backlinks from "./Backlinks";
import VersionCompare from "./VersionCompare";
import { usePageAutosave } from "./usePageAutosave";
import { VersionsPanel, SharePanel, type VersionT } from "./PageSidePanels";
import CommentsPanel, { type CommentTarget } from "./CommentsPanel";
import { exportPage } from "./editor/exporter";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu";

// Il codice dei database (tabelle, board, trascinamento) si scarica solo aprendo un database
const DatabaseView = dynamic(() => import("./DatabaseView"), {
  loading: () => <div className="mt-6 h-40 animate-pulse rounded-lg bg-app-hover" role="status" aria-label="Caricamento database…" />,
});

export interface PageData {
  id: string;
  workspaceId: string;
  parentId: string | null;
  title: string;
  icon: string | null;
  isDatabase: boolean;
  databaseSchema: DbColumn[] | null;
  properties: Record<string, unknown> | null;
  content: EditorBlockT[];
  visibility: "PRIVATE" | "RESTRICTED" | "WORKSPACE";
  version: number;
  updatedAt: string;
  createdAt?: string;
  coverUrl?: string | null;
  databaseViews?: unknown[] | null;
  creator: { id: string; name: string };
  permissions: { userId: string; name: string; email: string; accessLevel: string }[];
  canWrite: boolean;
  publicToken?: string | null;
}


const VIS_LABEL = {
  PRIVATE: "Privata",
  RESTRICTED: "Condivisa selettivamente",
  WORKSPACE: "Workspace",
} as const;

export default function PageView({ pageId, onChanged, onNavigate }: { pageId: string; onChanged: () => void; onNavigate: (q: string) => void }) {
  const [page, setPage] = useState<PageData | null>(null);
  const [error, setError] = useState("");
  const { pages: tree } = usePages();
  // briciole di pane dall'albero condiviso: nessuna richiesta per ogni antenato
  const breadcrumb = useMemo(() => {
    const chain: { id: string; title: string; icon: string | null }[] = [];
    const seen = new Set<string>();
    const byId = new Map(tree.map((x) => [x.id, x]));
    let cur = page?.parentId ?? null;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const n = byId.get(cur);
      if (!n) break;
      chain.unshift({ id: n.id, title: n.title, icon: n.icon });
      cur = n.parentId;
    }
    return chain;
  }, [page?.parentId, tree]);
  const [title, setTitle] = useState("");
  const [icon, setIcon] = useState("");
  const [blocks, setBlocks] = useState<EditorBlockT[]>([]);
  const [editorNonce, setEditorNonce] = useState(0);
  const [panel, setPanel] = useState<"comments" | "versions" | "share" | null>(null);
  const [commentTarget, setCommentTarget] = useState<CommentTarget>(null);
  const [compareFrom, setCompareFrom] = useState<string | null>(null);
  const [versions, setVersions] = useState<VersionT[]>([]);
  const [memberList, setMemberList] = useState<{ id: string; name: string; email: string }[]>([]);
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveOptions, setMoveOptions] = useState<{ value: string; label: string }[]>([]);
  const [copied, setCopied] = useState(false);

  const titleRef = useRef<HTMLInputElement>(null);
  const titleArmed = useRef(true);

  const { saveState, savedAt, conflictInfo, versionRef, pendingRef, save, onEditorChange, resetTo } = usePageAutosave({
    pageId, setPage, setBlocks, setEditorNonce,
  });

  const load = useCallback(async () => {
    try {
      const p = await api<PageData>(`/api/pages/${pageId}`);
      setPage(p);
      setTitle(p.title);
      setIcon(p.icon || "");
      setBlocks(p.content);
      resetTo(p);
      titleArmed.current = !p.title || p.title === "Senza titolo";
      setEditorNonce((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [pageId, resetTo]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { setPanel(null); }, [pageId]);
  useEffect(() => {
    const close = () => setPanel(null);
    document.addEventListener("nclone-close-panels", close);
    return () => document.removeEventListener("nclone-close-panels", close);
  }, []);

  // solo l'id: i salvataggi aggiornano `page` e non devono ricaricare i pannelli aperti
  const workspaceId = page?.workspaceId;
  const loadVersions = useCallback(async () => {
    setVersions(await api<VersionT[]>(`/api/pages/${pageId}/versions`));
  }, [pageId]);
  useEffect(() => {
    if (panel === "versions") loadVersions().catch(() => setVersions([]));
    if (panel === "share" && workspaceId) {
      api<{ id: string; name: string; email: string }[]>(`/api/users?workspace_id=${workspaceId}`).then(setMemberList).catch(() => setMemberList([]));
    }
  }, [panel, loadVersions, workspaceId]);

  /** PATCH dei campi che non confliggono col contenuto (titolo, icona, visibilità, posizione…): niente force. */
  const patchPage = async (data: Record<string, unknown>, refreshList = true) => {
    const r = await api<{ version: number; updatedAt: string }>(`/api/pages/${pageId}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    });
    // se la versione è saltata di più di 1, qualcun altro ha scritto: il prossimo salvataggio del contenuto lo scoprirà
    if (r.version === versionRef.current + 1) versionRef.current = r.version;
    setPage((prev) => (prev ? { ...prev, updatedAt: r.updatedAt } : prev));
    if (refreshList) onChanged();
  };


  const restoreVersion = async (versionId: string) => {
    await api(`/api/pages/${pageId}/versions`, { method: "POST", body: JSON.stringify({ versionId }) });
    await load();
    loadVersions();
  };

  const setVisibility = async (visibility: string) => {
    await patchPage({ visibility });
    await load();
  };

  const openMove = async () => {
    if (!page) return;
    const nodes = await api<PageNode[]>(`/api/pages?workspace_id=${page.workspaceId}`);
    const banned = new Set<string>([page.id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const n of nodes) {
        if (n.parentId && banned.has(n.parentId) && !banned.has(n.id)) {
          banned.add(n.id);
          grew = true;
        }
      }
    }
    setMoveOptions([
      { value: "", label: "Radice del workspace" },
      ...nodes
        .filter((n) => !banned.has(n.id))
        .map((n) => ({ value: n.id, label: `${n.icon ? n.icon + " " : ""}${n.title || "Senza titolo"}` })),
    ]);
    setMoveOpen(true);
  };

  const submitMove = async (values: Record<string, string>) => {
    setMoveOpen(false);
    await patchPage({ parentId: values.parent || null });
    await load();
  };

  const togglePublic = async () => {
    const r = await api<{ publicToken: string | null }>(`/api/pages/${pageId}`, {
      method: "PATCH",
      body: JSON.stringify({ publicShare: !page?.publicToken }),
    });
    setPage((prev) => (prev ? { ...prev, publicToken: r.publicToken } : prev));
    setCopied(false);
  };

  const copyPublic = async () => {
    if (!page?.publicToken) return;
    await navigator.clipboard.writeText(`${location.origin}/p/${page.publicToken}`);
    setCopied(true);
  };

  if (error) return <div className="p-10 text-sm text-app-danger">{error}</div>;
  if (!page) return <div className="p-10 text-sm text-app-text3">Caricamento…</div>;
  if (!page.canWrite && page.isDatabase) {
    return <div className="p-10 text-sm text-app-text2">Solo lettura: il tuo ruolo sul workspace non consente di modificare i database.</div>;
  }

  const panelBtn = (t: "comments" | "versions" | "share", label: string, icon: React.ReactNode) => (
    <button
      onClick={() => setPanel(panel === t ? null : t)}
      aria-pressed={panel === t}
      className={`flex h-9 items-center gap-1.5 rounded-full px-2.5 text-xs transition-colors md:h-7 ${
        panel === t ? "neu-active" : "text-app-text2 hover:text-app-accent"
      }`}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <div className="flex h-full bg-app-bg text-app-text">
      <div className={`mx-auto w-full min-w-0 flex-1 px-6 py-8 md:px-16 ${page.isDatabase ? "max-w-[1600px]" : "max-w-4xl"}`}>
        {page.coverUrl && (
          <PageCover
            cover={page.coverUrl}
            pageId={page.id}
            canWrite={page.canWrite}
            onChange={(c) => { setPage((prev) => (prev ? { ...prev, coverUrl: c } : prev)); void patchPage({ coverUrl: c }, false); }}
          />
        )}
        {/* Breadcrumb */}
        <nav className="mb-6 flex flex-wrap items-center gap-1 text-xs text-app-text3" aria-label="Percorso">
          {breadcrumb.map((b) => (
            <span key={b.id} className="flex items-center gap-1">
              <button
                onClick={() => onNavigate(`?p=${b.id}`)}
                className="rounded px-1 py-0.5 hover:text-app-accent"
              >
                {b.icon && <span className="mr-0.5">{b.icon}</span>}
                {b.title}
              </button>
              <span aria-hidden>/</span>
            </span>
          ))}
          <span className="font-medium text-app-text2">
            {icon && <span className="mr-0.5">{icon}</span>}
            {title || "Senza titolo"}
          </span>
        </nav>

        {/* Stato della pagina e pannelli */}
        <div className="mb-5 flex flex-wrap items-center gap-2">
          <select
            value={page.visibility}
            onChange={(e) => setVisibility(e.target.value)}
            disabled={!page.canWrite}
            aria-label="Livello di visibilità della pagina"
            title="Chi può vedere questa pagina"
            className="h-9 rounded-full text-xs text-app-text2 outline-none md:h-7"
          >
            <option value="PRIVATE">{VIS_LABEL.PRIVATE}</option>
            <option value="RESTRICTED">{VIS_LABEL.RESTRICTED}</option>
            <option value="WORKSPACE">{VIS_LABEL.WORKSPACE}</option>
          </select>
          <span className="jv-num text-[11px] text-app-text3">
            {saveState === "saved" ? "Salvato" : "Ultimo salvataggio"} {(savedAt ?? new Date(page.updatedAt)).toLocaleString("it-IT", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short" })}
          </span>
          {saveState === "saving" && <span className="text-[11px] text-app-text3">Salvataggio…</span>}
          {saveState === "dirty" && <span className="text-[11px] text-app-text3">Modifiche non salvate…</span>}
          {saveState === "error" && !conflictInfo && (
            <span className="neu-badge" role="alert" data-testid="save-error" style={{ color: "var(--app-amber-ink)" }}>
              <TriangleAlert className="size-3" aria-hidden />
              Non salvato, riprovo…
              <button onClick={() => pendingRef.current && void save(pendingRef.current)} className="ml-1 underline">riprova ora</button>
            </span>
          )}
          {conflictInfo && (
            <span className="neu-badge" role="alert" data-testid="save-conflict" style={{ color: "var(--app-amber-ink)" }}>
              <TriangleAlert className="size-3" aria-hidden />
              La pagina è stata modificata altrove
              <button onClick={load} className="ml-1 underline" data-testid="conflict-reload">ricarica (perdi le tue modifiche)</button>
              <button
                onClick={() => pendingRef.current && void save(pendingRef.current, { force: true })}
                className="ml-1 underline"
                data-testid="conflict-overwrite"
              >
                sovrascrivi con la tua versione
              </button>
            </span>
          )}
          <div className="ml-auto flex flex-wrap justify-end gap-1.5">
            {panelBtn("comments", "Commenti", <MessageSquare className="size-3.5" aria-hidden />)}
            {panelBtn("versions", "Versioni", <Undo2 className="size-3.5" aria-hidden />)}
            {panelBtn("share", "Condivisione", <Link2 className="size-3.5" aria-hidden />)}
            {!page.isDatabase && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" data-testid="export-menu" className="flex h-9 items-center gap-1.5 rounded-full px-2.5 text-xs text-app-text2 hover:text-app-accent md:h-7">
                    <Download className="size-3.5" aria-hidden />
                    Esporta
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem data-testid="export-md" onSelect={() => void exportPage(page.id, title, "md")}>Markdown (.md)</DropdownMenuItem>
                  <DropdownMenuItem data-testid="export-html" onSelect={() => void exportPage(page.id, title, "html")}>HTML (.html)</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {page.canWrite && (
              <button type="button" onClick={openMove} className="flex h-9 items-center gap-1.5 rounded-full px-2.5 text-xs text-app-text2 hover:text-app-accent md:h-7">
                <FolderInput className="size-3.5" aria-hidden />
                Sposta
              </button>
            )}
          </div>
        </div>

        {!page.coverUrl && (
          <PageCover
            cover={null}
            pageId={page.id}
            canWrite={page.canWrite}
            onChange={(c) => { setPage((prev) => (prev ? { ...prev, coverUrl: c } : prev)); void patchPage({ coverUrl: c }, false); }}
          />
        )}
        {/* Icona + titolo */}
        <div className="mb-6 flex items-start gap-2">
          <input
            value={icon}
            onChange={(e) => { setIcon(e.target.value.slice(0, 4)); }}
            onBlur={() => patchPage({ icon })}
            placeholder="•"
            aria-label="Icona della pagina"
            className="neu-bare w-14 shrink-0 text-4xl text-center outline-none"
          />
          <input
            ref={titleRef}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onMouseDown={(e) => {
              if (!titleArmed.current) return;
              e.preventDefault();
              titleRef.current?.focus();
              titleRef.current?.select();
            }}
            onFocus={(e) => {
              if (!titleArmed.current) return;
              e.currentTarget.select();
            }}
            onMouseUp={(e) => {
              if (titleArmed.current) e.preventDefault();
            }}
            onBlur={() => {
              titleArmed.current = false;
              if (title !== page.title) patchPage({ title });
            }}
            placeholder="Senza titolo"
            disabled={!page.canWrite}
            aria-label="Titolo della pagina"
            className="neu-bare w-full min-w-0 flex-1 text-3xl font-bold outline-none md:text-4xl"
          />
        </div>

        {/* Riga di un database aperta a pagina intera: le sue proprietà sotto il titolo, come in Notion */}
        {!page.isDatabase && page.parentId && tree.find((x) => x.id === page.parentId)?.isDatabase && (
          <PagePropertiesBlock
            key={`props-${page.id}`}
            page={page}
            onOpenPage={(id) => onNavigate(`?p=${id}`)}
            onVersion={(v) => { if (v === versionRef.current + 1) versionRef.current = v; }}
          />
        )}

        <Backlinks key={`bl-${page.id}`} pageId={page.id} onNavigate={onNavigate} />

        {/* Corpo: database o editor */}
        {page.isDatabase ? (
          <DatabaseView page={page} onExpandRow={(id) => onNavigate(`?p=${id}`)} onChanged={onChanged} onRefresh={load} />
        ) : (
          page.canWrite ? (
            <Editor
              key={`${pageId}-${editorNonce}`}
              initialContent={blocks}
              onChange={onEditorChange}
              workspaceId={page.workspaceId}
              pageId={page.id}
              authorName={page.creator?.name}
              updatedAt={page.updatedAt}
              onNavigate={onNavigate}
              onComment={(t) => { setCommentTarget(t); setPanel("comments"); }}
            />
          ) : (
            <Editor key={pageId} initialContent={blocks} readOnly workspaceId={page.workspaceId} pageId={page.id} />
          )
        )}
      </div>

      {/* Pannello laterale */}
      {panel && (
        <button
          type="button"
          className="fixed inset-0 z-30 bg-black/25 lg:hidden"
          aria-label="Chiudi pannello"
          onClick={() => setPanel(null)}
        />
      )}
      {panel && (
        <aside className="neu-side-l fixed inset-y-0 right-0 z-40 w-[min(100vw,20rem)] overflow-y-auto bg-app-sidebar p-4 lg:static lg:z-auto lg:w-80" aria-label={panel === "comments" ? "Commenti" : panel === "versions" ? "Cronologia versioni" : "Condivisione"}>
          <div className="mb-3 flex items-center justify-between">
            <h3 className="jv-label text-sm">
              {panel === "comments" ? "Commenti" : panel === "versions" ? "Cronologia versioni" : "Condivisione"}
            </h3>
            <button onClick={() => setPanel(null)} className="neu-icon text-app-text3" aria-label="Chiudi pannello"><X className="size-4" aria-hidden /></button>
          </div>

          {panel === "comments" && (
            <CommentsPanel pageId={pageId} target={commentTarget} onClearTarget={() => setCommentTarget(null)} />
          )}

          {panel === "versions" && (
            <VersionsPanel versions={versions} canWrite={page.canWrite} onCompare={setCompareFrom} onRestore={restoreVersion} />
          )}

          {panel === "share" && (
            <SharePanel page={page} members={memberList} copied={copied} onReload={load} onTogglePublic={togglePublic} onCopyPublic={copyPublic} />
          )}
        </aside>
      )}
      <InputDialog
        open={moveOpen}
        title="Sposta pagina"
        description="Scegli la pagina sotto cui metterla, oppure la radice del workspace."
        fields={[{ key: "parent", label: "Destinazione", type: "select", initial: page.parentId || "", options: moveOptions }]}
        submitLabel="Sposta"
        onClose={() => setMoveOpen(false)}
        onSubmit={submitMove}
      />
      {compareFrom && (
        <VersionCompare pageId={pageId} versions={versions} initialA={compareFrom} onClose={() => setCompareFrom(null)} />
      )}
    </div>
  );
}
