"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { DbColumn } from "../types";
import type { RowT } from "./rowTypes";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Calendario mensile come in Notion: griglia a righe sottili, oggi evidenziato, schede trascinabili tra i giorni. */
export default function CalendarView({
  rows,
  dateColumn,
  cursor,
  onCursor,
  onOpen,
  onAdd,
  onMove,
  renderProps,
}: {
  rows: RowT[];
  dateColumn: DbColumn | null;
  cursor: Date;
  onCursor: (d: Date) => void;
  onOpen: (id: string) => void;
  onAdd?: (iso: string) => void;
  onMove?: (rowId: string, iso: string) => void;
  renderProps?: (r: RowT) => React.ReactNode;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overDay, setOverDay] = useState<string | null>(null);
  if (!dateColumn) {
    return (
      <div className="db-line rounded-lg border border-dashed p-6 text-center text-sm text-app-text2">
        Il calendario usa una proprietà di tipo Data. Aggiungine una, per esempio Scadenza.
      </div>
    );
  }
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7;
  // settimane intere: giorni del mese prima e dopo, attenuati (come Notion)
  const start = new Date(year, month, 1 - lead);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const weeks = Math.ceil((lead + daysInMonth) / 7);
  const cells = Array.from({ length: weeks * 7 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  const today = iso(new Date());
  const byDay = new Map<string, RowT[]>();
  for (const row of rows) {
    const key = String(row.properties?.[dateColumn.name] ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    const list = byDay.get(key) || [];
    list.push(row);
    byDay.set(key, list);
  }
  const label = cursor.toLocaleDateString("it-IT", { month: "long", year: "numeric" });

  return (
    <div data-testid="db-calendar">
      <div className="mb-2 flex items-center gap-1">
        <p className="text-base font-semibold capitalize">{label}</p>
        <span className="ml-auto" />
        <button type="button" className="db-tool" aria-label="Mese precedente" onClick={() => onCursor(new Date(year, month - 1, 1))}>
          <ChevronLeft className="size-4" aria-hidden />
        </button>
        <button type="button" className="db-tool px-2" onClick={() => onCursor(new Date())}>Oggi</button>
        <button type="button" className="db-tool" aria-label="Mese successivo" onClick={() => onCursor(new Date(year, month + 1, 1))}>
          <ChevronRight className="size-4" aria-hidden />
        </button>
      </div>
      <div className="overflow-x-auto" data-testid="db-calendar-scroll">
      <div className="min-w-[44rem]">
      <div className="db-line grid grid-cols-7 border-b text-[12px] text-app-text3">
        {["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"].map((d) => (
          <div key={d} className="px-2 py-1.5">{d}</div>
        ))}
      </div>
      <div className="db-line grid grid-cols-7 border-l">
        {cells.map((d) => {
          const key = iso(d);
          const items = byDay.get(key) || [];
          const out = d.getMonth() !== month;
          const weekend = d.getDay() === 0 || d.getDay() === 6;
          return (
            <div
              key={key}
              data-day={key}
              className={`db-line group/day min-h-28 border-b border-r p-1 ${weekend || out ? "bg-[var(--db-hover)]/50" : ""} ${overDay === key ? "ring-1 ring-inset ring-app-accent" : ""}`}
              onDragOver={(e) => { if (dragId && onMove) { e.preventDefault(); if (overDay !== key) setOverDay(key); } }}
              onDragLeave={() => setOverDay(null)}
              onDrop={(e) => {
                e.preventDefault();
                const id = dragId;
                setDragId(null);
                setOverDay(null);
                if (id && onMove) onMove(id, key);
              }}
            >
              <div className="mb-1 flex h-6 items-center justify-between">
                {onAdd ? (
                  <button type="button" aria-label={`Nuova riga il ${key}`} className="db-tool size-6 min-w-6 p-0 opacity-100 md:opacity-0 md:group-hover/day:opacity-100 md:focus:opacity-100" onClick={() => onAdd(key)}>
                    <Plus className="size-3.5" aria-hidden />
                  </button>
                ) : <span />}
                <span
                  className={`jv-num flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[12px] ${key === today ? "bg-[var(--db-accent)] font-semibold text-white" : out ? "text-app-text3 opacity-60" : "text-app-text2"}`}
                >
                  {d.getDate() === 1 ? d.toLocaleDateString("it-IT", { day: "numeric", month: "short" }) : d.getDate()}
                </span>
              </div>
              <div className="space-y-1">
                {items.slice(0, 4).map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    draggable={!!onMove}
                    onDragStart={(e) => { setDragId(r.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", r.title); }}
                    onDragEnd={() => { setDragId(null); setOverDay(null); }}
                    onClick={() => onOpen(r.id)}
                    data-row-id={r.id}
                    className={`db-card block w-full px-1.5 py-1 text-left text-[12px] ${dragId === r.id ? "opacity-40" : ""}`}
                  >
                    <span className="block truncate font-medium">{r.icon ? `${r.icon} ` : ""}{r.title || "Senza titolo"}</span>
                    {renderProps?.(r)}
                  </button>
                ))}
                {items.length > 4 && <p className="px-1 text-[11px] text-app-text3">+{items.length - 4} altre</p>}
              </div>
            </div>
          );
        })}
      </div>
      </div>
      </div>
    </div>
  );
}
