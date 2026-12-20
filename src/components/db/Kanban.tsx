"use client";

import { useDraggable, useDroppable } from "@dnd-kit/core";
import { Plus } from "lucide-react";
import { OptionPill } from "./PropValue";
import type { RowT } from "./rowTypes";
import { tint, type RowGroup } from "./viewModel";

/** Colonna della Board come in Notion: intestazione con etichetta colorata e conteggio, schede, «+ Nuova» in fondo. */
export function KanbanColumn({
  group, showDot, onOpenRow, onAdd, renderProps,
}: {
  group: RowGroup;
  showDot?: boolean;
  onOpenRow: (id: string) => void;
  onAdd?: () => void;
  renderProps: (r: RowT) => React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: group.key });
  const none = group.key === "__none__";
  return (
    <div
      ref={setNodeRef}
      data-group={group.key}
      className={`group/col flex w-[260px] shrink-0 flex-col rounded-xl p-1.5 transition-shadow ${isOver ? "ring-1 ring-app-accent" : ""}`}
      style={{ background: none ? "var(--db-hover)" : tint(group.color, 0.07) }}
    >
      <div className="flex h-8 items-center gap-1.5 px-1">
        {none ? (
          <span className="truncate text-sm font-medium text-app-text2">{group.label}</span>
        ) : (
          <OptionPill label={group.label} color={group.color} dot={showDot} />
        )}
        <span className="jv-num text-sm text-app-text3">{group.rows.length}</span>
        {onAdd && (
          <button
            onClick={onAdd}
            className="db-tool ml-auto opacity-0 group-hover/col:opacity-100 focus:opacity-100"
            aria-label={`Nuova riga in ${group.label}`}
            title="Nuova riga in questa colonna"
          >
            <Plus className="size-4" aria-hidden />
          </button>
        )}
      </div>
      <div className="mt-1 space-y-2">
        {group.rows.map((r) => <KanbanCard key={r.id} row={r} onOpenRow={onOpenRow} props={renderProps(r)} />)}
        {onAdd ? (
          <button
            type="button"
            onClick={onAdd}
            className="flex h-8 w-full items-center gap-1.5 rounded-lg px-2 text-sm text-app-text3 hover:bg-[var(--db-hover)] hover:text-app-text"
          >
            <Plus className="size-4" aria-hidden />
            Nuova
          </button>
        ) : group.rows.length === 0 ? (
          <p className="py-3 text-center text-[11px] text-app-text3">Trascina qui una scheda.</p>
        ) : null}
      </div>
    </div>
  );
}

function KanbanCard({ row, onOpenRow, props }: { row: RowT; onOpenRow: (id: string) => void; props: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: row.id });
  const drop = useDroppable({ id: `card:${row.id}` });
  return (
    <div
      ref={(el) => { setNodeRef(el); drop.setNodeRef(el); }}
      data-card-id={row.id}
      {...listeners}
      {...attributes}
      className={`db-card cursor-grab px-3 py-2.5 text-sm active:cursor-grabbing ${isDragging ? "opacity-40" : ""} ${drop.isOver && !isDragging ? "ring-1 ring-app-accent" : ""}`}
      onClick={() => onOpenRow(row.id)}
    >
      <p className="flex items-start gap-1.5 font-medium leading-snug">
        {row.icon && <span className="shrink-0 text-[15px] leading-5">{row.icon}</span>}
        <span className="min-w-0 break-words">{row.title || "Senza titolo"}</span>
      </p>
      {props}
    </div>
  );
}
