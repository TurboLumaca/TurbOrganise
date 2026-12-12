"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { api } from "./types";

type Op = { op: "eq" | "add" | "del"; text: string };
type Result = { a: { label: string; at: string }; b: { label: string; at: string }; added: number; removed: number; ops: Op[] };
export interface VersionLite { id: string; versionNumber: number; savedBy: string; createdAt: string }

/** Confronto tra due versioni: righe aggiunte in verde, rimosse in rosso, contesto compresso. */
export default function VersionCompare({
  pageId, versions, initialA, onClose,
}: {
  pageId: string;
  versions: VersionLite[];
  initialA: string;
  onClose: () => void;
}) {
  const [a, setA] = useState(initialA);
  const [b, setB] = useState("current");
  const [res, setRes] = useState<Result | null>(null);
  const [onlyChanges, setOnlyChanges] = useState(true);
  useEffect(() => {
    let cancelled = false;
    api<Result>(`/api/pages/${pageId}/versions/compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`)
      .then((r) => { if (!cancelled) setRes(r); })
      .catch(() => { if (!cancelled) setRes(null); });
    return () => { cancelled = true; };
  }, [pageId, a, b]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const options = [
    { id: "current", label: "Versione attuale" },
    ...versions.map((v) => ({ id: v.id, label: `v${v.versionNumber} · ${new Date(v.createdAt).toLocaleString("it-IT", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}` })),
  ];
  // Con «solo modifiche» si tengono 2 righe di contesto attorno a ogni cambiamento
  const rows: (Op | { op: "gap"; text: string })[] = [];
  if (res) {
    const keep = res.ops.map((o, i) => !onlyChanges || o.op !== "eq" || res.ops.slice(Math.max(0, i - 2), i + 3).some((x) => x.op !== "eq"));
    let skipped = 0;
    res.ops.forEach((o, i) => {
      if (keep[i]) {
        if (skipped) rows.push({ op: "gap", text: `… ${skipped} righe invariate` });
        skipped = 0;
        rows.push(o);
      } else skipped++;
    });
    if (skipped) rows.push({ op: "gap", text: `… ${skipped} righe invariate` });
  }
  const sel = "neu-btn max-w-60 px-2 py-1 text-xs";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={onClose} role="dialog" aria-label="Confronta versioni">
      <div className="neu-raised flex max-h-[85vh] w-full max-w-3xl flex-col bg-app-bg p-4" onClick={(e) => e.stopPropagation()} data-testid="version-compare">
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-app-text2">
          <h3 className="jv-label mr-2 text-sm">Confronta versioni</h3>
          <select className={sel} value={a} onChange={(e) => setA(e.target.value)} aria-label="Da" data-testid="compare-a">
            {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
          <span>→</span>
          <select className={sel} value={b} onChange={(e) => setB(e.target.value)} aria-label="A" data-testid="compare-b">
            {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
          <label className="ml-auto flex items-center gap-1">
            <input type="checkbox" checked={onlyChanges} onChange={(e) => setOnlyChanges(e.target.checked)} /> Solo modifiche
          </label>
          <button type="button" className="neu-icon" aria-label="Chiudi" onClick={onClose}><X className="size-4" aria-hidden /></button>
        </div>
        {res && (
          <p className="mb-2 text-xs text-app-text3" data-testid="compare-summary">
            <span className="text-green-700">+{res.added} aggiunte</span> · <span className="text-red-700">−{res.removed} rimosse</span>
          </p>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-app-border font-mono text-[13px] leading-relaxed">
          {!res && <p className="p-3 text-app-text3">Caricamento…</p>}
          {res && res.added + res.removed === 0 && <p className="p-3 text-app-text3">Nessuna differenza nel testo.</p>}
          {res && res.added + res.removed > 0 && rows.map((r, i) => (
            <div
              key={i}
              data-op={r.op}
              className={`whitespace-pre-wrap px-3 ${r.op === "add" ? "bg-green-500/15 text-green-900" : r.op === "del" ? "bg-red-500/15 text-red-900 line-through decoration-red-400/60" : r.op === "gap" ? "py-1 text-center text-[11px] text-app-text3" : "text-app-text2"}`}
            >
              {r.op === "add" ? "+ " : r.op === "del" ? "− " : r.op === "gap" ? "" : "  "}
              {r.text || " "}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
