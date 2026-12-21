"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, EyeOff, FileText, GripVertical, ListFilter, PanelRight, Pencil, Plus, Trash2 } from "lucide-react";
import type { DbColumn } from "../types";
import PropIcon from "./PropIcon";
import { OptionPill } from "./PropValue";
import type { RowT } from "./rowTypes";
import { CALC_LABEL, calcsFor, TITLE, type CalcOp, type RowGroup } from "./viewModel";
import { TYPE_LABEL } from "./props";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";

export interface TableProps {
  rows: RowT[];
  groups: RowGroup[] | null;
  columns: DbColumn[];
  canWrite: boolean;
  /** Niente modifiche allo schema (rinomina, tipo, elimina, nuova proprietà) */
  schemaLocked?: boolean;
  wrap: boolean;
  sortActive: boolean;
  selected: Set<string>;
  onToggleSelect: (id: string, shift: boolean) => void;
  onSelectMany: (ids: string[], on: boolean) => void;
  onReorder: (dragId: string, targetId: string, after: boolean) => void;
  onOpen: (id: string) => void;
  onAddRow: (preset?: Record<string, unknown>) => void;
  renderCell: (c: DbColumn, r: RowT) => React.ReactNode;
  // menu delle intestazioni
  onEditColumn: (c: DbColumn) => void;
  onSortBy: (name: string, dir: "asc" | "desc") => void;
  onFilterBy: (name: string) => void;
  onHide: (c: DbColumn) => void;
  onChangeType: (c: DbColumn, type: DbColumn["type"]) => void;
  onDeleteColumn: (c: DbColumn) => void;
  onAddProp: () => void;
  // calcoli a piè di tabella
  calcs: Record<string, CalcOp>;
  onCalc: (key: string, op: CalcOp | null) => void;
  calcText: (op: CalcOp, col: DbColumn | null, rows: RowT[]) => string;
  // gruppi
  groupColumn: DbColumn | null;
  collapsed: string[];
  onToggleGroup: (key: string) => void;
}

/** Vista Tabella come in Notion: griglia piatta, icone dei tipi, «Apri» al passaggio, «+ Nuova», calcoli in fondo. */
export default function TableView(p: TableProps) {
  if (p.groups && p.groupColumn) {
    const gc = p.groupColumn;
    return (
      <div className="space-y-5" data-testid="db-table-groups">
        {p.groups.map((g) => {
          const closed = p.collapsed.includes(g.key);
          return (
            <section key={g.key} data-group={g.key}>
              <GroupHeader
                group={g}
                closed={closed}
                showDot={gc.type === "status"}
                onToggle={() => p.onToggleGroup(g.key)}
                onAdd={p.canWrite ? () => p.onAddRow({ [gc.name]: g.value }) : undefined}
              />
              {!closed && <TableBlock {...p} rows={g.rows} preset={{ [gc.name]: g.value }} />}
            </section>
          );
        })}
      </div>
    );
  }
  return <TableBlock {...p} rows={p.rows} />;
}

export function GroupHeader({
  group, closed, showDot, onToggle, onAdd,
}: { group: RowGroup; closed: boolean; showDot?: boolean; onToggle: () => void; onAdd?: () => void }) {
  const none = group.key === "__none__";
  return (
    <div className="group/gh mb-1 flex h-8 items-center gap-1.5">
      <button type="button" onClick={onToggle} className="db-tool -ml-1 px-1" aria-expanded={!closed} aria-label={`${closed ? "Apri" : "Chiudi"} il gruppo ${group.label}`}>
        {closed ? <ChevronRight className="size-4" aria-hidden /> : <ChevronDown className="size-4" aria-hidden />}
      </button>
      {none ? <span className="text-sm font-medium text-app-text2">{group.label}</span> : <OptionPill label={group.label} color={group.color} dot={showDot} />}
      <span className="jv-num text-sm text-app-text3">{group.rows.length}</span>
      {onAdd && (
        <button type="button" onClick={onAdd} className="db-tool opacity-0 group-hover/gh:opacity-100 focus:opacity-100" aria-label={`Nuova riga in ${group.label}`}>
          <Plus className="size-3.5" aria-hidden />
        </button>
      )}
    </div>
  );
}

function TableBlock(p: TableProps & { preset?: Record<string, unknown> }) {
  const { rows, columns, canWrite } = p;
  const [dragId, setDragId] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null);
  const allSel = rows.length > 0 && rows.every((r) => p.selected.has(r.id));
  const cellText = p.wrap ? "whitespace-normal break-words" : "truncate";

  return (
    <div className="overflow-x-auto pb-1" data-testid="db-table">
      <table className="db-grid w-max min-w-full text-sm">
        <thead>
          <tr>
            <th className="db-gutter w-12 min-w-12 px-1 text-left align-middle">
              {canWrite && (
                <input
                  type="checkbox"
                  aria-label="Seleziona tutte le righe"
                  checked={allSel}
                  onChange={(e) => p.onSelectMany(rows.map((r) => r.id), e.target.checked)}
                  className={`ml-6 size-3.5 accent-[var(--db-accent)] ${p.selected.size ? "" : "opacity-40 hover:opacity-100"}`}
                />
              )}
            </th>
            <th className="db-c w-[280px] min-w-[220px] px-0 text-left font-normal">
              <button
                type="button"
                className="flex h-8 w-full items-center gap-1.5 px-2 text-[13px] text-app-text3 hover:bg-[var(--db-hover)]"
                onClick={() => p.onSortBy(TITLE, "asc")}
                title="Ordina per titolo"
              >
                <PropIcon type="title" />
                <span className="jv-label">{TITLE}</span>
              </button>
            </th>
            {columns.map((c) => (
              <th key={c.id} className="db-c w-[200px] min-w-[140px] max-w-[320px] px-0 text-left font-normal">
                <DropdownMenu>
                  <DropdownMenuTrigger
                    className="flex h-8 w-full min-w-0 items-center gap-1.5 px-2 text-[13px] text-app-text3 outline-none hover:bg-[var(--db-hover)]"
                    aria-label={`Menu colonna ${c.name}`}
                    title={TYPE_LABEL[c.type]}
                  >
                    <PropIcon type={c.type} />
                    <span className="jv-label truncate">{c.name}</span>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-60">
                    {!p.schemaLocked && (
                      <>
                        <DropdownMenuItem onSelect={() => p.onEditColumn(c)}>
                          <Pencil aria-hidden />
                          {["relation", "formula", "id"].includes(c.type) ? "Modifica proprietà" : "Rinomina"}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                      </>
                    )}
                    <DropdownMenuItem onSelect={() => p.onSortBy(c.name, "asc")}><ArrowUp aria-hidden />Ordina A → Z</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => p.onSortBy(c.name, "desc")}><ArrowDown aria-hidden />Ordina Z → A</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => p.onFilterBy(c.name)}><ListFilter aria-hidden />Filtra questa colonna</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => p.onHide(c)}><EyeOff aria-hidden />Nascondi</DropdownMenuItem>
                    {!p.schemaLocked && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuLabel>Tipo di proprietà</DropdownMenuLabel>
                        <div className="max-h-56 overflow-y-auto">
                          {Object.entries(TYPE_LABEL).map(([type, label]) => (
                            <DropdownMenuItem key={type} onSelect={() => p.onChangeType(c, type as DbColumn["type"])} className={c.type === type ? "text-app-accent" : ""}>
                              <PropIcon type={type as DbColumn["type"]} />
                              Tipo: {label}
                            </DropdownMenuItem>
                          ))}
                        </div>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={() => p.onDeleteColumn(c)}><Trash2 aria-hidden />Elimina colonna</DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </th>
            ))}
            <th className="db-c-last w-full min-w-10 px-0 text-left font-normal">
              {canWrite && !p.schemaLocked && (
                <button type="button" onClick={p.onAddProp} className="db-tool ml-1" aria-label="Aggiungi proprietà" title="Aggiungi una proprietà">
                  <Plus className="size-4" aria-hidden />
                </button>
              )}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.id}
              data-row-id={r.id}
              className={`group/row ${p.selected.has(r.id) ? "bg-[var(--neu-accent-soft)]" : "hover:bg-[var(--db-hover)]"} ${drop?.id === r.id ? (drop.after ? "nclone-row-drop-after" : "nclone-row-drop-before") : ""}`}
              onDragOver={(e) => {
                if (!dragId || dragId === r.id) return;
                e.preventDefault();
                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                const after = e.clientY > rect.top + rect.height / 2;
                if (drop?.id !== r.id || drop.after !== after) setDrop({ id: r.id, after });
              }}
              onDragLeave={() => setDrop(null)}
              onDrop={(e) => {
                e.preventDefault();
                const d = dragId;
                const target = drop;
                setDragId(null);
                setDrop(null);
                if (d && target) p.onReorder(d, target.id, target.after);
              }}
            >
              <td className="db-gutter w-12 px-1 align-middle">
                {canWrite && (
                  <span className="flex items-center gap-0.5">
                    <span
                      draggable={!p.sortActive}
                      onDragStart={(e) => { setDragId(r.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", r.title); }}
                      onDragEnd={() => { setDragId(null); setDrop(null); }}
                      title={p.sortActive ? "Togli l'ordinamento per riordinare a mano" : "Trascina per riordinare"}
                      aria-label="Trascina la riga"
                      className={`flex size-5 items-center justify-center rounded text-app-text3 opacity-0 hover:bg-[var(--db-hover)] group-hover/row:opacity-100 ${p.sortActive ? "cursor-not-allowed" : "cursor-grab"}`}
                    >
                      <GripVertical className="size-3.5" aria-hidden />
                    </span>
                    <input
                      type="checkbox"
                      aria-label={`Seleziona ${r.title}`}
                      checked={p.selected.has(r.id)}
                      onClick={(e) => { e.preventDefault(); p.onToggleSelect(r.id, e.shiftKey); }}
                      onChange={() => {}}
                      className={`size-3.5 accent-[var(--db-accent)] ${p.selected.size ? "" : "opacity-0 group-hover/row:opacity-100 focus:opacity-100"}`}
                    />
                  </span>
                )}
              </td>
              <td className="db-c relative max-w-[320px] px-2 py-1.5 align-top">
                <span className="flex min-w-0 items-center gap-1.5 pr-14">
                  <span className="shrink-0 text-[15px] leading-none text-app-text3">{r.icon || <FileText className="size-4" aria-hidden />}</span>
                  <button type="button" onClick={() => p.onOpen(r.id)} className={`min-w-0 text-left font-medium ${cellText}`} title="Apri la riga">
                    {r.title || "Senza titolo"}
                  </button>
                </span>
                <button
                  type="button"
                  onClick={() => p.onOpen(r.id)}
                  aria-label={`Apri ${r.title}`}
                  className="db-card absolute right-1.5 top-1/2 hidden h-6 -translate-y-1/2 items-center gap-1 px-1.5 text-[11px] font-semibold tracking-wide text-app-text2 group-hover/row:inline-flex"
                >
                  <PanelRight className="size-3" aria-hidden />
                  APRI
                </button>
              </td>
              {columns.map((c) => (
                <td key={c.id} className={`db-c max-w-[320px] px-2 py-1.5 align-top ${p.wrap ? "" : "[&_input]:truncate"}`}>
                  {p.renderCell(c, r)}
                </td>
              ))}
              <td className="db-c-last" />
            </tr>
          ))}
          {canWrite && (
            <tr>
              <td className="db-gutter" />
              <td colSpan={columns.length + 2} className="px-0">
                <button
                  type="button"
                  onClick={() => p.onAddRow(p.preset)}
                  className="flex h-8 w-full items-center gap-1.5 px-2 text-sm text-app-text3 hover:bg-[var(--db-hover)]"
                >
                  <Plus className="size-4" aria-hidden />
                  Nuova
                </button>
              </td>
            </tr>
          )}
          {rows.length === 0 && !canWrite && (
            <tr>
              <td className="db-gutter" />
              <td colSpan={columns.length + 2} className="px-3 py-6 text-center text-xs text-app-text3">Nessuna riga.</td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr>
            <td className="db-gutter" />
            <CalcCell keyName="__title" type="title" col={null} {...p} />
            {columns.map((c) => <CalcCell key={c.id} keyName={c.id} type={c.type} col={c} {...p} />)}
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function CalcCell({
  keyName, type, col, rows, calcs, onCalc, calcText, canWrite,
}: TableProps & { keyName: string; type: DbColumn["type"] | "title"; col: DbColumn | null }) {
  const op = calcs[keyName];
  const label = op ? (
    <>
      <span className="text-[10px] font-semibold uppercase tracking-wide text-app-text3">{CALC_LABEL[op]}</span>
      <span className="jv-num text-[13px] text-app-text">{calcText(op, col, rows)}</span>
    </>
  ) : (
    <span className="text-[12px] text-app-text3 opacity-0 group-hover/calc:opacity-100">Calcola <ChevronDown className="inline size-3" aria-hidden /></span>
  );
  if (!canWrite) return <td className="h-8 px-2 text-right">{op ? <span className="inline-flex items-baseline gap-1.5">{label}</span> : null}</td>;
  return (
    <td className="group/calc h-8 px-0 text-right">
      <DropdownMenu>
        <DropdownMenuTrigger className="flex h-8 w-full items-center justify-end gap-1.5 px-2 hover:bg-[var(--db-hover)]" aria-label={`Calcolo ${col?.name ?? TITLE}`}>
          {label}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => onCalc(keyName, null)} className={!op ? "text-app-accent" : ""}>Nessuno</DropdownMenuItem>
          {calcsFor(type).map((o) => (
            <DropdownMenuItem key={o} onSelect={() => onCalc(keyName, o)} className={op === o ? "text-app-accent" : ""}>{CALC_LABEL[o]}</DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </td>
  );
}
