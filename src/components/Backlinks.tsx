"use client";

import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { api } from "./types";

/** «N backlink» sotto il titolo: pagine che contengono un link a questa. */
export default function Backlinks({ pageId, onNavigate }: { pageId: string; onNavigate: (q: string) => void }) {
  const [items, setItems] = useState<{ id: string; title: string; icon: string | null }[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let cancelled = false;
    api<{ id: string; title: string; icon: string | null }[]>(`/api/pages/${pageId}/backlinks`)
      .then((d) => { if (!cancelled) setItems(d); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [pageId]);
  if (items.length === 0) return null;
  return (
    <div className="-mt-3 mb-5 text-xs text-app-text3" data-testid="backlinks">
      <button type="button" onClick={() => setOpen(!open)} className="flex items-center gap-1 hover:text-app-accent" aria-expanded={open}>
        <ChevronRight className={`size-3 transition-transform ${open ? "rotate-90" : ""}`} aria-hidden />
        {items.length === 1 ? "1 backlink" : `${items.length} backlink`}
      </button>
      {open && (
        <ul className="mt-1.5 space-y-0.5 pl-4">
          {items.map((b) => (
            <li key={b.id}>
              <a
                href={`?p=${b.id}`}
                onClick={(e) => { e.preventDefault(); onNavigate(`?p=${b.id}`); }}
                className="inline-flex items-center gap-1 text-app-text2 hover:text-app-accent"
              >
                <span>{b.icon || "📄"}</span>
                <span className="underline decoration-app-border underline-offset-2">{b.title}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
