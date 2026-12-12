"use client";

import { useRef, useState } from "react";
import { ImageIcon } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { InputDialog } from "./dialogs";
import { COVER_GRADIENTS, coverStyle } from "@/lib/cover";

/** Copertina della pagina, come in Notion: in cima, con «Cambia» e «Rimuovi» al passaggio del mouse. */
export default function PageCover({
  cover,
  pageId,
  canWrite,
  onChange,
}: {
  cover: string | null;
  pageId: string;
  canWrite: boolean;
  onChange: (cover: string | null) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [err, setErr] = useState("");

  const upload = async (f: File | undefined) => {
    if (!f) return;
    setErr("");
    const fd = new FormData();
    fd.append("file", f);
    fd.append("pageId", pageId);
    const res = await fetch("/api/files", { method: "POST", body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setErr(data.error || "Caricamento non riuscito"); return; }
    onChange(data.url);
  };

  const menu = (label: string) => (
    <DropdownMenu>
      <DropdownMenuTrigger className="neu-btn flex h-7 items-center gap-1.5 px-2.5 text-xs text-app-text2" aria-label={label}>
        <ImageIcon className="size-3.5" aria-hidden />
        {label}
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <div className="grid grid-cols-3 gap-1.5 p-2" role="group" aria-label="Colori">
          {COVER_GRADIENTS.map((g, i) => (
            <button
              key={g}
              type="button"
              aria-label={`Colore ${i + 1}`}
              onClick={() => onChange(`grad:${i}`)}
              className="h-8 w-14 rounded-md"
              style={{ background: g }}
            />
          ))}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => fileRef.current?.click()}>Carica immagine…</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setLinkOpen(true)}>Link a un&apos;immagine…</DropdownMenuItem>
        {cover && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onChange(null)}>Rimuovi copertina</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <>
      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/avif" hidden aria-label="Carica copertina" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
      {cover ? (
        <div className="group relative -mx-6 -mt-8 mb-6 h-44 md:-mx-16 md:h-56" style={coverStyle(cover)} data-testid="page-cover">
          {canWrite && <div className="absolute bottom-3 right-4 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">{menu("Cambia copertina")}</div>}
        </div>
      ) : (
        canWrite && <div className="mb-2 flex h-7 items-center gap-2">{menu("Aggiungi copertina")}</div>
      )}
      {err && <p className="mb-2 text-xs text-red-600">{err}</p>}
      <InputDialog
        open={linkOpen}
        title="Copertina da link"
        fields={[{ key: "url", label: "URL dell'immagine", placeholder: "https://…" }]}
        onClose={() => setLinkOpen(false)}
        onSubmit={(v) => {
          setLinkOpen(false);
          const u = v.url?.trim();
          if (u && /^https?:\/\//i.test(u)) onChange(u);
        }}
      />
    </>
  );
}
