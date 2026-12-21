"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ListFilter, Plus, Search, SlidersHorizontal, Trash2, X } from "lucide-react";
import type { DbColumn } from "../types";
import Popover, { PopItem } from "./Popover";
import PropIcon from "./PropIcon";
import {
  filterLabel, newId, OP_LABEL, opNeedsValue, opsFor, TITLE,
  type DbFilter, type DbSort, type FilterOp,
} from "./viewModel";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";

export type PopState =
  | { kind: "addFilter"; anchor: HTMLElement }
  | { kind: "sort"; anchor: HTMLElement }
  | { kind: "filter"; id: string; anchor: HTMLElement | null }
  | null;

const colType = (columns: DbColumn[], name: string) => columns.find((c) => c.name === name)?.type ?? "title";

/** Strumenti a destra della barra delle viste: Filtro, Ordina, Cerca, Impostazioni, Nuovo. */
export function ToolbarRight({
  filters,
  sorts,
  query,
  onQuery,
  pop,
  setPop,
  settingsOpen,
  onToggleSettings,
  canWrite,
  onNewRow,
  onNewProp,
}: {
  filters: DbFilter[];
  sorts: DbSort[];
  query: string;
  onQuery: (q: string) => void;
  pop: PopState;
  setPop: (p: PopState) => void;
  settingsOpen: boolean;
  onToggleSettings: () => void;
  canWrite: boolean;
  onNewRow: () => void;
  onNewProp?: () => void;
}) {
  const [searchOpen, setSearchOpen] = useState(!!query);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (searchOpen) searchRef.current?.focus(); }, [searchOpen]);
  const activeFilters = filters.filter((f) => !opNeedsValue(f.op) || f.value.trim()).length;

  return (
    <>
      <button
        type="button"
        className="db-tool"
        aria-label="Filtro"
        title="Filtro"
        data-active={activeFilters > 0 || undefined}
        aria-expanded={pop?.kind === "addFilter"}
        onClick={(e) => setPop(pop?.kind === "addFilter" ? null : { kind: "addFilter", anchor: e.currentTarget })}
      >
        <ListFilter className="size-4" aria-hidden />
      </button>
      <button
        type="button"
        className="db-tool"
        aria-label="Ordina"
        title="Ordina"
        data-active={sorts.length > 0 || undefined}
        aria-expanded={pop?.kind === "sort"}
        onClick={(e) => setPop(pop?.kind === "sort" ? null : { kind: "sort", anchor: e.currentTarget })}
      >
        <ArrowUpDown className="size-4" aria-hidden />
      </button>
      {searchOpen || query ? (
        <label className="flex h-7 items-center gap-1 rounded-md px-1.5 text-app-text3 hover:bg-[var(--db-hover)]">
          <Search className="size-4 shrink-0" aria-hidden />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onBlur={() => { if (!query) setSearchOpen(false); }}
            onKeyDown={(e) => { if (e.key === "Escape") { onQuery(""); setSearchOpen(false); } }}
            placeholder="Cerca…"
            aria-label="Cerca nel database"
            className="neu-bare w-32 bg-transparent text-sm text-app-text outline-none"
          />
          {query && (
            <button type="button" aria-label="Cancella ricerca" onClick={() => { onQuery(""); setSearchOpen(false); }} className="text-app-text3 hover:text-app-text">
              <X className="size-3.5" aria-hidden />
            </button>
          )}
        </label>
      ) : (
        <button type="button" className="db-tool" aria-label="Cerca" title="Cerca" onClick={() => setSearchOpen(true)}>
          <Search className="size-4" aria-hidden />
        </button>
      )}
      <button
        type="button"
        className="db-tool"
        data-testid="db-settings-btn"
        aria-label="Impostazioni della vista"
        title="Impostazioni della vista"
        aria-expanded={settingsOpen}
        aria-pressed={settingsOpen}
        onClick={onToggleSettings}
      >
        <SlidersHorizontal className="size-4" aria-hidden />
      </button>
      {canWrite && (
        <span className="db-new ml-1">
          <button type="button" onClick={onNewRow} aria-label="Nuova riga" data-testid="db-new-row">
            Nuovo
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger aria-label="Altri modi di creare">
              <ChevronDown className="size-3.5" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onNewRow}>Nuova riga</DropdownMenuItem>
              {onNewProp && <DropdownMenuItem onSelect={onNewProp}>Nuova proprietà</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      )}
    </>
  );
}

/** Riga sotto la barra: etichetta degli ordinamenti, un'etichetta per filtro, «+ Filtro». */
export function FilterBar({
  filters,
  sorts,
  pop,
  setPop,
}: {
  filters: DbFilter[];
  sorts: DbSort[];
  pop: PopState;
  setPop: (p: PopState) => void;
}) {
  if (!filters.length && !sorts.length) return null;
  return (
    <div className="mb-2 flex flex-wrap items-center gap-1.5 pt-1" data-testid="db-filter-bar">
      {sorts.length > 0 && (
        <button
          type="button"
          className="db-chip"
          onClick={(e) => setPop({ kind: "sort", anchor: e.currentTarget })}
          aria-label="Modifica ordinamenti"
        >
          {sorts.length === 1 ? (sorts[0].dir === "asc" ? <ArrowUp className="size-3.5" aria-hidden /> : <ArrowDown className="size-3.5" aria-hidden />) : <ArrowUpDown className="size-3.5" aria-hidden />}
          <span>{sorts.length === 1 ? sorts[0].name : `${sorts.length} ordinamenti`}</span>
          <ChevronDown className="size-3.5 shrink-0" aria-hidden />
        </button>
      )}
      {sorts.length > 0 && filters.length > 0 && <span className="db-line mx-0.5 h-5 border-l" aria-hidden />}
      {filters.map((f) => (
        <button
          key={f.id}
          type="button"
          data-filter-chip={f.id}
          className="db-chip"
          aria-expanded={pop?.kind === "filter" && pop.id === f.id}
          onClick={(e) => setPop(pop?.kind === "filter" && pop.id === f.id ? null : { kind: "filter", id: f.id, anchor: e.currentTarget })}
        >
          <span>{filterLabel(f)}</span>
          <ChevronDown className="size-3.5 shrink-0" aria-hidden />
        </button>
      ))}
      <button
        type="button"
        className="db-tool"
        aria-label="Aggiungi un filtro"
        onClick={(e) => setPop({ kind: "addFilter", anchor: e.currentTarget })}
      >
        <Plus className="size-3.5" aria-hidden />
        Filtro
      </button>
    </div>
  );
}

/** Tutti i riquadri di filtro e ordinamento (uno alla volta). */
export function FilterSortPopovers({
  columns,
  filters,
  sorts,
  pop,
  setPop,
  onFilters,
  onSorts,
}: {
  columns: DbColumn[];
  filters: DbFilter[];
  sorts: DbSort[];
  pop: PopState;
  setPop: (p: PopState) => void;
  onFilters: (f: DbFilter[]) => void;
  onSorts: (s: DbSort[]) => void;
}) {
  // un filtro appena creato si apre sulla sua etichetta (che esiste dopo il render)
  useEffect(() => {
    if (pop?.kind === "filter" && !pop.anchor) {
      const el = document.querySelector<HTMLElement>(`[data-filter-chip="${pop.id}"]`);
      if (el) setPop({ ...pop, anchor: el });
    }
  }, [pop, setPop]);

  const names = [TITLE, ...columns.map((c) => c.name)];
  const close = () => setPop(null);

  const addFilter = (col: string) => {
    const f: DbFilter = { id: newId("f"), col, op: opsFor(colType(columns, col))[0], value: "" };
    onFilters([...filters, f]);
    setPop({ kind: "filter", id: f.id, anchor: null });
  };

  const current = pop?.kind === "filter" ? filters.find((f) => f.id === pop.id) : undefined;

  return (
    <>
      <Popover anchor={pop?.kind === "addFilter" ? pop.anchor : null} open={pop?.kind === "addFilter"} onClose={close} label="Aggiungi un filtro" width={240}>
        <p className="px-2 pb-1 pt-0.5 text-[11px] text-app-text3">Filtra per</p>
        <div className="max-h-72 overflow-y-auto">
          {names.map((n) => (
            <PopItem key={n} onClick={() => addFilter(n)} data-testid={`filter-prop-${n}`}>
              <span className="text-app-text3"><PropIcon type={colType(columns, n)} /></span>
              <span className="truncate">{n}</span>
            </PopItem>
          ))}
        </div>
      </Popover>

      <Popover anchor={pop?.kind === "filter" ? pop.anchor : null} open={pop?.kind === "filter" && !!current} onClose={close} label="Modifica filtro" width={300}>
        {current && (
          <FilterEditor
            filter={current}
            col={columns.find((c) => c.name === current.col)}
            onChange={(f) => onFilters(filters.map((x) => (x.id === f.id ? f : x)))}
            onRemove={() => { onFilters(filters.filter((x) => x.id !== current.id)); close(); }}
          />
        )}
      </Popover>

      <Popover anchor={pop?.kind === "sort" ? pop.anchor : null} open={pop?.kind === "sort"} onClose={close} label="Ordinamenti" width={sorts.length ? 340 : 240}>
        {sorts.length === 0 ? (
          <>
            <p className="px-2 pb-1 pt-0.5 text-[11px] text-app-text3">Ordina per</p>
            <div className="max-h-72 overflow-y-auto">
              {names.map((n) => (
                <PopItem key={n} onClick={() => onSorts([{ name: n, dir: "asc" }])} data-testid={`sort-prop-${n}`}>
                  <span className="text-app-text3"><PropIcon type={colType(columns, n)} /></span>
                  <span className="truncate">{n}</span>
                </PopItem>
              ))}
            </div>
          </>
        ) : (
          <div className="space-y-1 p-1">
            {sorts.map((s, i) => (
              <div key={`${s.name}-${i}`} className="flex items-center gap-1.5">
                <select
                  aria-label={`Proprietà ordinamento ${i + 1}`}
                  value={s.name}
                  onChange={(e) => onSorts(sorts.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                  className="neu-bare db-field min-w-0 flex-1"
                >
                  {names.map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
                <select
                  aria-label={`Direzione ordinamento ${i + 1}`}
                  value={s.dir}
                  onChange={(e) => onSorts(sorts.map((x, j) => (j === i ? { ...x, dir: e.target.value as DbSort["dir"] } : x)))}
                  className="neu-bare db-field w-32"
                >
                  <option value="asc">Crescente</option>
                  <option value="desc">Decrescente</option>
                </select>
                <button type="button" className="db-tool" aria-label={`Rimuovi ordinamento ${s.name}`} onClick={() => onSorts(sorts.filter((_, j) => j !== i))}>
                  <X className="size-3.5" aria-hidden />
                </button>
              </div>
            ))}
            <div className="flex items-center justify-between pt-1">
              <DropdownMenu>
                <DropdownMenuTrigger className="db-tool">
                  <Plus className="size-3.5" aria-hidden />
                  Aggiungi ordinamento
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="max-h-72 overflow-y-auto">
                  {names.filter((n) => !sorts.some((s) => s.name === n)).map((n) => (
                    <DropdownMenuItem key={n} onSelect={() => onSorts([...sorts, { name: n, dir: "asc" }])}>
                      <PropIcon type={colType(columns, n)} />
                      {n}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <button type="button" className="db-tool" onClick={() => { onSorts([]); close(); }}>
                <Trash2 className="size-3.5" aria-hidden />
                Rimuovi
              </button>
            </div>
          </div>
        )}
      </Popover>
    </>
  );
}

/** Editor di un filtro: proprietà · operatore · valore (come il popup di Notion). */
export function FilterEditor({
  filter,
  col,
  onChange,
  onRemove,
}: {
  filter: DbFilter;
  col: DbColumn | undefined;
  onChange: (f: DbFilter) => void;
  onRemove: () => void;
}) {
  const type = col?.type ?? "title";
  const ops = opsFor(type);
  const set = (patch: Partial<DbFilter>) => onChange({ ...filter, ...patch });
  const options = col && (col.type === "select" || col.type === "status" || col.type === "multiselect") ? (col.options || []).map((o) => o.label) : null;

  let valueField: React.ReactNode = null;
  if (opNeedsValue(filter.op)) {
    if (options) {
      valueField = (
        <select aria-label="Valore del filtro" value={filter.value} onChange={(e) => set({ value: e.target.value })} className="neu-bare db-field w-full">
          <option value="">{"Scegli un'opzione…"}</option>
          {options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      );
    } else if (type === "date" || type === "created_time" || type === "last_edited") {
      valueField = <input type="date" aria-label="Valore del filtro" value={filter.value} onChange={(e) => set({ value: e.target.value })} className="neu-bare db-field w-full" />;
    } else {
      valueField = (
        <input
          type={type === "number" ? "number" : "text"}
          aria-label="Valore del filtro"
          autoFocus
          value={filter.value}
          onChange={(e) => set({ value: e.target.value })}
          placeholder="Scrivi un valore…"
          className="neu-bare db-field w-full"
        />
      );
    }
  }

  return (
    <div className="space-y-1.5 p-1" data-testid="filter-editor">
      <div className="flex items-center gap-1.5 text-[13px] text-app-text2">
        <span className="text-app-text3"><PropIcon type={type} /></span>
        <span className="truncate font-medium text-app-text">{filter.col}</span>
        <select
          aria-label="Operatore del filtro"
          value={filter.op}
          onChange={(e) => set({ op: e.target.value as FilterOp })}
          className="neu-bare ml-1 cursor-pointer rounded px-1 text-[13px] text-app-text3 hover:bg-[var(--db-hover)]"
        >
          {ops.map((o) => <option key={o} value={o}>{OP_LABEL[o]}</option>)}
        </select>
        <button type="button" className="db-tool ml-auto" aria-label="Elimina filtro" title="Elimina filtro" onClick={onRemove}>
          <Trash2 className="size-3.5" aria-hidden />
        </button>
      </div>
      {valueField}
    </div>
  );
}
