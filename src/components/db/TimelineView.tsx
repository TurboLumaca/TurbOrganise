"use client";

import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import type { DbColumn } from "../types";

type Row = { id: string; title: string; icon: string | null; properties?: Record<string, unknown> | null };

const DAY = 86400000;
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parse = (v: unknown) => {
  const s = String(v ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const diffDays = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / DAY);
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/**
 * Vista Timeline: una barra per riga, dalla prima proprietà Data (inizio) alla seconda (fine, se c'è).
 * Trascina la barra per spostarla, il bordo destro per cambiare la fine.
 */
export default function TimelineView({
  rows, dateColumns, onOpen, onUpdate, onAdd,
}: {
  rows: Row[];
  dateColumns: DbColumn[];
  onOpen: (id: string) => void;
  onUpdate?: (row: Row, props: Record<string, unknown>) => Promise<void>;
  onAdd?: (props: Record<string, unknown>) => void;
}) {
  const [startCol, setStartCol] = useState(dateColumns[0]?.name || "");
  const [endCol, setEndCol] = useState(dateColumns[1]?.name || "");
  const [zoom, setZoom] = useState<"day" | "week">("day");
  const today = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
  const [from, setFrom] = useState(() => addDays(today, -7));
  const [drag, setDrag] = useState<{ id: string; kind: "move" | "end"; x0: number; delta: number } | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;

  if (dateColumns.length === 0) {
    return (
      <div className="db-line rounded-lg border border-dashed p-6 text-center text-sm text-app-text2">
        La Timeline usa una proprietà di tipo Data (inizio) e, se vuoi, una seconda (fine). Aggiungile con Proprietà.
      </div>
    );
  }
  const cell = zoom === "day" ? 36 : 14;
  const span = zoom === "day" ? 35 : 98;
  const days = Array.from({ length: span }, (_, i) => addDays(from, i));
  const sc = dateColumns.some((c) => c.name === startCol) ? startCol : dateColumns[0].name;
  const ec = endCol && endCol !== sc && dateColumns.some((c) => c.name === endCol) ? endCol : "";

  const startDrag = (e: React.PointerEvent, row: Row, kind: "move" | "end") => {
    if (!onUpdate) return;
    e.preventDefault();
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ id: row.id, kind, x0: e.clientX, delta: 0 });
  };
  const moveDrag = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    setDrag({ ...d, delta: Math.round((e.clientX - d.x0) / cell) });
  };
  const endDrag = async (row: Row, s: Date, en: Date) => {
    const d = dragRef.current;
    setDrag(null);
    if (!d || !onUpdate) return;
    if (d.delta === 0) {
      if (d.kind === "move") onOpen(row.id);
      return;
    }
    const props = { ...(row.properties || {}) };
    if (d.kind === "move") {
      props[sc] = iso(addDays(s, d.delta));
      if (ec) props[ec] = iso(addDays(en, d.delta));
    } else {
      const next = addDays(en, d.delta);
      if (ec) props[ec] = iso(next < s ? s : next);
    }
    await onUpdate(row, props);
  };

  const label = `${from.toLocaleDateString("it-IT", { day: "numeric", month: "short" })} – ${addDays(from, span - 1).toLocaleDateString("it-IT", { day: "numeric", month: "short", year: "numeric" })}`;
  const sel = "neu-bare db-field h-7 text-xs";
  const undated = rows.filter((r) => !parse(r.properties?.[sc]));

  return (
    <div data-testid="db-timeline">
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-app-text2">
        <button type="button" className="db-tool" aria-label="Indietro" onClick={() => setFrom(addDays(from, -Math.round(span / 3)))}><ChevronLeft className="size-4" aria-hidden /></button>
        <span className="min-w-44 text-center text-sm font-semibold">{label}</span>
        <button type="button" className="db-tool" aria-label="Avanti" onClick={() => setFrom(addDays(from, Math.round(span / 3)))}><ChevronRight className="size-4" aria-hidden /></button>
        <button type="button" className="db-tool px-2" onClick={() => setFrom(addDays(today, -7))}>Oggi</button>
        <select className={sel} value={zoom} onChange={(e) => setZoom(e.target.value as "day" | "week")} aria-label="Scala">
          <option value="day">Giorni</option>
          <option value="week">Settimane</option>
        </select>
        <label className="ml-auto flex items-center gap-1">Inizio
          <select className={sel} value={sc} onChange={(e) => setStartCol(e.target.value)} data-testid="timeline-start">
            {dateColumns.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1">Fine
          <select className={sel} value={ec} onChange={(e) => setEndCol(e.target.value)} data-testid="timeline-end">
            <option value="">—</option>
            {dateColumns.filter((c) => c.name !== sc).map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
          </select>
        </label>
      </div>
      <div className="db-line overflow-x-auto rounded-lg border">
        <div style={{ width: 220 + span * cell }} className="relative">
          <div className="db-line flex border-b text-[10px] text-app-text3">
            <div className="sticky left-0 z-10 w-[220px] shrink-0 bg-app-bg px-2 py-1">Nome</div>
            {days.map((d) => {
              const isMonday = d.getDay() === 1;
              const show = zoom === "day" || isMonday;
              return (
                <div key={iso(d)} style={{ width: cell }} className={`shrink-0 py-1 text-center ${iso(d) === iso(today) ? "font-bold text-app-accent" : ""} ${d.getDay() === 0 || d.getDay() === 6 ? "bg-app-hover/50" : ""}`}>
                  {show ? (zoom === "day" ? d.getDate() : d.toLocaleDateString("it-IT", { day: "numeric", month: "short" })) : ""}
                </div>
              );
            })}
          </div>
          {rows.filter((r) => parse(r.properties?.[sc])).map((row) => {
            const s = parse(row.properties?.[sc])!;
            const en0 = ec ? parse(row.properties?.[ec]) : null;
            const en = en0 && en0 >= s ? en0 : s;
            const d = drag?.id === row.id ? drag : null;
            const offS = diffDays(from, s) + (d?.kind === "move" ? d.delta : 0);
            const offE = diffDays(from, en) + (d ? d.delta : 0);
            const left = Math.max(offS, -1) * cell;
            const width = Math.max(1, Math.min(offE, span) - Math.max(offS, -1) + 1) * cell;
            const visible = offE >= 0 && offS < span;
            return (
              <div key={row.id} className="db-line flex h-9 items-center border-b hover:bg-[var(--db-hover)]">
                <button type="button" className="sticky left-0 z-10 w-[220px] shrink-0 truncate bg-app-bg px-2 text-left text-sm hover:text-app-accent" onClick={() => onOpen(row.id)}>
                  {row.icon || "📄"} {row.title}
                </button>
                <div className="relative h-full" style={{ width: span * cell }}>
                  {visible && (
                    <div
                      data-testid={`timeline-bar-${row.title}`}
                      className={`absolute top-1.5 flex h-6 items-center rounded-md bg-app-accent/80 px-2 text-[11px] text-white shadow ${onUpdate ? "cursor-grab active:cursor-grabbing" : ""}`}
                      style={{ left, width }}
                      onPointerDown={(e) => startDrag(e, row, "move")}
                      onPointerMove={moveDrag}
                      onPointerUp={() => void endDrag(row, s, en)}
                      onClick={() => !onUpdate && onOpen(row.id)}
                      title={`${iso(s)}${ec ? ` → ${iso(en)}` : ""}`}
                    >
                      <span className="truncate">{row.title}</span>
                      {onUpdate && ec && (
                        <span
                          className="absolute right-0 top-0 h-full w-2 cursor-ew-resize rounded-r-md bg-black/20"
                          data-testid={`timeline-resize-${row.title}`}
                          onPointerDown={(e) => startDrag(e, row, "end")}
                          onPointerMove={moveDrag}
                          onPointerUp={() => void endDrag(row, s, en)}
                        />
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          {onAdd && (
            <button type="button" className="flex items-center gap-1 px-2 py-2 text-xs text-app-text3 hover:text-app-accent" onClick={() => onAdd({ [sc]: iso(today), ...(ec ? { [ec]: iso(addDays(today, 3)) } : {}) })}>
              <Plus className="size-3" aria-hidden /> Nuova
            </button>
          )}
        </div>
      </div>
      {undated.length > 0 && (
        <p className="mt-2 text-xs text-app-text3">
          Senza data: {undated.map((r) => (
            <button key={r.id} type="button" className="mr-2 underline hover:text-app-accent" onClick={() => onOpen(r.id)}>{r.title}</button>
          ))}
        </p>
      )}
    </div>
  );
}
