"use client";

import { FileText, Plus } from "lucide-react";
import { coverStyle } from "@/lib/cover";
import type { DbColumn } from "../types";
import type { PropContext } from "./props";
import PropValue from "./PropValue";
import type { RowT } from "./rowTypes";
import { GroupHeader } from "./TableView";
import type { RowGroup } from "./viewModel";

interface Common {
  rows: RowT[];
  columns: DbColumn[];
  ctxFor: (r: RowT) => PropContext;
  onOpen: (id: string) => void;
  onAdd?: (preset?: Record<string, unknown>) => void;
}

/** Proprietà mostrate di default nella vista Lista (oltre al titolo). */
export const LIST_DEFAULT_COLS = 5;

const EMPTY_ALWAYS = ["formula", "created_time", "created_by", "last_edited", "id"];

function isEmptyValue(c: DbColumn, v: unknown) {
  if (EMPTY_ALWAYS.includes(c.type)) return false;
  return v === null || v === undefined || v === "" || v === false || (Array.isArray(v) && v.length === 0);
}

/** Larghezza ideale per tipo; sotto il 60% la colonna non scende (compare lo scroll orizzontale). */
function colWidth(c: DbColumn) {
  switch (c.type) {
    case "number": case "checkbox": case "id": return 90;
    case "date": case "created_time": case "last_edited": return 150;
    case "status": case "select": return 170;
    case "text":  case "url": case "email": case "phone": return 190;
    default: return 160;
  }
}
const colMin = (c: DbColumn) => (c.type === "date" ? 130 : Math.round(colWidth(c) * 0.6));
const TITLE_MIN = 200;

/** Testo semplice del valore, usato come tooltip quando la cella viene troncata. */
function tipOf(v: unknown): string | undefined {
  if (v === null || v === undefined || typeof v === "object" && !Array.isArray(v)) return undefined;
  const t = Array.isArray(v) ? v.filter((x) => typeof x !== "object").join(", ") : String(v);
  return t || undefined;
}

/** Vista Lista (Notion/AFFiNE): tabella compatta con titolo a sinistra e una colonna allineata per ogni proprietà visibile. */
export function ListView({
  groups, groupColumn, collapsed, onToggleGroup, ...p
}: Common & { groups: RowGroup[] | null; groupColumn: DbColumn | null; collapsed: string[]; onToggleGroup: (k: string) => void }) {
  const cols = p.columns;
  const template = `minmax(${TITLE_MIN}px, 2.5fr) ${cols.map((c) => `minmax(${colMin(c)}px, ${colWidth(c)}fr)`).join(" ")}`;
  const minWidth = TITLE_MIN + cols.reduce((n, c) => n + colMin(c), 0) + (cols.length + 1) * 12 + 12;
  const header = (
    <div className="db-list-head db-line" style={{ gridTemplateColumns: template }} data-testid="db-list-head">
      <span className="db-list-cell">Nome</span>
      {cols.map((c) => (
        <span key={c.id} className="db-list-cell" title={c.name} data-col={c.name}>{c.name}</span>
      ))}
    </div>
  );
  const body =
    groups && groupColumn ? (
      <div className="space-y-4">
        {groups.map((g) => (
          <section key={g.key} data-group={g.key}>
            <GroupHeader
              group={g}
              closed={collapsed.includes(g.key)}
              showDot={groupColumn.type === "status"}
              onToggle={() => onToggleGroup(g.key)}
              onAdd={p.onAdd ? () => p.onAdd!({ [groupColumn.name]: g.value }) : undefined}
            />
            {!collapsed.includes(g.key) && <ListBlock {...p} rows={g.rows} template={template} preset={{ [groupColumn.name]: g.value }} />}
          </section>
        ))}
      </div>
    ) : (
      <ListBlock {...p} template={template} />
    );
  return (
    <div className="overflow-x-auto" data-testid="db-list">
      <div style={{ minWidth }}>
        {header}
        {body}
      </div>
    </div>
  );
}

function ListBlock({ rows, columns, ctxFor, onOpen, onAdd, preset, template }: Common & { preset?: Record<string, unknown>; template: string }) {
  return (
    <ul>
      {rows.map((r) => {
        const ctx = ctxFor(r);
        return (
          <li key={r.id} className="db-line border-b">
            <button
              type="button"
              onClick={() => onOpen(r.id)}
              className="db-list-row text-left text-sm hover:bg-[var(--db-hover)]"
              style={{ gridTemplateColumns: template }}
              data-testid="db-list-row"
              data-row-id={r.id}
            >
              <span className="db-list-cell flex items-center gap-2" title={r.title || "Senza titolo"}>
                <span className="shrink-0 text-[15px] leading-none text-app-text3">{r.icon || <FileText className="size-4" aria-hidden />}</span>
                <span className="truncate font-medium">{r.title || "Senza titolo"}</span>
              </span>
              {columns.map((c) => {
                const v = r.properties?.[c.name];
                if (isEmptyValue(c, v)) return <span key={c.id} className="db-list-cell" data-col={c.name} />;
                return (
                  <span key={c.id} className="db-list-cell flex items-center" title={tipOf(v)} data-col={c.name}>
                    <span className="flex min-w-0 max-w-full overflow-hidden">
                      <PropValue col={c} row={r} ctx={ctx} />
                    </span>
                  </span>
                );
              })}
            </button>
          </li>
        );
      })}
      {onAdd && (
        <li>
          <button type="button" onClick={() => onAdd(preset)} className="flex h-9 w-full items-center gap-1.5 px-1.5 text-sm text-app-text3 hover:bg-[var(--db-hover)]">
            <Plus className="size-4" aria-hidden />
            Nuova
          </button>
        </li>
      )}
    </ul>
  );
}

/** Vista Galleria (Notion/AFFiNE): schede con anteprima (copertina), titolo e proprietà visibili. */
export function GalleryView({ rows, columns, ctxFor, onOpen, onAdd }: Common) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3" data-testid="db-gallery">
      {rows.map((r) => {
        const ctx = ctxFor(r);
        return (
          <button
            key={r.id}
            type="button"
            data-gallery-card
            data-row-id={r.id}
            onClick={() => onOpen(r.id)}
            className="db-card flex flex-col overflow-hidden text-left"
          >
            <span
              className="db-line flex h-32 w-full items-center justify-center border-b text-4xl"
              style={r.coverUrl ? coverStyle(r.coverUrl) : { background: "var(--db-hover)" }}
              aria-hidden
            >
              {!r.coverUrl && (r.icon || <FileText className="size-8 text-app-text3 opacity-50" />)}
            </span>
            <span className="flex w-full min-w-0 flex-col gap-1.5 px-3 py-2.5">
              <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
                {r.coverUrl && r.icon && <span className="shrink-0">{r.icon}</span>}
                <span className="truncate">{r.title || "Senza titolo"}</span>
              </span>
              {columns.map((c) => {
                const node = <PropValue col={c} row={r} ctx={ctx} />;
                return <span key={c.id} className="flex min-w-0 empty:hidden">{node}</span>;
              })}
            </span>
          </button>
        );
      })}
      {onAdd && (
        <button
          type="button"
          onClick={() => onAdd()}
          className="flex min-h-40 items-center justify-center gap-1.5 rounded-[10px] border border-dashed border-[var(--db-line)] text-sm text-app-text3 hover:bg-[var(--db-hover)] hover:text-app-text"
        >
          <Plus className="size-4" aria-hidden />
          Nuova
        </button>
      )}
    </div>
  );
}
