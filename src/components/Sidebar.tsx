"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { ROLE_LABEL } from "./MembersSection";
import NotificationsMenu from "./NotificationsMenu";
import {
  ChevronRight,
  FileText,
  FilePlus2,
  Home,
  ListChecks,
  Lock,
  MoreHorizontal,
  Plus,
  Settings,
  Table2,
  Trash2,
  Users,
} from "lucide-react";
import { PageNode, UserInfo, WorkspaceInfo } from "./types";
import { ConfirmDialog, InputDialog } from "./dialogs";
import { getBlockDrag, isBlockDragEvent } from "./editor/dragStore";

type DropZone = "before" | "after" | "inside";
const PAGE_DRAG_TYPE = "application/x-nclone-page";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

interface SidebarProps {
  slug: string;
  user: UserInfo | null;
  currentWorkspace?: WorkspaceInfo;
  workspaces: WorkspaceInfo[];
  pages: PageNode[];
  pageId: string | null;
  view: string | null;
  onNavigate: (query: string) => void;
  onSwitchWorkspace: (slug: string) => void;
  onCreatePage: (parentId: string | null, isDatabase?: boolean) => void;
  onChanged: () => void;
}

const initials = (name?: string) => {
  if (!name) return "—";
  const parts = name.trim().split(/\s+/);
  return parts.length > 1
    ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
    : parts[0].slice(0, 2).toUpperCase();
};

const VIS_META: Record<string, { icon: React.ReactNode; label: string }> = {
  PRIVATE: { icon: <Lock className="size-3" aria-hidden />, label: "Privata: la vedi solo tu" },
  RESTRICTED: { icon: <Users className="size-3" aria-hidden />, label: "Condivisa con utenti selezionati" },
};

/* ---------- Voce di navigazione ---------- */
function NavRow({
  icon,
  label,
  active,
  href,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  active?: boolean;
  href?: string;
  onClick: () => void;
}) {
  const className = `group relative flex h-9 w-full items-center gap-2.5 overflow-hidden whitespace-nowrap rounded-full px-2.5 text-sm transition-colors ${
    active ? "neu-active" : "text-app-text2 hover:text-app-accent"
  }`;
  const inner = (
    <>
      {active && (
        <motion.span
          layoutId="sb-active"
          className="jv-stripe-v absolute left-0 top-1/2 h-5 -translate-y-1/2"
          transition={{ type: "spring", stiffness: 420, damping: 34 }}
        />
      )}
      <span className="flex shrink-0 items-center justify-center [&_svg]:size-4">{icon}</span>
      <span className="truncate">{label}</span>
    </>
  );
  if (!href) {
    return (
      <button type="button" onClick={onClick} className={className} aria-current={active ? "page" : undefined}>
        {inner}
      </button>
    );
  }
  return (
    <a
      href={href}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        onClick();
      }}
      className={className}
      aria-current={active ? "page" : undefined}
    >
      {inner}
    </a>
  );
}

/* ---------- Nodo dell'albero pagine ---------- */
function TreeNode({
  node,
  childrenOf,
  depth,
  pageId,
  slug,
  onNavigate,
  onCreatePage,
  onRename,
  onDelete,
  onDuplicate,
  onFavorite,
  isFavorite,
  onMove,
  onDropOn,
}: {
  node: PageNode;
  childrenOf: Map<string | null, PageNode[]>;
  depth: number;
  pageId: string | null;
  slug: string;
  onNavigate: (query: string) => void;
  onCreatePage: (parentId: string | null) => void;
  onRename: (n: PageNode) => void;
  onDelete: (n: PageNode) => void;
  onDuplicate: (n: PageNode) => void;
  onFavorite: (n: PageNode) => void;
  isFavorite: (id: string) => boolean;
  onMove: (n: PageNode) => void;
  onDropOn: (target: PageNode, zone: DropZone, e: React.DragEvent) => void;
}) {
  const [open, setOpen] = useState(depth < 2);
  const [zone, setZone] = useState<DropZone | null>(null);
  const zoneFor = (e: React.DragEvent): DropZone | null => {
    const types = Array.from(e.dataTransfer.types);
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    if (types.includes(PAGE_DRAG_TYPE)) {
      if (y < 0.28) return "before";
      if (y > 0.72) return "after";
      return node.isDatabase ? (y < 0.5 ? "before" : "after") : "inside";
    }
    if (isBlockDragEvent(e)) return node.isDatabase ? null : "inside";
    return null;
  };
  const kids = childrenOf.get(node.id) ?? [];
  const active = pageId === node.id;
  const vis = node.visibility !== "WORKSPACE" ? VIS_META[node.visibility] : null;
  const href = `/w/${slug}?p=${node.id}`;

  return (
    <div>
      <div
        className={`group relative flex items-center gap-1 overflow-hidden whitespace-nowrap rounded-full py-1.5 pr-1.5 text-sm ${
          active ? "neu-active" : "text-app-text2 hover:text-app-accent"
        } ${zone === "inside" ? "nclone-sb-drop-inside" : ""}`}
        style={{ paddingLeft: depth * 14 + 8 }}
        data-page-id={node.id}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(PAGE_DRAG_TYPE, node.id);
          e.dataTransfer.setData("text/plain", node.title || "Senza titolo");
          e.dataTransfer.effectAllowed = "move";
        }}
        onDragOver={(e) => {
          const z = zoneFor(e);
          if (!z) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          if (z !== zone) setZone(z);
        }}
        onDragLeave={() => setZone(null)}
        onDrop={(e) => {
          const z = zoneFor(e);
          setZone(null);
          if (!z) return;
          e.preventDefault();
          e.stopPropagation();
          onDropOn(node, z, e);
        }}
      >
        {zone === "before" && <span className="nclone-sb-drop-line top-0" aria-hidden />}
        {zone === "after" && <span className="nclone-sb-drop-line bottom-0" aria-hidden />}
        {active && (
          <motion.span
            layoutId="sb-active"
            className="jv-stripe-v absolute left-0 top-1/2 h-5 -translate-y-1/2"
            transition={{ type: "spring", stiffness: 420, damping: 34 }}
          />
        )}
        {kids.length > 0 ? (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setOpen(!open); }}
            className="flex size-5 shrink-0 items-center justify-center text-app-text3 hover:text-app-accent"
            aria-label={open ? "Chiudi ramo" : "Apri ramo"}
            aria-expanded={open}
          >
            <ChevronRight className={`size-3.5 transition-transform ${open ? "rotate-90" : ""}`} aria-hidden />
          </button>
        ) : (
          <span className="size-5 shrink-0" />
        )}
        <a
          href={href}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          aria-current={active ? "page" : undefined}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            onNavigate(`?p=${node.id}`);
          }}
        >
          <span className="shrink-0 text-[13px]">
            {node.icon || (node.isDatabase ? <Table2 className="inline size-3.5" aria-hidden /> : <FileText className="inline size-3.5" aria-hidden />)}
          </span>
          <span className="truncate">{node.title}</span>
        </a>
        {vis && <span title={vis.label} className="shrink-0 text-app-text3">{vis.icon}</span>}
        <span className="row-actions shrink-0 items-center gap-0.5">
          {!node.isDatabase && (
            <button
              type="button"
              title="Nuova sottopagina"
              aria-label="Nuova sottopagina"
              onClick={(e) => { e.stopPropagation(); onCreatePage(node.id); }}
              className="flex size-5 items-center justify-center text-app-text3 hover:text-app-accent"
            >
              <Plus className="size-3.5" aria-hidden />
            </button>
          )}
          <button
            type="button"
            title="Rinomina"
            aria-label="Rinomina pagina"
            onClick={(e) => { e.stopPropagation(); onRename(node); }}
            className="flex size-5 items-center justify-center text-app-text3 hover:text-app-accent"
          >
            <span className="text-[11px]">Aa</span>
          </button>
          <button
            type="button"
            title="Altre azioni"
            aria-label="Altre azioni sulla pagina"
            onClick={(e) => e.stopPropagation()}
            className="flex size-5 items-center justify-center text-app-text3 hover:text-app-accent"
          >
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <span className="flex size-5 items-center justify-center"><MoreHorizontal className="size-3.5" aria-hidden /></span>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem onSelect={() => onFavorite(node)}>{isFavorite(node.id) ? "Rimuovi dai preferiti" : "Aggiungi ai preferiti"}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onDuplicate(node)}>Duplica</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onMove(node)}>Sposta</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => navigator.clipboard?.writeText(`${location.origin}/w/${slug}?p=${node.id}`)}>Copia link</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onRename(node)}>Rinomina</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => window.open(`/w/${slug}?p=${node.id}`, "_blank", "noopener")}>Apri in nuova scheda</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => onDelete(node)}>Elimina</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </button>
        </span>
      </div>
      {open && kids.map((k) => (
        <TreeNode
          key={k.id}
          node={k}
          childrenOf={childrenOf}
          depth={depth + 1}
          pageId={pageId}
          slug={slug}
          onNavigate={onNavigate}
          onCreatePage={onCreatePage}
          onRename={onRename}
          onDelete={onDelete}
          onDuplicate={onDuplicate}
          onFavorite={onFavorite}
          isFavorite={isFavorite}
          onMove={onMove}
          onDropOn={onDropOn}
        />
      ))}
    </div>
  );
}

/* ---------- Barra laterale desktop: sempre larga abbastanza da leggere i titoli ---------- */
export default function Sidebar(props: SidebarProps) {
  const { slug, user, currentWorkspace, workspaces, pages, pageId, view, onNavigate, onSwitchWorkspace, onCreatePage, onChanged } = props;

  const [renameTarget, setRenameTarget] = useState<PageNode | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PageNode | null>(null);
  const [newWsOpen, setNewWsOpen] = useState(false);
  const [moveTarget, setMoveTarget] = useState<PageNode | null>(null);
  const [width, setWidth] = useState(256);
  const asideRef = useRef<HTMLElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [favs, setFavs] = useState<string[]>([]);

  useEffect(() => {
    try { setFavs(JSON.parse(localStorage.getItem("nclone-favs") || "[]")); } catch { setFavs([]); }
    const onToggle = () => setCollapsed((v) => !v);
    document.addEventListener("nclone-toggle-sidebar", onToggle);
    return () => document.removeEventListener("nclone-toggle-sidebar", onToggle);
  }, []);

  const favSet = useMemo(() => new Set(favs), [favs]);
  const isFavorite = (id: string) => favSet.has(id);
  const toggleFav = (node: PageNode) => {
    setFavs((prev) => {
      const next = prev.includes(node.id) ? prev.filter((id) => id !== node.id) : [...prev, node.id];
      localStorage.setItem("nclone-favs", JSON.stringify(next));
      return next;
    });
  };
  const duplicate = async (node: PageNode) => {
    if (!currentWorkspace) return;
    const full = await fetch(`/api/pages/${node.id}`).then((r) => r.json());
    await fetch("/api/pages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        workspace_id: currentWorkspace.id,
        parent_id: node.parentId,
        title: `${node.title || "Senza titolo"} (copia)`,
        icon: node.icon,
        is_database: node.isDatabase,
        content: full.content || [],
        database_schema: full.databaseSchema,
      }),
    });
    onChanged();
  };

  const moveChoices = useMemo(() => {
    if (!moveTarget) return [{ value: "", label: "Radice del workspace" }];
    const banned = new Set<string>([moveTarget.id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const p of pages) {
        if (p.parentId && banned.has(p.parentId) && !banned.has(p.id)) {
          banned.add(p.id);
          grew = true;
        }
      }
    }
    return [
      { value: "", label: "Radice del workspace" },
      ...pages.filter((p) => !banned.has(p.id)).map((p) => ({
        value: p.id,
        label: `${p.icon ? `${p.icon} ` : ""}${p.title || "Senza titolo"}`,
      })),
    ];
  }, [moveTarget, pages]);

  const submitMove = async (values: Record<string, string>) => {
    const n = moveTarget;
    setMoveTarget(null);
    if (!n) return;
    await fetch(`/api/pages/${n.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parentId: values.parent || null }),
    });
    onChanged();
  };

  const childrenOf = useMemo(() => {
    const m = new Map<string | null, PageNode[]>();
    for (const p of pages) {
      const k = p.parentId ?? null;
      const a = m.get(k);
      if (a) a.push(p); else m.set(k, [p]);
    }
    return m;
  }, [pages]);
  const roots = childrenOf.get(null) ?? [];

  /** Drop sulla barra: riordino/cambio genitore di una pagina, oppure blocchi dell'editor spostati nella pagina. */
  const dropOn = async (target: PageNode, zone: DropZone, e: React.DragEvent) => {
    const dragId = e.dataTransfer.getData(PAGE_DRAG_TYPE);
    if (!dragId) {
      const drag = getBlockDrag();
      if (drag && zone === "inside") {
        await drag.moveTo(target.id);
        onChanged();
      }
      return;
    }
    if (dragId === target.id) return;
    // niente drop dentro un proprio discendente
    let cursor: string | null = target.id;
    while (cursor) {
      if (cursor === dragId) return;
      cursor = pages.find((p) => p.id === cursor)?.parentId ?? null;
    }
    const parentId = zone === "inside" ? target.id : target.parentId;
    const siblings = pages.filter((p) => p.parentId === parentId && p.id !== dragId).map((p) => p.id);
    if (zone === "inside") siblings.push(dragId);
    else siblings.splice(siblings.indexOf(target.id) + (zone === "after" ? 1 : 0), 0, dragId);
    const res = await fetch("/api/pages/reorder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parentId, orderedIds: siblings }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      alert(err.error || "Spostamento non riuscito");
    }
    onChanged();
  };
  const favoritePages = useMemo(() => pages.filter((p) => favSet.has(p.id)), [pages, favSet]);

  const rename = async (values: Record<string, string>) => {
    const n = renameTarget;
    if (!n) return;
    setRenameTarget(null);
    if (!values.title?.trim() || values.title === n.title) return;
    await fetch(`/api/pages/${n.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: values.title.trim() }),
    });
    onChanged();
  };

  const del = async () => {
    const n = deleteTarget;
    if (!n) return;
    setDeleteTarget(null);
    await fetch(`/api/pages/${n.id}`, { method: "DELETE" });
    onChanged();
    if (pageId === n.id) onNavigate("");
  };

  const createWs = async (values: Record<string, string>) => {
    if (!values.name?.trim()) return;
    setNewWsOpen(false);
    const ws = await fetch("/api/workspaces", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: values.name.trim() }),
    }).then((r) => r.json());
    onSwitchWorkspace(ws.slug);
  };

  const navItems: { icon: React.ReactNode; label: string; active?: boolean; href?: string; onClick: () => void }[] = [
    { icon: <Home />, label: "Home", active: !view && !pageId, href: `/w/${slug}`, onClick: () => onNavigate("") },
    { icon: <ListChecks />, label: "Le mie Task", active: view === "hub", href: `/w/${slug}?view=hub`, onClick: () => onNavigate("?view=hub") },
    { icon: <FilePlus2 />, label: "Nuova pagina", onClick: () => onCreatePage(null) },
    { icon: <Table2 />, label: "Nuovo database", onClick: () => onCreatePage(null, true) },
    { icon: <Trash2 />, label: "Cestino", active: view === "trash", href: `/w/${slug}?view=trash`, onClick: () => onNavigate("?view=trash") },
    { icon: <Settings />, label: "Impostazioni", active: view === "settings", href: `/w/${slug}?view=settings`, onClick: () => onNavigate("?view=settings") },
  ];

  return (
    <>
      <aside
        ref={asideRef}
        className={`neu-side relative hidden h-full shrink-0 flex-col overflow-hidden bg-app-sidebar text-app-text md:flex ${collapsed ? "md:hidden" : ""}`}
        style={{ width }}
        aria-label="Barra laterale"
      >
        <div className="px-2.5 pt-3 pb-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="flex h-9 w-full items-center gap-2.5 rounded-full px-1.5 text-sm text-app-text hover:text-app-accent"
                aria-label="Cambia workspace"
              >
                <span className="neu-raised flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-app-accent">
                  {currentWorkspace?.name?.[0]?.toUpperCase() || "·"}
                </span>
                <span className="truncate font-semibold">{currentWorkspace?.name || "Workspace"}</span>
                <ChevronRight className="ml-auto size-3.5 rotate-90 text-app-text3" aria-hidden />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-52">
              <DropdownMenuLabel>Workspace</DropdownMenuLabel>
              {workspaces.map((w) => (
                <DropdownMenuItem
                  key={w.id}
                  onClick={() => onSwitchWorkspace(w.slug)}
                  className={w.slug === currentWorkspace?.slug ? "font-semibold text-app-accent" : ""}
                >
                  <span className="truncate">{w.name}</span>
                  <span className="ml-auto text-[10px] text-app-text3">{(ROLE_LABEL[w.role] ?? w.role).toLowerCase()}</span>
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setNewWsOpen(true)}>
                <Plus aria-hidden />
                Nuovo workspace
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <nav className="flex flex-col gap-1 px-2.5 py-2" aria-label="Azioni">
          {navItems.map((it) => (
            <NavRow key={it.label} icon={it.icon} label={it.label} active={it.active} href={it.href} onClick={it.onClick} />
          ))}
          <NotificationsMenu slug={slug} onNavigate={onNavigate} />
        </nav>

        <div
          className="flex-1 overflow-y-auto overflow-x-hidden px-2.5 pb-4"
          onKeyDown={(e) => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
            const links = Array.from(e.currentTarget.querySelectorAll<HTMLAnchorElement>("a[href]"));
            const i = links.indexOf(document.activeElement as HTMLAnchorElement);
            if (i < 0 || links.length === 0) return;
            e.preventDefault();
            const next = e.key === "Home" ? 0 : e.key === "End" ? links.length - 1 : i + (e.key === "ArrowDown" ? 1 : -1);
            links[Math.max(0, Math.min(links.length - 1, next))]?.focus();
          }}
        >
          {favoritePages.length > 0 && (
            <>
              <p className="jv-label px-1.5 pt-1 pb-1.5 text-[11px] text-app-text3">Preferiti</p>
              {favoritePages.map((n) => (
                <a key={n.id} href={`/w/${slug}?p=${n.id}`} onClick={(e) => { e.preventDefault(); onNavigate(`?p=${n.id}`); }} className="flex items-center gap-1.5 rounded-full px-2 py-1.5 text-sm text-app-text2 hover:text-app-accent">
                  <span className="truncate">{n.icon || "📄"} {n.title || "Senza titolo"}</span>
                </a>
              ))}
            </>
          )}
          <p className="jv-label px-1.5 pt-1 pb-1.5 text-[11px] text-app-text3">Pagine</p>
          {roots.map((n) => (
            <TreeNode
              key={n.id}
              node={n}
              childrenOf={childrenOf}
              depth={0}
              pageId={pageId}
              slug={slug}
              onNavigate={onNavigate}
              onCreatePage={(pid) => onCreatePage(pid)}
              onRename={setRenameTarget}
              onDelete={setDeleteTarget}
              onDuplicate={duplicate}
              onFavorite={toggleFav}
              isFavorite={isFavorite}
              onMove={setMoveTarget}
              onDropOn={dropOn}
            />
          ))}
          {roots.length === 0 && (
            <p className="px-1.5 text-xs leading-relaxed text-app-text3">
              Nessuna pagina in questo workspace. Creane una con &quot;Nuova pagina&quot;.
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 px-2.5 py-3">
          <span className="neu-raised flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-app-accent" aria-hidden>
            {initials(user?.name)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{user?.name}</p>
            <p className="truncate text-[11px] text-app-text3">{user?.email}</p>
          </div>
          <button
            type="button"
            className="neu-btn shrink-0 px-2 py-1 text-[11px] text-app-text3"
            onClick={() => document.dispatchEvent(new CustomEvent("nclone-help"))}
          >
            Tasti
          </button>
        </div>
      </aside>
      {!collapsed && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Ridimensiona la barra laterale"
          title="Trascina per ridimensionare. Ctrl+\\ chiude la barra."
          className="hidden w-1 cursor-col-resize bg-transparent hover:bg-app-accent/30 md:block"
          onMouseDown={(e) => {
            e.preventDefault();
            const startX = e.clientX;
            const startW = width;
            // durante il trascinamento si cambia solo lo stile: l'albero non si ridisegna a ogni movimento
            let next = startW;
            const move = (ev: MouseEvent) => {
              next = Math.min(440, Math.max(200, startW + ev.clientX - startX));
              if (asideRef.current) asideRef.current.style.width = `${next}px`;
            };
            const up = () => {
              setWidth(next);
              window.removeEventListener("mousemove", move);
              window.removeEventListener("mouseup", up);
            };
            window.addEventListener("mousemove", move);
            window.addEventListener("mouseup", up);
          }}
        />
      )}

      <InputDialog
        open={!!renameTarget}
        title="Rinomina pagina"
        fields={[{ key: "title", label: "Titolo", initial: renameTarget?.title, placeholder: "Titolo della pagina" }]}
        onClose={() => setRenameTarget(null)}
        onSubmit={rename}
      />

      <ConfirmDialog
        open={!!deleteTarget}
        title="Spostare nel cestino?"
        body={`"${deleteTarget?.title}" verrà spostata nel cestino. Potrai ripristinarla finché non la elimini definitivamente.`}
        confirmLabel="Sposta nel cestino"
        onClose={() => setDeleteTarget(null)}
        onConfirm={del}
      />

      <InputDialog
        open={!!moveTarget}
        title="Sposta pagina"
        description="Scegli dove metterla. Le sottopagine della pagina stessa non sono selezionabili."
        fields={[{ key: "parent", label: "Destinazione", type: "select", initial: moveTarget?.parentId || "", options: moveChoices }]}
        submitLabel="Sposta"
        onClose={() => setMoveTarget(null)}
        onSubmit={submitMove}
      />

      <InputDialog
        open={newWsOpen}
        title="Nuovo workspace"
        description="Un workspace è isolato: pagine, database e membri sono separati dagli altri."
        fields={[{ key: "name", label: "Nome", placeholder: "Es. Turbo Holding" }]}
        submitLabel="Crea"
        onClose={() => setNewWsOpen(false)}
        onSubmit={createWs}
      />
    </>
  );
}

function go(e: React.MouseEvent, fn: () => void) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  e.preventDefault();
  fn();
}

/* ---------- Mobile: la barra diventa una riga di schede scorrevoli ---------- */
export function SidebarMobile({ slug, currentWorkspace, workspaces, pages, pageId, view, onNavigate, onSwitchWorkspace, onCreatePage }: SidebarProps) {
  const roots = useMemo(() => pages.filter((p) => !p.parentId), [pages]);
  const [favs, setFavs] = useState<string[]>([]);
  useEffect(() => {
    try { setFavs(JSON.parse(localStorage.getItem("nclone-favs") || "[]")); } catch { setFavs([]); }
  }, [pageId]);
  const favoritePages = useMemo(() => pages.filter((p) => favs.includes(p.id)), [pages, favs]);
  // percorso fino alla pagina aperta e sue sottopagine
  const trail = useMemo(() => {
    const out: PageNode[] = [];
    let cur = pages.find((p) => p.id === pageId);
    while (cur) { out.unshift(cur); const pid: string | null = cur.parentId; cur = pid ? pages.find((p) => p.id === pid) : undefined; }
    return out;
  }, [pages, pageId]);
  const children = useMemo(() => (pageId ? pages.filter((p) => p.parentId === pageId) : []), [pages, pageId]);
  const pageChip = (n: PageNode) => (
    <a key={n.id} href={`/w/${slug}?p=${n.id}`} onClick={(e) => go(e, () => onNavigate(`?p=${n.id}`))} className={chip(pageId === n.id)}>
      <span className="text-[13px] leading-none">
        {n.icon || (n.isDatabase ? <Table2 className="inline size-3.5" aria-hidden /> : <FileText className="inline size-3.5" aria-hidden />)}
      </span>
      <span className="max-w-40 truncate">{n.title || "Senza titolo"}</span>
    </a>
  );

  const chip = (active: boolean) =>
    `neu-btn flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap px-3 py-1.5 text-xs ${active ? "neu-active" : "text-app-text2"}`;

  return (
    <nav
      className="flex gap-2 overflow-x-auto px-4 pb-2 md:hidden"
      aria-label="Navigazione compatta"
      onKeyDown={(e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
        const links = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("a[href], button"));
        const i = links.indexOf(document.activeElement as HTMLElement);
        if (i < 0 || links.length === 0) return;
        e.preventDefault();
        const next = e.key === "Home" ? 0 : e.key === "End" ? links.length - 1 : i + (e.key === "ArrowRight" ? 1 : -1);
        links[Math.max(0, Math.min(links.length - 1, next))]?.focus();
      }}
    >
      {workspaces.length > 1 && (
        <select
          value={slug}
          onChange={(e) => onSwitchWorkspace(e.target.value)}
          aria-label="Cambia workspace"
          data-testid="mobile-ws-select"
          className="neu-btn min-h-9 shrink-0 px-3 text-xs text-app-text2 outline-none"
        >
          {workspaces.map((w) => <option key={w.slug} value={w.slug}>{w.name}</option>)}
        </select>
      )}
      <a href={`/w/${slug}`} onClick={(e) => go(e, () => onNavigate(""))} className={chip(!view && !pageId)}>
        <Home className="size-3.5" aria-hidden /> Home
      </a>
      <a href={`/w/${slug}?view=hub`} onClick={(e) => go(e, () => onNavigate("?view=hub"))} className={chip(view === "hub")}>
        <ListChecks className="size-3.5" aria-hidden /> Le mie Task
      </a>
      <button type="button" onClick={() => onCreatePage(null)} className={chip(false)}>
        <FilePlus2 className="size-3.5" aria-hidden /> Nuova pagina
      </button>
      <button type="button" onClick={() => onCreatePage(null, true)} className={chip(false)}>
        <Table2 className="size-3.5" aria-hidden /> Nuovo database
      </button>
      <a href={`/w/${slug}?view=trash`} onClick={(e) => go(e, () => onNavigate("?view=trash"))} className={chip(view === "trash")}>
        <Trash2 className="size-3.5" aria-hidden /> Cestino
      </a>
      <a href={`/w/${slug}?view=settings`} onClick={(e) => go(e, () => onNavigate("?view=settings"))} className={chip(view === "settings")}>
        <Settings className="size-3.5" aria-hidden /> Impostazioni
      </a>
      {favoritePages.length > 0 && <span className="mx-1 w-px shrink-0 bg-app-border" aria-hidden />}
      {favoritePages.map((n) => <span key={`fav-${n.id}`} className="contents" data-testid="mobile-fav">{pageChip(n)}</span>)}
      {trail.length > 0 && <span className="mx-1 w-px shrink-0 bg-app-border" aria-hidden />}
      {trail.map((n) => <span key={`tr-${n.id}`} className="contents">{pageChip(n)}</span>)}
      {children.map((n) => <span key={`ch-${n.id}`} className="contents" data-testid="mobile-child">{pageChip(n)}</span>)}
      {currentWorkspace && <span className="mx-1 w-px shrink-0 bg-app-border" aria-hidden />}
      {roots.map((n) => pageChip(n))}
      {roots.length === 0 && (
        <span className="neu-badge shrink-0">Nessuna pagina</span>
      )}
    </nav>
  );
}

