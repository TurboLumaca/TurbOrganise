"use client";

import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { DbColumn } from "../types";
import type { RowT } from "./rowTypes";

export default function CalendarView({
  rows,
  dateColumn,
  cursor,
  onCursor,
  onOpen,
  onAdd,
}: {
  rows: RowT[];
  dateColumn: DbColumn | null;
  cursor: Date;
  onCursor: (d: Date) => void;
  onOpen: (id: string) => void;
  onAdd?: (iso: string) => void;
}) {
  if (!dateColumn) {
    return (
      <div className="neu-inset rounded-xl p-6 text-center text-sm text-app-text2">
        Il calendario usa una proprietà di tipo Data. Aggiungine una con Proprietà, per esempio Scadenza.
      </div>
    );
  }
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const cells: (Date | null)[] = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= days; d++) cells.push(new Date(year, month, d));
  while (cells.length % 7) cells.push(null);
  const iso = (d: Date) => {
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${d.getFullYear()}-${m}-${day}`;
  };
  const today = iso(new Date());
  const byDay = new Map<string, RowT[]>();
  for (const row of rows) {
    const raw = String(row.properties?.[dateColumn.name] ?? "");
    const key = raw.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    const list = byDay.get(key) || [];
    list.push(row);
    byDay.set(key, list);
  }
  const label = cursor.toLocaleDateString("it-IT", { month: "long", year: "numeric" });

  return (
    <div data-testid="db-calendar">
      <div className="mb-3 flex items-center gap-2">
        <button type="button" className="neu-icon" aria-label="Mese precedente" onClick={() => onCursor(new Date(year, month - 1, 1))}>
          <ChevronLeft className="size-4" aria-hidden />
        </button>
        <p className="min-w-36 text-center text-sm font-semibold capitalize">{label}</p>
        <button type="button" className="neu-icon" aria-label="Mese successivo" onClick={() => onCursor(new Date(year, month + 1, 1))}>
          <ChevronRight className="size-4" aria-hidden />
        </button>
        <button type="button" className="neu-btn ml-auto px-3 py-1 text-xs text-app-text2" onClick={() => onCursor(new Date())}>
          Oggi
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-[11px] text-app-text3">
        {["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"].map((d) => (
          <div key={d} className="px-1 py-1 text-center">{d}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {cells.map((d, i) => {
          if (!d) return <div key={`e-${i}`} className="min-h-20 rounded-lg" />;
          const key = iso(d);
          const items = byDay.get(key) || [];
          return (
            <div key={key} className={`min-h-20 rounded-lg p-1 ${key === today ? "neu-inset" : "bg-app-hover/40"}`}>
              <div className="mb-1 flex items-center justify-between">
                <span className="jv-num text-[11px] text-app-text2">{d.getDate()}</span>
                {onAdd && (
                  <button type="button" aria-label={`Nuova riga il ${key}`} className="text-app-text3 hover:text-app-accent" onClick={() => onAdd(key)}>
                    <Plus className="size-3" aria-hidden />
                  </button>
                )}
              </div>
              <div className="space-y-0.5">
                {items.slice(0, 3).map((r) => (
                  <button key={r.id} type="button" onClick={() => onOpen(r.id)} className="block w-full truncate rounded px-1 text-left text-[11px] hover:text-app-accent">
                    {r.icon || ""} {r.title}
                  </button>
                ))}
                {items.length > 3 && <p className="px-1 text-[10px] text-app-text3">+{items.length - 3}</p>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- Colonna Kanban ---------- */
