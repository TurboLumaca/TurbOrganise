"use client";

import { useState } from "react";
import { motion } from "motion/react";
import { ArrowDown, ArrowUp, Eye, EyeOff, GripVertical, Maximize2, PanelRight, Pencil, PictureInPicture2, Plus, Trash2, X } from "lucide-react";
import type { DbColumn } from "../types";
import { VIEW_TYPES } from "./ViewTabs";
import { TYPE_LABEL } from "./props";
import PropIcon from "./PropIcon";
import { FilterEditor } from "./DbToolbar";
import { GROUPABLE, newId, opsFor, TITLE, type DbFilter, type DbSort, type DbViewDef, type OpenMode, type ViewType } from "./viewModel";

const sel = "neu-bare db-field w-full";

function Section({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="db-line border-b px-4 py-3">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[12px] font-medium text-app-text3">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  );
}

const OPEN_MODES: { key: OpenMode; label: string; icon: React.ReactNode }[] = [
  { key: "side", label: "Anteprima laterale", icon: <PanelRight className="size-4" aria-hidden /> },
  { key: "center", label: "Anteprima centrata", icon: <PictureInPicture2 className="size-4" aria-hidden /> },
  { key: "page", label: "Pagina intera", icon: <Maximize2 className="size-4" aria-hidden /> },
];

/** Pannello laterale delle impostazioni della vista (come «View settings» di Notion) e delle proprietà del database. */
export default function SettingsPanel({
  view,
  columns,
  canWrite,
  hidden,
  filters,
  sorts,
  groupBy,
  onClose,
  onRenameView,
  onMode,
  onHidden,
  onFilters,
  onSorts,
  onGroup,
  onPatch,
  onAddProp,
  onEditProp,
  onChangeType,
  onDeleteProp,
  onReorderProps,
}: {
  view: DbViewDef;
  columns: DbColumn[];
  canWrite: boolean;
  hidden: string[];
  filters: DbFilter[];
  sorts: DbSort[];
  groupBy: string;
  onClose: () => void;
  onRenameView: (name: string) => void;
  onMode: (m: ViewType) => void;
  onHidden: (ids: string[]) => void;
  onFilters: (f: DbFilter[]) => void;
  onSorts: (s: DbSort[]) => void;
  onGroup: (name: string) => void;
  onPatch: (patch: Partial<DbViewDef>) => void;
  onAddProp: () => void;
  onEditProp: (c: DbColumn) => void;
  onChangeType: (c: DbColumn, type: DbColumn["type"]) => void;
  onDeleteProp: (c: DbColumn) => void;
  onReorderProps: (cols: DbColumn[]) => void;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const groupable = columns.filter((c) => GROUPABLE.has(c.type));
  const dateCols = columns.filter((c) => c.type === "date");
  const names = [TITLE, ...columns.map((c) => c.name)];

  const move = (id: string, delta: number) => {
    const i = columns.findIndex((c) => c.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= columns.length) return;
    const next = [...columns];
    [next[i], next[j]] = [next[j], next[i]];
    onReorderProps(next);
  };
  const dropOn = (targetId: string) => {
    if (!dragId || dragId === targetId) return;
    const from = columns.findIndex((c) => c.id === dragId);
    const to = columns.findIndex((c) => c.id === targetId);
    if (from < 0 || to < 0) return;
    const next = [...columns];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    onReorderProps(next);
  };
  const allHidden = columns.length > 0 && columns.every((c) => hidden.includes(c.id));
  const typeOf = (n: string) => columns.find((c) => c.name === n)?.type ?? "title";

  return (
    <motion.aside
      role="complementary"
      aria-label="Impostazioni del database"
      data-testid="db-settings-panel"
      className="db-line fixed bottom-0 right-0 top-0 z-30 flex w-full max-w-[360px] flex-col border-l bg-app-bg"
      style={{ boxShadow: "-12px 0 32px -12px rgba(15,15,20,0.22)" }}
      initial={{ x: 380, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: 380, opacity: 0 }}
      transition={{ type: "spring", stiffness: 400, damping: 38 }}
    >
      <header className="db-line flex items-center justify-between border-b px-4 py-3">
        <h2 className="text-sm font-semibold">Impostazioni della vista</h2>
        <button type="button" onClick={onClose} aria-label="Chiudi impostazioni" className="db-tool">
          <X className="size-4" aria-hidden />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Section title="Nome e layout">
          <input
            key={view.id + view.name}
            defaultValue={view.name}
            disabled={!canWrite}
            aria-label="Nome della vista"
            onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== view.name) onRenameView(v); }}
            onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
            className="neu-bare db-field mb-2 w-full"
          />
          <div className="grid grid-cols-3 gap-1.5">
            {VIEW_TYPES.map((t) => (
              <button
                key={t.key}
                type="button"
                data-testid={`settings-layout-${t.key}`}
                aria-pressed={view.type === t.key}
                onClick={() => onMode(t.key)}
                className={`flex h-14 flex-col items-center justify-center gap-1 rounded-lg border text-[12px] ${view.type === t.key ? "border-[var(--db-accent)] text-app-accent" : "db-line text-app-text2 hover:bg-[var(--db-hover)]"}`}
              >
                <span className="[&_svg]:size-4">{t.icon}</span>
                {t.label}
              </button>
            ))}
          </div>
        </Section>

        <Section title="Apri le pagine in">
          <div className="space-y-0.5" role="radiogroup" aria-label="Apri le pagine in">
            {OPEN_MODES.map((m) => (
              <button
                key={m.key}
                type="button"
                role="radio"
                aria-checked={(view.openIn || "side") === m.key}
                data-testid={`settings-open-${m.key}`}
                onClick={() => onPatch({ openIn: m.key })}
                className={`flex h-8 w-full items-center gap-2 rounded-md px-2 text-sm ${(view.openIn || "side") === m.key ? "bg-[var(--db-hover)] text-app-text" : "text-app-text2 hover:bg-[var(--db-hover)]"}`}
              >
                <span className="text-app-text3">{m.icon}</span>
                {m.label}
                {(view.openIn || "side") === m.key && <span className="ml-auto text-app-accent">✓</span>}
              </button>
            ))}
          </div>
        </Section>

        <Section title="Filtri" right={filters.length > 0 ? <button type="button" className="text-[12px] text-app-text3 hover:text-app-accent" onClick={() => onFilters([])}>Rimuovi tutti</button> : undefined}>
          <div className="space-y-2">
            {filters.map((f) => (
              <div key={f.id} className="db-line rounded-lg border">
                <FilterEditor
                  filter={f}
                  col={columns.find((c) => c.name === f.col)}
                  onChange={(nf) => onFilters(filters.map((x) => (x.id === nf.id ? nf : x)))}
                  onRemove={() => onFilters(filters.filter((x) => x.id !== f.id))}
                />
              </div>
            ))}
          </div>
          <select
            aria-label="Aggiungi filtro (impostazioni)"
            className={`${sel} ${filters.length ? "mt-2" : ""}`}
            value=""
            onChange={(e) => {
              const n = e.target.value;
              if (n) onFilters([...filters, { id: newId("f"), col: n, op: opsFor(typeOf(n))[0], value: "" }]);
            }}
          >
            <option value="">+ Aggiungi un filtro…</option>
            {names.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </Section>

        <Section title="Ordinamento">
          <div className="space-y-1.5">
            {sorts.map((s, i) => (
              <div key={`${s.name}-${i}`} className="flex items-center gap-1.5">
                <select
                  aria-label={`Ordina per (impostazioni) ${i + 1}`}
                  className={`${sel} min-w-0 flex-1`}
                  value={s.name}
                  onChange={(e) => onSorts(sorts.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                >
                  {names.map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
                <button
                  type="button"
                  onClick={() => onSorts(sorts.map((x, j) => (j === i ? { ...x, dir: x.dir === "asc" ? "desc" : "asc" } : x)))}
                  className="db-tool shrink-0"
                  aria-label={`Cambia direzione ${s.name}`}
                  title={s.dir === "asc" ? "Crescente" : "Decrescente"}
                >
                  {s.dir === "asc" ? <ArrowUp className="size-4" aria-hidden /> : <ArrowDown className="size-4" aria-hidden />}
                </button>
                <button type="button" className="db-tool shrink-0" aria-label={`Rimuovi ordinamento ${s.name}`} onClick={() => onSorts(sorts.filter((_, j) => j !== i))}>
                  <X className="size-3.5" aria-hidden />
                </button>
              </div>
            ))}
          </div>
          <select
            aria-label="Ordina per (impostazioni)"
            className={`${sel} ${sorts.length ? "mt-2" : ""}`}
            value=""
            onChange={(e) => { if (e.target.value) onSorts([...sorts, { name: e.target.value, dir: "asc" }]); }}
          >
            <option value="">+ Aggiungi un ordinamento…</option>
            {names.filter((n) => !sorts.some((s) => s.name === n)).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </Section>

        <Section title="Raggruppa per">
          <select aria-label="Raggruppa per" className={sel} value={groupBy} onChange={(e) => onGroup(e.target.value)}>
            <option value="">{view.type === "board" ? "Automatico" : "Nessun raggruppamento"}</option>
            {groupable.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
          </select>
          <p className="mt-1.5 text-[11px] text-app-text3">Per Tabella, Lista e Board. Si raggruppa per Select, Stato, Utente o Checkbox.</p>
        </Section>

        {view.type === "calendar" && (
          <Section title="Calendario per">
            <select aria-label="Data del calendario" className={sel} value={view.dateBy || ""} onChange={(e) => onPatch({ dateBy: e.target.value || undefined })}>
              <option value="">{dateCols[0] ? `Automatico (${dateCols[0].name})` : "Nessuna proprietà Data"}</option>
              {dateCols.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
            </select>
          </Section>
        )}

        {view.type === "table" && (
          <Section title="Tabella">
            <label className="flex h-8 cursor-pointer items-center justify-between rounded-md px-2 text-sm hover:bg-[var(--db-hover)]">
              Testo a capo nelle celle
              <input type="checkbox" checked={!!view.wrap} onChange={(e) => onPatch({ wrap: e.target.checked })} className="size-4 accent-[var(--db-accent)]" />
            </label>
          </Section>
        )}

        <Section
          title="Proprietà"
          right={columns.length > 0 ? (
            <button type="button" className="text-[12px] text-app-text3 hover:text-app-accent" onClick={() => onHidden(allHidden ? [] : columns.map((c) => c.id))}>
              {allHidden ? "Mostra tutte" : "Nascondi tutte"}
            </button>
          ) : undefined}
        >
          <ul className="space-y-0.5" data-testid="settings-props">
            <li className="flex h-8 items-center gap-2 rounded-md px-2 text-sm text-app-text2">
              <span className="w-3.5" />
              <PropIcon type="title" className="size-3.5 text-app-text3" />
              <span className="flex-1">{TITLE}</span>
              <span className="text-[11px] text-app-text3">sempre visibile</span>
            </li>
            {columns.map((c, i) => {
              const isHidden = hidden.includes(c.id);
              return (
                <li
                  key={c.id}
                  data-prop-id={c.id}
                  draggable={canWrite}
                  onDragStart={(e) => { setDragId(c.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", c.name); }}
                  onDragOver={(e) => { if (dragId && dragId !== c.id) { e.preventDefault(); setOverId(c.id); } }}
                  onDragLeave={() => setOverId(null)}
                  onDrop={(e) => { e.preventDefault(); dropOn(c.id); setDragId(null); setOverId(null); }}
                  onDragEnd={() => { setDragId(null); setOverId(null); }}
                  className={`group/p flex flex-col rounded-md px-2 py-0.5 hover:bg-[var(--db-hover)] ${overId === c.id ? "outline outline-1 outline-app-accent" : ""}`}
                >
                  <div className="flex h-8 items-center gap-2 text-sm">
                    <GripVertical className={`size-3.5 text-app-text3 ${canWrite ? "cursor-grab" : "opacity-0"}`} aria-hidden />
                    <PropIcon type={c.type} className="size-3.5 text-app-text3" />
                    <span className={`flex-1 truncate ${isHidden ? "text-app-text3" : ""}`}>{c.name}</span>
                    {canWrite && (
                      <span className="flex items-center gap-0.5 opacity-0 focus-within:opacity-100 group-hover/p:opacity-100">
                        <button type="button" aria-label={`Sposta su ${c.name}`} disabled={i === 0} onClick={() => move(c.id, -1)} className="db-tool size-6 min-w-6 p-0 disabled:opacity-30"><ArrowUp className="size-3.5" aria-hidden /></button>
                        <button type="button" aria-label={`Sposta giù ${c.name}`} disabled={i === columns.length - 1} onClick={() => move(c.id, 1)} className="db-tool size-6 min-w-6 p-0 disabled:opacity-30"><ArrowDown className="size-3.5" aria-hidden /></button>
                        <button type="button" aria-label={`Modifica ${c.name}`} onClick={() => onEditProp(c)} className="db-tool size-6 min-w-6 p-0"><Pencil className="size-3.5" aria-hidden /></button>
                        <button type="button" aria-label={`Elimina ${c.name}`} onClick={() => onDeleteProp(c)} className="db-tool size-6 min-w-6 p-0"><Trash2 className="size-3.5" aria-hidden /></button>
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label={isHidden ? `Mostra ${c.name}` : `Nascondi ${c.name}`}
                      onClick={() => onHidden(isHidden ? hidden.filter((h) => h !== c.id) : [...hidden, c.id])}
                      className={`db-tool size-6 min-w-6 p-0 ${isHidden ? "" : "text-app-text"}`}
                    >
                      {isHidden ? <EyeOff className="size-3.5" aria-hidden /> : <Eye className="size-3.5" aria-hidden />}
                    </button>
                  </div>
                  {canWrite && (
                    <select
                      aria-label={`Tipo di ${c.name}`}
                      value={c.type}
                      onChange={(e) => onChangeType(c, e.target.value as DbColumn["type"])}
                      className="neu-bare mb-1 ml-[3.25rem] h-6 w-[calc(100%-3.25rem)] cursor-pointer rounded px-1 text-[11px] text-app-text3 hover:bg-[var(--db-hover)]"
                    >
                      {Object.entries(TYPE_LABEL).map(([t, l]) => <option key={t} value={t}>{l}</option>)}
                    </select>
                  )}
                </li>
              );
            })}
          </ul>
          {canWrite && (
            <button type="button" data-testid="settings-add-prop" onClick={onAddProp} className="mt-1 flex h-8 w-full items-center gap-1.5 rounded-md px-2 text-sm text-app-text3 hover:bg-[var(--db-hover)] hover:text-app-text">
              <Plus className="size-4" aria-hidden />
              Aggiungi una proprietà
            </button>
          )}
        </Section>
      </div>
    </motion.aside>
  );
}
