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

/** Vista Lista (Notion): icona e titolo a sinistra, proprietà visibili a destra, una riga per pagina. */
export function ListView({
  groups, groupColumn, collapsed, onToggleGroup, ...p
}: Common & { groups: RowGroup[] | null; groupColumn: DbColumn | null; collapsed: string[]; onToggleGroup: (k: string) => void }) {
  if (groups && groupColumn) {
    return (
      <div className="space-y-4" data-testid="db-list">
        {groups.map((g) => (
          <section key={g.key} data-group={g.key}>
            <GroupHeader
              group={g}
              closed={collapsed.includes(g.key)}
              showDot={groupColumn.type === "status"}
              onToggle={() => onToggleGroup(g.key)}
              onAdd={p.onAdd ? () => p.onAdd!({ [groupColumn.name]: g.value }) : undefined}
            />
            {!collapsed.includes(g.key) && <ListBlock {...p} rows={g.rows} preset={{ [groupColumn.name]: g.value }} />}
          </section>
        ))}
      </div>
    );
  }
  return (
    <div data-testid="db-list">
      <ListBlock {...p} />
    </div>
  );
}

function ListBlock({ rows, columns, ctxFor, onOpen, onAdd, preset }: Common & { preset?: Record<string, unknown> }) {
  return (
    <ul className="db-line border-t">
      {rows.map((r) => {
        const ctx = ctxFor(r);
        const props = columns
          .map((c) => ({ c, node: <PropValue col={c} row={r} ctx={ctx} /> }))
          .filter(({ c }) => {
            const v = r.properties?.[c.name];
            if (["formula", "created_time", "created_by", "last_edited", "id"].includes(c.type)) return true;
            return !(v === null || v === undefined || v === "" || v === false || (Array.isArray(v) && v.length === 0));
          });
        return (
          <li key={r.id} className="db-line border-b">
            <button
              type="button"
              onClick={() => onOpen(r.id)}
              className="flex min-h-9 w-full min-w-0 items-center gap-3 overflow-hidden px-1.5 py-1 text-left text-sm hover:bg-[var(--db-hover)]"
              data-testid="db-list-row"
              data-row-id={r.id}
            >
              <span className="flex min-w-0 shrink-0 basis-2/5 items-center gap-2 sm:basis-1/3">
                <span className="shrink-0 text-[15px] leading-none text-app-text3">{r.icon || <FileText className="size-4" aria-hidden />}</span>
                <span className="truncate font-medium">{r.title || "Senza titolo"}</span>
              </span>
              {props.length > 0 && (
                <span className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-x-3 gap-y-0.5 overflow-hidden" data-testid="db-list-props">
                  {props.map(({ c, node }) => (
                    <span key={c.id} className="flex min-w-0 max-w-[16rem] items-center gap-1.5" title={c.name}>
                      <span className="shrink-0 text-[11px] text-app-text3">{c.name}</span>
                      <span className="flex min-w-0 overflow-hidden">{node}</span>
                    </span>
                  ))}
                </span>
              )}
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
