"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Bell } from "lucide-react";

interface Item {
  id: string;
  kind: string;
  text: string;
  read: boolean;
  createdAt: string;
  pageId: string | null;
  workspaceSlug: string | null;
}

/** Campanella nella barra laterale: menzioni, risposte, nuovi membri. Aggiorna ogni minuto. */
export default function NotificationsMenu({ slug, onNavigate }: { slug: string; onNavigate: (q: string) => void }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [unread, setUnread] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/notifications");
    if (!r.ok) return;
    const d = (await r.json()) as { unread: number; items: Item[] };
    setItems(d.items);
    setUnread(d.unread);
  }, []);

  useEffect(() => {
    load().catch(() => {});
    const t = setInterval(() => { if (!document.hidden) load().catch(() => {}); }, 60_000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);

  const markRead = async (ids?: string[]) => {
    await fetch("/api/notifications", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(ids ? { ids } : {}) });
    await load();
  };

  const openItem = (n: Item) => {
    if (!n.read) void markRead([n.id]);
    setOpen(false);
    if (!n.pageId) return;
    if (n.workspaceSlug && n.workspaceSlug !== slug) window.location.href = `/w/${n.workspaceSlug}?p=${n.pageId}`;
    else onNavigate(`?p=${n.pageId}`);
  };

  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        onClick={() => { setOpen((o) => !o); if (!open) load().catch(() => {}); }}
        aria-expanded={open}
        aria-label={unread ? `Notifiche, ${unread} non lette` : "Notifiche"}
        data-testid="notifications-button"
        className="group relative flex h-9 w-full items-center gap-2.5 overflow-hidden whitespace-nowrap rounded-full px-2.5 text-sm text-app-text2 transition-colors hover:text-app-accent"
      >
        <span className="flex size-4 shrink-0 items-center justify-center [&_svg]:size-4"><Bell /></span>
        <span className="truncate">Notifiche</span>
        {unread > 0 && (
          <span className="jv-num ml-auto rounded-full px-1.5 text-[10px] font-semibold text-white" style={{ background: "var(--app-accent)" }}>
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="neu-panel absolute left-0 right-0 z-40 mt-1 max-h-96 overflow-y-auto p-2" role="dialog" aria-label="Notifiche" data-testid="notifications-panel">
          <div className="mb-1 flex items-center justify-between px-1">
            <span className="jv-label text-[11px]">Notifiche</span>
            {unread > 0 && (
              <button type="button" onClick={() => markRead()} className="text-[11px] text-app-text3 hover:text-app-accent">
                Segna tutte come lette
              </button>
            )}
          </div>
          {items.length === 0 && <p className="px-1 py-3 text-xs text-app-text3">Nessuna notifica.</p>}
          {items.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => openItem(n)}
              className={`block w-full rounded-lg px-2 py-1.5 text-left text-xs leading-snug hover:text-app-accent ${n.read ? "text-app-text3" : "text-app-text"}`}
            >
              {!n.read && <span className="mr-1.5 inline-block size-1.5 rounded-full align-middle" style={{ background: "var(--app-accent)" }} />}
              {n.text}
              <span className="mt-0.5 block text-[10px] text-app-text3">{new Date(n.createdAt).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" })}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
