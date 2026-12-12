"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MotionConfig } from "motion/react";
import { ArrowLeft, ArrowRight, Plus, Search } from "lucide-react";
import { formatShortcut } from "./editor/platform";
import { TooltipProvider } from "./ui/tooltip";
import Sidebar, { SidebarMobile } from "./Sidebar";
import PageView from "./PageView";
import HubView from "./HubView";
import TrashView from "./TrashView";
import SettingsView from "./SettingsView";
import CommandPalette from "./CommandPalette";
import ViewErrorBoundary from "./ViewErrorBoundary";
import { api, PageNode, UserInfo, WorkspaceInfo } from "./types";

declare global {
  interface Window {
    __ncloneReady?: boolean;
  }
}

export default function AppShell({
  slug,
  initialUser,
  initialWorkspaces,
  initialPages,
  initialPageId,
  initialView,
}: {
  slug: string;
  initialUser: UserInfo;
  initialWorkspaces: WorkspaceInfo[];
  initialPages: PageNode[];
  initialPageId: string | null;
  initialView: string | null;
}) {
  const [user, setUser] = useState<UserInfo | null>(initialUser);
  const [workspaces, setWorkspaces] = useState<WorkspaceInfo[]>(initialWorkspaces);
  const [pages, setPages] = useState<PageNode[]>(initialPages);
  const [pageId, setPageId] = useState<string | null>(initialPageId);
  const [view, setView] = useState<string | null>(initialView);
  const [searchOpen, setSearchOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [loadError, setLoadError] = useState("");
  const currentWs = useMemo(
    () => (workspaces || []).find((w) => w.slug === slug),
    [workspaces, slug]
  );
  // Stesso testo sul server e al primo render del client. La piattaforma
  // si legge solo dopo il montaggio, altrimenti ⌘K e Ctrl K rompono l'idratazione.
  const [shortcut, setShortcut] = useState("Ctrl K");

  useEffect(() => {
    window.__ncloneReady = true;
    const boot = document.getElementById("nclone-boot");
    if (boot) boot.hidden = true;
    const mac = /Mac|iPhone|iPad/.test(navigator.platform || "") || /Mac OS X|iPhone|iPad/.test(navigator.userAgent);
    setShortcut(mac ? "⌘K" : "Ctrl K");
  }, []);

  useEffect(() => {
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const message = reason instanceof Error ? reason.message : String(reason ?? "");
      if (/Errore \d+|Non autenticato|Conflitto|Accesso negato|Failed to fetch/.test(message)) {
        event.preventDefault();
        setLoadError(message);
      }
    };
    window.addEventListener("unhandledrejection", onRejection);
    return () => window.removeEventListener("unhandledrejection", onRejection);
  }, []);

  useEffect(() => {
    api<{ user: UserInfo; workspaces: WorkspaceInfo[] }>("/api/auth")
      .then((d) => {
        if (d.user) setUser(d.user);
        if (d.workspaces?.length) setWorkspaces(d.workspaces);
      })
      .catch((e: Error) => setLoadError(e.message));
  }, []);

  const loadPages = useCallback(async () => {
    try {
      const list = await api<{ id: string; slug: string }[]>("/api/workspaces");
      const ws = list.find((w) => w.slug === slug);
      if (!ws) return;
      const nodes = await api<PageNode[]>(`/api/pages?workspace_id=${ws.id}`);
      setPages(nodes);
      setLoadError("");
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [slug]);

  // La vista vive nello stato del client. L'URL si aggiorna subito, senza
  // aspettare una navigazione RSC che a volte risponde 400 e si interrompe.
  const navigate = useCallback(
    (query: string) => {
      const params = new URLSearchParams(query.startsWith("?") ? query.slice(1) : query);
      setPageId(params.get("p"));
      setView(params.get("view"));
      const url = `/w/${slug}${query ? (query.startsWith("?") ? query : `?${query}`) : ""}`;
      window.history.pushState(null, "", url);
    },
    [slug]
  );

  useEffect(() => {
    const onPop = () => {
      const params = new URLSearchParams(window.location.search);
      setPageId(params.get("p"));
      setView(params.get("view"));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const createPage = async (parentId: string | null, isDatabase = false) => {
    const ws = workspaces.find((w) => w.slug === slug);
    if (!ws) return;
    try {
      const created = await api<{ id: string }>("/api/pages", {
        method: "POST",
        body: JSON.stringify(
          isDatabase
            ? {
                workspace_id: ws.id,
                parent_id: parentId,
                is_database: true,
                title: "Nuovo database",
                // Schema minimo come in Notion: una colonna Stato, così Board e Grafico sono subito usabili.
                database_schema: [
                  {
                    id: "col_status",
                    name: "Stato",
                    type: "status",
                    options: [
                      { label: "Da fare", color: "#b4b8c6" },
                      { label: "In corso", color: "#b4561d" },
                      { label: "Fatto", color: "#62646c" },
                    ],
                  },
                ],
              }
            : {
                workspace_id: ws.id,
                parent_id: parentId,
                title: "",
                content: [],
              }
        ),
      });
      await loadPages();
      navigate(`?p=${created.id}`);
    } catch (e) {
      setLoadError((e as Error).message);
    }
  };

  const keyRef = useRef(searchOpen);
  keyRef.current = searchOpen;
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = !!target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (e.key === "Escape") {
        if (keyRef.current || helpOpen) {
          setSearchOpen(false);
          setHelpOpen(false);
        }
        document.dispatchEvent(new CustomEvent("nclone-close-panels"));
      }
      if (!typing && e.key === "?" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setHelpOpen(true);
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(!keyRef.current);
      }
      // Indietro / avanti come in Notion: Ctrl+[ e Ctrl+] (⌘[ e ⌘] su Mac)
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === "[" || e.key === "]" || e.code === "BracketLeft" || e.code === "BracketRight")) {
        e.preventDefault();
        if (e.key === "[" || e.code === "BracketLeft") window.history.back();
        else window.history.forward();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        if (target?.closest(".bn-editor")) return;
        e.preventDefault();
        document.dispatchEvent(new CustomEvent("nclone-toggle-sidebar"));
      }
    };
    const openHelp = () => setHelpOpen(true);
    window.addEventListener("keydown", handler);
    document.addEventListener("nclone-help", openHelp);
    return () => {
      window.removeEventListener("keydown", handler);
      document.removeEventListener("nclone-help", openHelp);
    };
  }, [helpOpen]);

  const openPage = (targetSlug: string, id: string) => {
    if (targetSlug === slug) navigate(`?p=${id}`);
    else window.location.assign(`/w/${targetSlug}?p=${id}`);
  };

  return (
    <TooltipProvider>
      <MotionConfig reducedMotion="user">
      <div className="flex h-dvh flex-col overflow-hidden">
        <header className="relative flex h-14 shrink-0 items-center gap-3 px-4 md:px-6">
          <div className="min-w-0 shrink-0">
            <p className="truncate text-sm font-semibold text-app-text">{currentWs?.name || "Workspace"}</p>
            <p className="text-[11px] leading-tight text-app-text3">
              {currentWs ? `Workspace · ${currentWs.role.toLowerCase()}` : ""}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => window.history.back()}
              className="neu-icon flex size-7 items-center justify-center text-app-text3 hover:text-app-accent"
              aria-label="Indietro"
              suppressHydrationWarning
              title={`Indietro (${formatShortcut("Mod-[") ?? "Ctrl+["})`}
            >
              <ArrowLeft className="size-4" aria-hidden />
            </button>
            <button
              type="button"
              onClick={() => window.history.forward()}
              className="neu-icon flex size-7 items-center justify-center text-app-text3 hover:text-app-accent"
              aria-label="Avanti"
              suppressHydrationWarning
              title={`Avanti (${formatShortcut("Mod-]") ?? "Ctrl+]"})`}
            >
              <ArrowRight className="size-4" aria-hidden />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="neu-inset-sm flex h-9 min-w-0 flex-1 items-center gap-2 rounded-full px-3.5 text-sm text-app-text3 hover:text-app-accent md:absolute md:left-1/2 md:w-72 md:-translate-x-1/2 md:flex-none lg:w-[26rem]"
            aria-label="Apri la ricerca"
          >
            <Search className="size-4 shrink-0" aria-hidden />
            <span className="truncate">Cerca titoli e testo</span>
            <kbd className="neu-badge jv-num ml-auto" suppressHydrationWarning>{shortcut}</kbd>
          </button>

          <button
            type="button"
            onClick={() => createPage(null)}
            className="neu-btn jv-btn-primary ml-auto flex h-9 shrink-0 items-center gap-1.5 px-3.5 text-sm"
          >
            <Plus className="size-4" aria-hidden />
            <span className="hidden sm:inline">Nuova pagina</span>
          </button>
        </header>

        <div className="jv-stripe shrink-0" aria-hidden />

        {loadError && (
          <div className="flex items-center justify-between gap-3 bg-[var(--neu-accent-soft)] px-4 py-2 text-xs text-app-text">
            <span>{loadError}</span>
            <button type="button" onClick={() => setLoadError("")} className="underline">
              Chiudi
            </button>
          </div>
        )}

        <SidebarMobile
          slug={slug}
          user={user}
          currentWorkspace={currentWs}
          workspaces={workspaces}
          pages={pages}
          pageId={pageId}
          view={view}
          onNavigate={navigate}
          onSwitchWorkspace={(s) => window.location.assign(`/w/${s}`)}
          onCreatePage={createPage}
          onChanged={loadPages}
        />

        <div className="flex min-h-0 flex-1">
          <Sidebar
            slug={slug}
            user={user}
            currentWorkspace={currentWs}
            workspaces={workspaces}
            pages={pages}
            pageId={pageId}
            view={view}
            onNavigate={navigate}
            onSwitchWorkspace={(s) => window.location.assign(`/w/${s}`)}
            onCreatePage={createPage}
            onChanged={loadPages}
          />

          <main className="min-w-0 flex-1 overflow-y-auto bg-app-bg text-app-text">
            <ViewErrorBoundary key={`${view || ""}-${pageId || ""}`}>
              {view === "hub" && currentWs && (
                <HubView currentWorkspace={currentWs} onOpenPage={openPage} />
              )}
              {view === "trash" && currentWs && <TrashView workspaceId={currentWs.id} onChanged={loadPages} />}
              {view === "settings" && currentWs && (
                <SettingsView
                  workspace={currentWs}
                  onRefreshWorkspaces={async () => {
                    const d = await api<{ user: UserInfo; workspaces: WorkspaceInfo[] }>("/api/auth");
                    setWorkspaces(d.workspaces);
                  }}
                />
              )}
              {pageId && <PageView key={pageId} pageId={pageId} onChanged={loadPages} onNavigate={navigate} />}
              {!pageId && !view && (
                <div className="flex h-full flex-col items-center justify-center gap-5 px-6 text-center">
                  <div className="neu-panel max-w-sm px-8 py-7">
                    <p className="text-base font-semibold text-app-text">Apri una pagina per iniziare</p>
                    <p className="mt-1.5 text-xs leading-relaxed text-app-text2">
                      Scegli una pagina dalla barra laterale, cerca con la palette oppure crea la prima pagina di questo workspace.
                    </p>
                    <div className="mt-5 flex justify-center gap-2">
                      <a href={`/w/${slug}?view=hub`} onClick={(e) => { e.preventDefault(); navigate("?view=hub"); }} className="neu-btn whitespace-nowrap px-4 py-2 text-sm text-app-text2">
                        Le mie Task
                      </a>
                      <button type="button" onClick={() => createPage(null)} className="neu-btn jv-btn-primary whitespace-nowrap px-4 py-2 text-sm">
                        Crea una pagina
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </ViewErrorBoundary>
          </main>
        </div>
      </div>

      <CommandPalette
        open={searchOpen}
        onOpenChange={setSearchOpen}
        onNavigate={navigate}
        onCreatePage={() => createPage(null)}
      />

      {helpOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" role="dialog" aria-modal="true" aria-labelledby="nclone-keys-title">
          <div className="neu-panel w-full max-w-md p-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 id="nclone-keys-title" className="text-base font-semibold">Scorciatoie</h2>
              <button type="button" className="neu-icon" aria-label="Chiudi" onClick={() => setHelpOpen(false)}>×</button>
            </div>
            <ul className="space-y-2 text-sm text-app-text2">
              <li className="flex justify-between gap-4"><span>Cerca titoli e testo</span><kbd className="neu-badge jv-num">{shortcut}</kbd></li>
              <li className="flex justify-between gap-4"><span>Apri o chiudi la barra</span><kbd className="neu-badge jv-num">{shortcut.startsWith("⌘") ? "⌘\\" : "Ctrl \\"}</kbd></li>
              <li className="flex justify-between gap-4"><span>Muoviti tra le pagine</span><kbd className="neu-badge jv-num">↑ ↓</kbd></li>
              <li className="flex justify-between gap-4"><span>Comandi nell'editor</span><kbd className="neu-badge jv-num">/</kbd></li>
              <li className="flex justify-between gap-4"><span>Chiudi pannelli</span><kbd className="neu-badge jv-num">Esc</kbd></li>
              <li className="flex justify-between gap-4"><span>Questa lista</span><kbd className="neu-badge jv-num">?</kbd></li>
            </ul>
            <p className="mt-4 text-xs leading-relaxed text-app-text3">
              Su Windows e Linux i tasti sono Ctrl. Su Mac sono ⌘. Le frecce funzionano quando il focus è su un titolo nella barra laterale.
            </p>
          </div>
        </div>
      )}
      </MotionConfig>
    </TooltipProvider>
  );
}
