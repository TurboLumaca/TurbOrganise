"use client";

import { useMemo, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Copy, FolderInput, Home, ListChecks, LogOut, Menu, Pencil, Settings, Star, Trash2, X } from "lucide-react";
import { ConfirmDialog, InputDialog } from "./dialogs";
import type { PageNode, UserInfo, WorkspaceInfo } from "./types";

/** Menu a cassetto per mobile: azioni sulla pagina aperta (rinomina, duplica, sposta, elimina), pagine di servizio e profilo/Esci. */
export default function MobileMenu({
  user, currentWorkspace, pages, pageId, onNavigate, onChanged,
}: {
  user: UserInfo | null;
  currentWorkspace?: WorkspaceInfo;
  pages: PageNode[];
  pageId: string | null;
  onNavigate: (query: string) => void;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [favs, setFavs] = useState<string[]>([]);
  const page = pages.find((p) => p.id === pageId) || null;

  const onOpenChange = (v: boolean) => {
    setOpen(v);
    if (v) {
      try { setFavs(JSON.parse(localStorage.getItem("nclone-favs") || "[]")); } catch { setFavs([]); }
    }
  };
  const go = (query: string) => { setOpen(false); onNavigate(query); };
  const act = (fn: () => void) => { setOpen(false); fn(); };

  const isFav = !!page && favs.includes(page.id);
  const toggleFav = () => {
    if (!page) return;
    const next = isFav ? favs.filter((i) => i !== page.id) : [...favs, page.id];
    localStorage.setItem("nclone-favs", JSON.stringify(next));
    setFavs(next);
    setOpen(false);
  };

  const duplicate = async () => {
    if (!page || !currentWorkspace) return;
    const full = await fetch(`/api/pages/${page.id}`).then((r) => r.json());
    await fetch("/api/pages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        workspace_id: currentWorkspace.id,
        parent_id: page.parentId,
        title: `${page.title || "Senza titolo"} (copia)`,
        icon: page.icon,
        is_database: page.isDatabase,
        content: full.content || [],
        database_schema: full.databaseSchema,
      }),
    });
    onChanged();
  };

  const rename = async (values: Record<string, string>) => {
    setRenameOpen(false);
    if (!page || !values.title?.trim() || values.title === page.title) return;
    await fetch(`/api/pages/${page.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: values.title.trim() }) });
    onChanged();
  };

  const moveChoices = useMemo(() => {
    if (!page) return [{ value: "", label: "Radice del workspace" }];
    const banned = new Set<string>([page.id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const p of pages) {
        if (p.parentId && banned.has(p.parentId) && !banned.has(p.id)) { banned.add(p.id); grew = true; }
      }
    }
    return [
      { value: "", label: "Radice del workspace" },
      ...pages.filter((p) => !banned.has(p.id)).map((p) => ({ value: p.id, label: `${p.icon ? `${p.icon} ` : ""}${p.title || "Senza titolo"}` })),
    ];
  }, [page, pages]);

  const move = async (values: Record<string, string>) => {
    setMoveOpen(false);
    if (!page) return;
    await fetch(`/api/pages/${page.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ parentId: values.parent || null }) });
    onChanged();
  };

  const del = async () => {
    setDeleteOpen(false);
    if (!page) return;
    await fetch(`/api/pages/${page.id}`, { method: "DELETE" });
    onChanged();
    onNavigate("");
  };

  const logout = async () => {
    await fetch("/api/auth", { method: "DELETE" });
    window.location.href = "/login";
  };

  const item = "flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm text-app-text2 hover:text-app-accent [&_svg]:size-4 [&_svg]:shrink-0";
  const canWrite = !!page && page.canWrite !== false;

  return (
    <>
      <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
        <DialogPrimitive.Trigger
          className="neu-btn flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap px-3 py-1.5 text-xs text-app-text2"
          data-testid="mobile-menu-button"
        >
          <Menu className="size-3.5" aria-hidden /> Menu
        </DialogPrimitive.Trigger>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="anim-fade-in fixed inset-0 z-50 bg-[#2f3138]/40" />
          <DialogPrimitive.Content
            data-testid="mobile-menu"
            aria-describedby={undefined}
            className="anim-slide-in-left fixed bottom-0 left-0 top-0 z-50 flex w-[min(20rem,86vw)] flex-col bg-app-bg text-app-text shadow-[8px_0_16px_-8px_rgba(0,0,0,0.35)]"
          >
            <div className="flex items-center gap-2 px-4 py-3">
              <DialogPrimitive.Title className="min-w-0 flex-1 truncate text-sm font-semibold">{currentWorkspace?.name || "Menu"}</DialogPrimitive.Title>
              <DialogPrimitive.Close className="neu-icon flex size-9 items-center justify-center rounded-full text-app-text3" aria-label="Chiudi il menu">
                <X className="size-4" aria-hidden />
              </DialogPrimitive.Close>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
              {page && (
                <section aria-label="Pagina corrente">
                  <p className="truncate px-3 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-app-text3">{page.icon} {page.title || "Senza titolo"}</p>
                  <button type="button" className={item} onClick={toggleFav} data-testid="mm-favorite"><Star aria-hidden />{isFav ? "Togli dai preferiti" : "Aggiungi ai preferiti"}</button>
                  {canWrite && (
                    <>
                      <button type="button" className={item} onClick={() => act(() => setRenameOpen(true))} data-testid="mm-rename"><Pencil aria-hidden />Rinomina</button>
                      <button type="button" className={item} onClick={() => act(() => void duplicate())} data-testid="mm-duplicate"><Copy aria-hidden />Duplica</button>
                      <button type="button" className={item} onClick={() => act(() => setMoveOpen(true))} data-testid="mm-move"><FolderInput aria-hidden />Sposta in…</button>
                      <button type="button" className={item} onClick={() => act(() => setDeleteOpen(true))} data-testid="mm-delete"><Trash2 aria-hidden />Elimina</button>
                    </>
                  )}
                </section>
              )}
              <section aria-label="Navigazione" className="mt-2 border-t border-app-border pt-2">
                <button type="button" className={item} onClick={() => go("")}><Home aria-hidden />Home</button>
                <button type="button" className={item} onClick={() => go("?view=hub")}><ListChecks aria-hidden />Home personale</button>
                <button type="button" className={item} onClick={() => go("?view=trash")}><Trash2 aria-hidden />Cestino</button>
                <button type="button" className={item} onClick={() => go("?view=settings")}><Settings aria-hidden />Impostazioni e profilo</button>
              </section>
            </div>
            <div className="flex items-center gap-2 border-t border-app-border px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{user?.name}</p>
                <p className="truncate text-[11px] text-app-text3">{user?.email}</p>
              </div>
              <button type="button" onClick={() => void logout()} className="neu-btn flex min-h-9 items-center gap-1.5 px-3 text-xs text-app-text2" data-testid="mm-logout">
                <LogOut className="size-3.5" aria-hidden />Esci
              </button>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      <InputDialog
        open={renameOpen}
        title="Rinomina pagina"
        fields={[{ key: "title", label: "Titolo", initial: page?.title, placeholder: "Titolo della pagina" }]}
        onClose={() => setRenameOpen(false)}
        onSubmit={rename}
      />
      <InputDialog
        open={moveOpen}
        title="Sposta pagina"
        description="Scegli dove metterla. Le sottopagine della pagina stessa non sono selezionabili."
        fields={[{ key: "parent", label: "Destinazione", type: "select", initial: page?.parentId || "", options: moveChoices }]}
        submitLabel="Sposta"
        onClose={() => setMoveOpen(false)}
        onSubmit={move}
      />
      <ConfirmDialog
        open={deleteOpen}
        title="Spostare nel cestino?"
        body={`"${page?.title}" verrà spostata nel cestino. Potrai ripristinarla finché non la elimini definitivamente.`}
        confirmLabel="Sposta nel cestino"
        onClose={() => setDeleteOpen(false)}
        onConfirm={del}
      />
    </>
  );
}
