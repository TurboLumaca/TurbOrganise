"use client";

import { usePages } from "./PagesContext";
import { useEffect, useRef, useState } from "react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "./ui/command";
import { FileText, ListChecks, Plus, Table2, Trash2, Settings } from "lucide-react";

/** Filtro per sottostringhe, senza distinzione di maiuscole e accenti (il fuzzy di default dà falsi positivi). */
const norm = (s: string) =>
  s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

const commandFilter = (value: string, search: string) =>
  norm(value).includes(norm(search)) ? 1 : -1;

interface SearchResult {
  id: string;
  title: string;
  icon: string | null;
  isDatabase: boolean;
  workspace: string;
  slug: string;
  snippet?: string;
  parentTitle?: string | null;
  author?: string | null;
  updatedAt?: string;
}

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const DATE_PRESETS = [
  { id: "", label: "Qualsiasi data" },
  { id: "1", label: "Oggi" },
  { id: "7", label: "Ultimi 7 giorni" },
  { id: "30", label: "Ultimi 30 giorni" },
  { id: "365", label: "Ultimo anno" },
];

export default function CommandPalette({
  open,
  onOpenChange,
  onNavigate,
  onOpenPage,
  onCreatePage,
  workspaceId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onNavigate: (query: string) => void;
  /** apre un risultato nel suo workspace (la ricerca copre tutti i workspace) */
  onOpenPage: (slug: string, id: string) => void;
  onCreatePage: () => void;
  workspaceId?: string;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [author, setAuthor] = useState("");
  const [range, setRange] = useState("");
  const [parent, setParent] = useState("");
  const [users, setUsers] = useState<{ id: string; name: string }[]>([]);
  const { pages, reload } = usePages();

  // Opzioni dei filtri (autore e pagina madre) dal workspace corrente
  useEffect(() => {
    if (!open) return;
    reload(); // l'albero può essere cambiato altrove (per es. da Claude via MCP)
    let cancelled = false;
    // membri del workspace corrente (non del primo della lista), senza ricaricare /api/auth
    if (workspaceId) {
      fetch(`/api/users?workspace_id=${workspaceId}`)
        .then((r) => (r.ok ? r.json() : []))
        .then((u) => { if (!cancelled) setUsers(u); })
        .catch(() => {});
    }
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload cambia a ogni render; serve solo all apertura
  }, [open, workspaceId]);

  // Ricerca pagine via API con debounce
  useEffect(() => {
    if (!open) return;
    if (timer.current) clearTimeout(timer.current);
    // una risposta lenta di una ricerca vecchia non sovrascrive quella nuova
    const ctrl = new AbortController();
    timer.current = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q });
        if (author) params.set("author", author);
        if (parent) params.set("parent", parent);
        if (range) {
          const d = new Date();
          d.setDate(d.getDate() - (Number(range) - 1));
          params.set("from", isoDay(d));
        }
        const res = await fetch(`/api/search?${params}`, { signal: ctrl.signal });
        if (res.ok) setResults(await res.json());
      } catch {
        if (!ctrl.signal.aborted) setResults([]);
      }
    }, 200);
    return () => {
      ctrl.abort();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [q, open, author, range, parent]);

  useEffect(() => {
    if (!open) {
      setQ("");
      setResults([]);
      setAuthor("");
      setRange("");
      setParent("");
    }
  }, [open]);

  const go = (query: string) => {
    onOpenChange(false);
    onNavigate(query);
  };

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} filter={commandFilter}>
      <CommandInput
        value={q}
        onValueChange={setQ}
        placeholder="Cerca nei titoli e nel testo delle pagine"
      />
      <div className="flex flex-wrap gap-2 px-3 pb-2 text-xs" data-testid="search-filters" onKeyDown={(e) => e.stopPropagation()}>
        <select aria-label="Autore" data-testid="search-author" className="neu-btn px-2 py-1" value={author} onChange={(e) => setAuthor(e.target.value)}>
          <option value="">Qualsiasi autore</option>
          {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
        <select aria-label="Data di modifica" data-testid="search-date" className="neu-btn px-2 py-1" value={range} onChange={(e) => setRange(e.target.value)}>
          {DATE_PRESETS.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
        </select>
        <select aria-label="Dentro la pagina" data-testid="search-parent" className="neu-btn max-w-56 px-2 py-1" value={parent} onChange={(e) => setParent(e.target.value)}>
          <option value="">In tutte le pagine</option>
          {pages.map((p) => <option key={p.id} value={p.id}>Dentro: {p.title || "Senza titolo"}</option>)}
        </select>
      </div>
      <CommandList>
        <CommandEmpty>Nessun risultato.</CommandEmpty>

        <CommandGroup heading="Pagine">
          {results.map((r) => (
            <CommandItem
              key={r.id}
              value={`${r.title} ${r.workspace} ${r.snippet || ""} ${q}`}
              keywords={[r.workspace, r.snippet || "", r.isDatabase ? "database" : "pagina", q]}
              onSelect={() => {
                onOpenChange(false);
                onOpenPage(r.slug, r.id);
              }}
            >
              {r.isDatabase ? (
                <Table2 aria-hidden />
              ) : (
                <FileText aria-hidden />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate">{r.title || "Senza titolo"}</span>
                {r.snippet ? <span className="block truncate text-[11px] text-app-text3">{r.snippet}</span> : null}
                {(r.parentTitle || r.author) && (
                  <span className="block truncate text-[10px] text-app-text3">
                    {[r.parentTitle ? `in ${r.parentTitle}` : "", r.author ? `di ${r.author}` : "", r.updatedAt ? new Date(r.updatedAt).toLocaleDateString("it-IT") : ""].filter(Boolean).join(" · ")}
                  </span>
                )}
              </span>
              <span className="text-[11px] text-app-text3">{r.workspace}</span>
            </CommandItem>
          ))}
          {results.length === 0 && q.trim() === "" && (
            <p className="px-3 py-2 text-xs text-app-text3">
              Scrivi per cercare in tutti i workspace.
            </p>
          )}
        </CommandGroup>

        <CommandSeparator />

        <CommandGroup heading="Viste">
          <CommandItem
            value="Home personale Task di tutti i workspace"
            keywords={["task", "home", "hub", "le mie task"]}
            onSelect={() => go("?view=hub")}
          >
            <ListChecks aria-hidden />
            <span>Home personale</span>
          </CommandItem>
          <CommandItem value="Cestino" onSelect={() => go("?view=trash")}>
            <Trash2 aria-hidden />
            <span>Cestino</span>
          </CommandItem>
          <CommandItem value="Impostazioni" keywords={["mcp", "token", "membri"]} onSelect={() => go("?view=settings")}>
            <Settings aria-hidden />
            <span>Impostazioni</span>
          </CommandItem>
        </CommandGroup>

        <CommandGroup heading="Azioni">
          <CommandItem
            value="Nuova pagina"
            keywords={["crea", "template"]}
            onSelect={() => {
              onOpenChange(false);
              onCreatePage();
            }}
          >
            <Plus aria-hidden />
            <span>Nuova pagina</span>
          </CommandItem>
        </CommandGroup>
      </CommandList>
      <div className="flex items-center gap-4 border-t border-transparent px-4 py-2.5 text-[11px] text-app-text3">
        <span className="flex items-center gap-1.5">
          <kbd className="neu-badge jv-num">Invio</kbd> apri
        </span>
        <span className="flex items-center gap-1.5">
          <kbd className="neu-badge jv-num">Esc</kbd> chiudi
        </span>
      </div>
    </CommandDialog>
  );
}
