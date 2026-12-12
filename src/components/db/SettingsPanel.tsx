"use client";

import { useState } from "react";
import { motion } from "motion/react";
import { ArrowDown, ArrowUp, Eye, EyeOff, Pencil, Plus, Trash2, X } from "lucide-react";
import type { DbColumn } from "../types";
import { VIEW_TYPES, type DbViewDef, type ViewType } from "./ViewTabs";
import { TYPE_LABEL } from "./props";

const sel = "neu-bare h-8 w-full rounded-lg px-2 text-sm text-app-text";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-app-border px-4 py-3">
      <h3 className="jv-label mb-2 text-xs text-app-text3">{title}</h3>
      {children}
    </section>
  );
}

/** Pannello laterale destro: impostazioni della vista e proprietà del database. */
export default function SettingsPanel({
  view,
  columns,
  canWrite,
  hidden,
  filterCol,
  filterValue,
  sort,
  groupBy,
  onClose,
  onRenameView,
  onMode,
  onHidden,
  onFilter,
  onSort,
  onGroup,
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
  filterCol: string;
  filterValue: string;
  sort: { name: string; dir: "asc" | "desc" } | null;
  groupBy: string;
  onClose: () => void;
  onRenameView: (name: string) => void;
  onMode: (m: ViewType) => void;
  onHidden: (ids: string[]) => void;
  onFilter: (col: string, value: string) => void;
  onSort: (s: { name: string; dir: "asc" | "desc" } | null) => void;
  onGroup: (name: string) => void;
  onAddProp: () => void;
  onEditProp: (c: DbColumn) => void;
  onChangeType: (c: DbColumn, type: DbColumn["type"]) => void;
  onDeleteProp: (c: DbColumn) => void;
  onReorderProps: (cols: DbColumn[]) => void;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const groupable = columns.filter((c) => c.type === "select" || c.type === "status");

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

  return (
    <motion.aside
      role="complementary"
      aria-label="Impostazioni del database"
      data-testid="db-settings-panel"
      className="fixed bottom-0 right-0 top-0 z-30 flex w-full max-w-[360px] flex-col border-l border-app-border bg-app-bg shadow-2xl"
      initial={{ x: 380, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: 380, opacity: 0 }}
      transition={{ type: "spring", stiffness: 400, damping: 38 }}
    >
      <header className="flex items-center justify-between border-b border-app-border px-4 py-3">
        <h2 className="text-sm font-semibold">Impostazioni</h2>
        <button type="button" onClick={onClose} aria-label="Chiudi impostazioni" className="text-app-text3 hover:text-app-accent">
          <X className="size-4" aria-hidden />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Section title="Vista">
          <input
            key={view.id + view.name}
            defaultValue={view.name}
            disabled={!canWrite}
            aria-label="Nome della vista"
            onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== view.name) onRenameView(v); }}
            onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
            className="neu-inset-sm mb-2 h-8 w-full px-2 text-sm outline-none"
          />
          <div className="grid grid-cols-2 gap-1.5">
            {VIEW_TYPES.map((t) => (
              <button
                key={t.key}
                type="button"
                data-testid={`settings-layout-${t.key}`}
                aria-pressed={view.type === t.key}
                onClick={() => onMode(t.key)}
                className={`flex h-8 items-center gap-1.5 rounded-lg px-2 text-sm ${view.type === t.key ? "neu-active text-app-accent" : "text-app-text2 hover:bg-app-hover"}`}
              >
                {t.icon}
                {t.label}
              </button>
            ))}
          </div>
        </Section>

        <Section title="Filtro">
          <select aria-label="Filtra per proprietà (impostazioni)" className={sel} value={filterCol} onChange={(e) => onFilter(e.target.value, "")}>
            <option value="">Nessun filtro</option>
            {columns.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
          </select>
          {filterCol && (
            <input
              aria-label="Valore del filtro (impostazioni)"
              value={filterValue}
              onChange={(e) => onFilter(filterCol, e.target.value)}
              placeholder="contiene…"
              className="neu-inset-sm mt-2 h-8 w-full px-2 text-sm outline-none"
            />
          )}
        </Section>

        <Section title="Ordinamento">
          <div className="flex gap-2">
            <select
              aria-label="Ordina per (impostazioni)"
              className={sel}
              value={sort?.name || ""}
              onChange={(e) => onSort(e.target.value ? { name: e.target.value, dir: sort?.dir || "asc" } : null)}
            >
              <option value="">Nessuno</option>
              <option value="Titolo">Titolo</option>
              {columns.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
            </select>
            {sort && (
              <button
                type="button"
                onClick={() => onSort({ ...sort, dir: sort.dir === "asc" ? "desc" : "asc" })}
                className="neu-btn h-8 shrink-0 px-3 text-xs text-app-text2"
                aria-label="Cambia direzione"
              >
                {sort.dir === "asc" ? "A → Z" : "Z → A"}
              </button>
            )}
          </div>
        </Section>

        <Section title="Raggruppamento (Board)">
          <select aria-label="Raggruppa per" className={sel} value={groupBy} onChange={(e) => onGroup(e.target.value)}>
            <option value="">Automatico</option>
            {groupable.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
          </select>
        </Section>

        <Section title="Proprietà">
          <div className="mb-2 flex items-center justify-between text-xs text-app-text3">
            <span>{columns.length} proprietà</span>
            {columns.length > 0 && (
              <button
                type="button"
                className="hover:text-app-accent"
                onClick={() => onHidden(allHidden ? [] : columns.map((c) => c.id))}
              >
                {allHidden ? "Mostra tutte" : "Nascondi tutte"}
              </button>
            )}
          </div>
          <ul className="space-y-0.5" data-testid="settings-props">
            <li className="flex h-8 items-center gap-2 rounded-lg px-2 text-sm text-app-text2">
              <Eye className="size-3.5 opacity-40" aria-hidden />
              <span className="flex-1">Titolo</span>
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
                  className={`group/p flex flex-col gap-1 rounded-lg px-2 py-1 hover:bg-app-hover ${overId === c.id ? "outline outline-1 outline-app-accent" : ""}`}
                >
                  <div className="flex h-7 items-center gap-1.5 text-sm">
                    <button
                      type="button"
                      aria-label={isHidden ? `Mostra ${c.name}` : `Nascondi ${c.name}`}
                      onClick={() => onHidden(isHidden ? hidden.filter((h) => h !== c.id) : [...hidden, c.id])}
                      className="text-app-text3 hover:text-app-accent"
                    >
                      {isHidden ? <EyeOff className="size-3.5" aria-hidden /> : <Eye className="size-3.5" aria-hidden />}
                    </button>
                    <span className={`flex-1 truncate ${isHidden ? "text-app-text3" : ""}`}>{c.name}</span>
                    {canWrite && (
                      <span className="flex items-center gap-0.5 opacity-0 focus-within:opacity-100 group-hover/p:opacity-100">
                        <button type="button" aria-label={`Sposta su ${c.name}`} disabled={i === 0} onClick={() => move(c.id, -1)} className="text-app-text3 hover:text-app-accent disabled:opacity-30"><ArrowUp className="size-3.5" aria-hidden /></button>
                        <button type="button" aria-label={`Sposta giù ${c.name}`} disabled={i === columns.length - 1} onClick={() => move(c.id, 1)} className="text-app-text3 hover:text-app-accent disabled:opacity-30"><ArrowDown className="size-3.5" aria-hidden /></button>
                        <button type="button" aria-label={`Modifica ${c.name}`} onClick={() => onEditProp(c)} className="text-app-text3 hover:text-app-accent"><Pencil className="size-3.5" aria-hidden /></button>
                        <button type="button" aria-label={`Elimina ${c.name}`} onClick={() => onDeleteProp(c)} className="text-app-text3 hover:text-app-accent"><Trash2 className="size-3.5" aria-hidden /></button>
                      </span>
                    )}
                  </div>
                  {canWrite && (
                    <select
                      aria-label={`Tipo di ${c.name}`}
                      value={c.type}
                      onChange={(e) => onChangeType(c, e.target.value as DbColumn["type"])}
                      className="neu-bare h-6 w-full rounded px-1 text-[11px] text-app-text3"
                    >
                      {Object.entries(TYPE_LABEL).map(([t, l]) => <option key={t} value={t}>{l}</option>)}
                    </select>
                  )}
                </li>
              );
            })}
          </ul>
          {canWrite && (
            <button type="button" data-testid="settings-add-prop" onClick={onAddProp} className="mt-2 flex h-8 w-full items-center gap-1.5 rounded-lg px-2 text-sm text-app-text2 hover:bg-app-hover hover:text-app-accent">
              <Plus className="size-3.5" aria-hidden />
              Aggiungi una proprietà
            </button>
          )}
        </Section>
      </div>
    </motion.aside>
  );
}
