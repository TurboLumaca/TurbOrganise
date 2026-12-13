"use client";

import { useDraggable, useDroppable } from "@dnd-kit/core";
import { FileText, Plus } from "lucide-react";
import type { RowT } from "./rowTypes";

export function KanbanColumn({
  label, color, rows, onOpenRow, onAdd,
}: {
  label: string;
  color: string;
  rows: RowT[];
  onOpenRow: (id: string) => void;
  onAdd?: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: label === "Senza stato" ? "__none__" : label });
  return (
    <div
      ref={setNodeRef}
      className={`w-64 shrink-0 rounded-xl p-2 min-h-32 transition-shadow ${isOver ? "neu-inset" : ""}`}
    >
      <div className="flex items-center gap-2 px-1.5 pb-2">
        <span className="size-2.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
        <span className="truncate text-xs font-semibold text-app-text">{label}</span>
        <span className="jv-num text-[11px] text-app-text3">{rows.length}</span>
        {onAdd && (
          <button onClick={onAdd} className="neu-icon ml-auto flex items-center gap-0.5 px-1 text-xs text-app-text3" title="Nuova riga in questa colonna">
            <Plus className="size-3" aria-hidden />
            Nuova
          </button>
        )}
      </div>
      <div className="space-y-1.5">
        {rows.map((r) => <KanbanCard key={r.id} row={r} onOpenRow={onOpenRow} />)}
        {rows.length === 0 && (
          <p className="py-3 text-center text-[11px] text-app-text3">
            {onAdd ? "Nessuna riga: aggiungine una." : "Trascina qui una scheda."}
          </p>
        )}
      </div>
    </div>
  );
}

function KanbanCard({ row, onOpenRow }: { row: RowT; onOpenRow: (id: string) => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: row.id });
  const drop = useDroppable({ id: `card:${row.id}` });
  return (
    <div
      ref={(el) => { setNodeRef(el); drop.setNodeRef(el); }}
      data-card-id={row.id}
      {...listeners}
      {...attributes}
      className={`neu-raised cursor-grab px-3 py-2 text-sm active:cursor-grabbing hover:text-app-accent ${isDragging ? "opacity-40" : ""} ${drop.isOver && !isDragging ? "ring-1 ring-app-accent" : ""}`}
      onClick={() => onOpenRow(row.id)}
    >
      <span className="inline-flex items-center gap-1.5">
        <span className="shrink-0 text-[13px]">{row.icon || <FileText className="inline size-3.5" aria-hidden />}</span>
        <span className="truncate">{row.title}</span>
      </span>
    </div>
  );
}
