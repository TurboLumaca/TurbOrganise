"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, FolderInput, Link2, MessageSquare, TriangleAlert, Undo2, X } from "lucide-react";
import Editor from "./Editor";
import DatabaseView from "./DatabaseView";
import { usePages } from "./PagesContext";
import { api, ApiError, DbColumn, EditorBlockT, PageNode } from "./types";
import { InputDialog } from "./dialogs";
import PageCover from "./PageCover";
import Backlinks from "./Backlinks";
import VersionCompare from "./VersionCompare";
import CommentsPanel, { type CommentTarget } from "./CommentsPanel";
import { exportPage } from "./editor/exporter";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu";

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

interface VersionT { id: string; versionNumber: number; savedBy: string; createdAt: string }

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
    let cur = page?.parentId ?? null;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const n = tree.find((x) => x.id === cur);
      if (!n) break;
      chain.unshift({ id: n.id, title: n.title, icon: n.icon });
      cur = n.parentId;
    }
    return chain;
  }, [page?.parentId, tree]);
  const [title, setTitle] = useState("");
  const [icon, setIcon] = useState("");
  const [blocks, setBlocks] = useState<EditorBlockT[]>([]);
  const [conflictInfo, setConflictInfo] = useState<{ version: number } | null>(null);
  const [saveState, setSaveState] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const [editorNonce, setEditorNonce] = useState(0);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [panel, setPanel] = useState<"comments" | "versions" | "share" | null>(null);
  const [commentTarget, setCommentTarget] = useState<CommentTarget>(null);
  const [compareFrom, setCompareFrom] = useState<string | null>(null);
  const [versions, setVersions] = useState<VersionT[]>([]);
  const [memberList, setMemberList] = useState<{ id: string; name: string; email: string }[]>([]);
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveOptions, setMoveOptions] = useState<{ value: string; label: string }[]>([]);
  const [copied, setCopied] = useState(false);

  const versionRef = useRef(1);
  const pendingRef = useRef<EditorBlockT[] | null>(null);
  const baseRef = useRef<EditorBlockT[]>([]);
  const retryRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const titleArmed = useRef(true);
  const lastSnap = useRef("");

  const load = useCallback(async () => {
    try {
      const p = await api<PageData>(`/api/pages/${pageId}`);
      setPage(p);
      setTitle(p.title);
      setIcon(p.icon || "");
      setBlocks(p.content);
      versionRef.current = p.version;
      lastSnap.current = JSON.stringify(p.content || []);
      titleArmed.current = !p.title || p.title === "Senza titolo";
      setEditorNonce((n) => n + 1);
      baseRef.current = p.content || [];
      pendingRef.current = null;
      setConflictInfo(null);
      setSaveState("saved");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [pageId]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { setPanel(null); }, [pageId]);
  useEffect(() => {
    const close = () => setPanel(null);
    document.addEventListener("nclone-close-panels", close);
    return () => document.removeEventListener("nclone-close-panels", close);
  }, []);

  const loadVersions = useCallback(async () => {
    setVersions(await api<VersionT[]>(`/api/pages/${pageId}/versions`));
  }, [pageId]);
  useEffect(() => {
    if (panel === "versions") loadVersions().catch(() => setVersions([]));
    if (panel === "share" && page) {
      api<{ id: string; name: string; email: string }[]>(`/api/users?workspace_id=${page.workspaceId}`).then(setMemberList).catch(() => setMemberList([]));
    }
  }, [panel, loadVersions, page]);

  /**
   * Salvataggio del contenuto con blocco ottimistico. Su 409 non si sovrascrive mai in automatico:
   * se l'altra modifica era solo un'aggiunta in fondo (per es. da Claude via MCP) le due si uniscono,
   * altrimenti compare un avviso con «Ricarica» o «Sovrascrivi». Gli errori di rete si ritentano.
   */
  const save = useCallback(async (newBlocks: EditorBlockT[], opts: { force?: boolean; depth?: number } = {}): Promise<void> => {
    pendingRef.current = newBlocks;
    setSaveState("saving");
    const body: Record<string, unknown> = { content: newBlocks };
    if (opts.force) body.force = true; else body.expectedVersion = versionRef.current;
    try {
      const r = await api<{ version: number; updatedAt: string }>(`/api/pages/${pageId}`, { method: "PATCH", body: JSON.stringify(body) });
      versionRef.current = r.version;
      baseRef.current = newBlocks;
      if (pendingRef.current === newBlocks) pendingRef.current = null;
      retryRef.current = 0;
      setSavedAt(new Date(r.updatedAt));
      setPage((prev) => (prev ? { ...prev, version: r.version, updatedAt: r.updatedAt } : prev));
      setConflictInfo(null);
      setSaveState("saved");
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const cur = ((e.body.current as { content?: EditorBlockT[] } | undefined)?.content || []) as EditorBlockT[];
        const curVersion = Number(e.body.currentVersion) || versionRef.current;
        const base = baseRef.current;
        const onlyAppended = cur.length >= base.length && JSON.stringify(cur.slice(0, base.length)) === JSON.stringify(base);
        if (onlyAppended && (opts.depth ?? 0) < 3) {
          const extra = cur.slice(base.length);
          const merged = [...newBlocks, ...extra];
          versionRef.current = curVersion;
          baseRef.current = cur;
          if (extra.length > 0) {
            // l'editor riparte dal contenuto unito
            lastSnap.current = JSON.stringify(merged);
            setBlocks(merged);
            setEditorNonce((n) => n + 1);
          }
          return save(merged, { depth: (opts.depth ?? 0) + 1 });
        }
        setConflictInfo({ version: curVersion });
        setSaveState("error");
        return;
      }
      // rete o server: si ritenta con attesa crescente, senza mai perdere il testo in memoria
      setSaveState("error");
      const wait = Math.min(30_000, 2000 * 2 ** retryRef.current++);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = setTimeout(() => { if (pendingRef.current) void save(pendingRef.current); }, wait);
    }
  }, [pageId]);

  const onEditorChange = (newBlocks: EditorBlockT[]) => {
    const snap = JSON.stringify(newBlocks);
    if (snap === lastSnap.current) return;
    lastSnap.current = snap;
    setBlocks(newBlocks);
    pendingRef.current = newBlocks;
    setSaveState((s) => (s === "error" ? s : "dirty"));
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => { timerRef.current = null; void save(newBlocks); }, 800);
  };

  /** Prima di chiudere o cambiare pagina: invia subito le modifiche non ancora salvate. */
  useEffect(() => {
    const flush = () => {
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
      if (!pendingRef.current) return;
      void fetch(`/api/pages/${pageId}`, {
        method: "PATCH",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: pendingRef.current, expectedVersion: versionRef.current }),
      }).catch(() => {});
      pendingRef.current = null;
    };
    const warn = (ev: BeforeUnloadEvent) => {
      if (pendingRef.current) { ev.preventDefault(); ev.returnValue = ""; }
    };
    window.addEventListener("beforeunload", warn);
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("pagehide", flush);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      flush();
    };
  }, [pageId]);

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
      className={`flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs transition-colors ${
        panel === t ? "neu-active" : "text-app-text2 hover:text-app-accent"
      }`}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <div className="flex h-full bg-app-bg text-app-text">
      <div className="mx-auto w-full max-w-4xl min-w-0 flex-1 px-6 py-8 md:px-16">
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
            className="h-7 rounded-full text-xs text-app-text2 outline-none"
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
          <div className="ml-auto flex gap-1.5">
            {panelBtn("comments", "Commenti", <MessageSquare className="size-3.5" aria-hidden />)}
            {panelBtn("versions", "Versioni", <Undo2 className="size-3.5" aria-hidden />)}
            {panelBtn("share", "Condivisione", <Link2 className="size-3.5" aria-hidden />)}
            {!page.isDatabase && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" data-testid="export-menu" className="flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs text-app-text2 hover:text-app-accent">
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
              <button type="button" onClick={openMove} className="flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs text-app-text2 hover:text-app-accent">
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
            className="neu-bare w-14 text-4xl text-center outline-none"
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
            className="neu-bare flex-1 text-4xl font-bold outline-none"
          />
        </div>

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
            <div className="space-y-2">
              {versions.map((v) => (
                <div key={v.id} className="neu-raised flex items-center justify-between p-2.5 text-sm">
                  <div>
                    <p className="jv-num font-semibold">v{v.versionNumber}</p>
                    <p className="jv-num text-[11px] text-app-text3">{v.savedBy}, {new Date(v.createdAt).toLocaleString("it-IT")}</p>
                  </div>
                  <div className="flex gap-1">
                    <button onClick={() => setCompareFrom(v.id)} className="neu-btn px-2 py-1.5 text-xs text-app-text2" data-testid="version-compare-btn" title="Confronta con la versione attuale">
                      Confronta
                    </button>
                    {page.canWrite && (
                      <button onClick={() => restoreVersion(v.id)} className="neu-btn px-2 py-1.5 text-xs text-app-text2">
                        Ripristina
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {versions.length === 0 && (
                <p className="text-xs leading-relaxed text-app-text3">Le versioni vengono salvate a ogni modifica del contenuto.</p>
              )}
            </div>
          )}

          {panel === "share" && (
            <div className="space-y-3">
              <p className="text-xs text-app-text2">
                Visibilità attuale: <b className="text-app-text">{VIS_LABEL[page.visibility]}</b>
              </p>
              {page.visibility === "RESTRICTED" && (
                <div className="space-y-2">
                  <p className="jv-label text-xs">Utenti invitati</p>
                  {page.permissions.map((p) => (
                    <div key={p.userId} className="neu-raised flex items-center justify-between p-2 text-sm">
                      <span className="truncate">
                        {p.name} <span className="text-[10px] text-app-text3">{p.accessLevel.toLowerCase()}</span>
                      </span>
                      {page.canWrite && (
                        <button
                          onClick={async () => { await fetch(`/api/pages/${pageId}/permissions?user_id=${p.userId}`, { method: "DELETE" }); await load(); }}
                          className="text-xs text-app-danger hover:underline"
                        >
                          Revoca
                        </button>
                      )}
                    </div>
                  ))}
                  <ShareForm members={memberList} pageId={pageId} onDone={load} canWrite={page.canWrite} />
                </div>
              )}
              {page.visibility === "PRIVATE" && (
                <p className="text-xs leading-relaxed text-app-text2">
                  Questa pagina è visibile solo a te. Per condividerla con persone specifiche passa a &quot;Condivisa selettivamente&quot; e invita gli utenti.
                </p>
              )}
              {page.visibility === "WORKSPACE" && (
                <p className="text-xs leading-relaxed text-app-text2">
                  Tutti i membri del workspace possono vedere questa pagina.
                </p>
              )}
              <div className="space-y-2 border-t border-app-border pt-3">
                <p className="jv-label text-xs">Link pubblico</p>
                <p className="text-xs leading-relaxed text-app-text2">
                  Chiunque abbia il link può leggere la pagina, senza account. Non può modificarla.
                </p>
                {page.canWrite && (
                  <button type="button" onClick={togglePublic} className="neu-btn w-full py-2 text-xs">
                    {page.publicToken ? "Disattiva link pubblico" : "Attiva link pubblico"}
                  </button>
                )}
                {page.publicToken && (
                  <>
                    <input
                      readOnly
                      value={`${typeof location !== "undefined" ? location.origin : ""}/p/${page.publicToken}`}
                      aria-label="Link pubblico"
                      className="w-full p-2 text-[11px] outline-none"
                      onFocus={(e) => e.currentTarget.select()}
                    />
                    <button type="button" onClick={copyPublic} className="neu-btn jv-btn-primary w-full py-2 text-xs">
                      {copied ? "Link copiato" : "Copia link"}
                    </button>
                  </>
                )}
              </div>
            </div>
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

function ShareForm({ members, pageId, onDone, canWrite }: { members: { id: string; name: string; email: string }[]; pageId: string; onDone: () => void; canWrite: boolean }) {
  const [email, setEmail] = useState("");
  const [level, setLevel] = useState("EDITOR");
  if (!canWrite) return null;
  return (
    <div className="space-y-2 pt-2">
      <label className="jv-label text-xs" htmlFor="share-email">Invita per email</label>
      <select id="share-email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full p-2 text-xs outline-none">
        <option value="">Scegli un membro</option>
        {members.map((m) => <option key={m.id} value={m.email}>{m.email}</option>)}
      </select>
      <select value={level} onChange={(e) => setLevel(e.target.value)} aria-label="Livello di accesso" className="w-full p-2 text-xs outline-none">
        <option value="EDITOR">Editor, può modificare</option>
        <option value="VIEWER">Viewer, sola lettura</option>
      </select>
      <button
        onClick={async () => {
          if (!email) return;
          await api(`/api/pages/${pageId}/permissions`, { method: "POST", body: JSON.stringify({ email, accessLevel: level }) });
          setEmail("");
          onDone();
        }}
        className="neu-btn jv-btn-primary w-full py-2 text-xs"
      >
        Condividi
      </button>
    </div>
  );
}
