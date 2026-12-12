"use client";

import { useRef, useState } from "react";
import { Paperclip, X } from "lucide-react";
import type { DbColumn, DbColumnType } from "../types";
import { evalFormula, formatFormulaValue, type FormulaValue } from "./formula";

export const TYPE_LABEL: Record<DbColumnType, string> = {
  text: "Testo",
  number: "Numero",
  select: "Select",
  multiselect: "Multi-select",
  status: "Stato",
  date: "Data",
  user: "Utente",
  checkbox: "Checkbox",
  url: "URL",
  email: "Email",
  phone: "Telefono",
  file: "File",
  relation: "Relazione",
  formula: "Formula",
  created_time: "Creato il",
  created_by: "Creato da",
  last_edited: "Ultima modifica",
  id: "ID",
};

/** Tipi gestiti da questo modulo (gli altri restano negli editor esistenti). */
export const EXTRA_TYPES = new Set<DbColumnType>([
  "email", "phone", "file", "relation", "formula", "created_time", "created_by", "last_edited", "id",
]);

/** Tipi calcolati: non si modificano a mano. */
export const COMPUTED_TYPES = new Set<DbColumnType>(["formula", "created_time", "created_by", "last_edited", "id"]);

export interface PropRow {
  id: string;
  title: string;
  properties: Record<string, unknown> | null;
  createdAt?: string;
  updatedAt?: string;
  creator?: { name: string } | null;
}

export interface PropContext {
  columns: DbColumn[];
  /** Tutte le pagine del workspace (per le relazioni) */
  pages: { id: string; title: string; icon?: string | null; parentId: string | null; isDatabase?: boolean }[];
  /** Posizione della riga per creazione, se manca __id */
  rowIndex?: number;
  onOpenPage?: (id: string) => void;
}

export type FileRef = { name: string; url: string };

const fmtDateTime = (iso?: string) =>
  iso ? new Date(iso).toLocaleString("it-IT", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";

/** Risultato (valore + errore) di una formula: unica implementazione, usata da cella, ordinamento e ricerca. */
export function formulaResult(col: DbColumn, row: PropRow, ctx: PropContext, depth = 0) {
  if (depth > 5) return { value: null as FormulaValue, error: "" };
  return evalFormula(col.formula || "", (name) => {
    const c = ctx.columns.find((x) => x.name === name);
    if (c) return rawValue(c, row, ctx, depth + 1);
    return name === "Titolo" || name === "Nome" || name === "Name" ? row.title : null;
  });
}

/** Valore «grezzo» di una proprietà, compresi i tipi calcolati (usato da formule, ricerca e ordinamento). */
export function rawValue(col: DbColumn, row: PropRow, ctx: PropContext, depth = 0): FormulaValue {
  const v = row.properties?.[col.name];
  switch (col.type) {
    case "created_time": return row.createdAt ? new Date(row.createdAt) : null;
    case "last_edited": return row.updatedAt ? new Date(row.updatedAt) : null;
    case "created_by": return row.creator?.name ?? null;
    case "id": {
      const n = Number(row.properties?.__id) || (ctx.rowIndex !== undefined ? ctx.rowIndex + 1 : null);
      return n === null ? null : col.prefix ? `${col.prefix}-${n}` : n;
    }
    case "formula": return formulaResult(col, row, ctx, depth).value;
    case "relation":
      return Array.isArray(v) ? (v as string[]).map((id) => ctx.pages.find((p) => p.id === id)?.title || "") : [];
    case "file":
      return Array.isArray(v) ? (v as FileRef[]).map((f) => f.name) : [];
    case "number": return typeof v === "number" ? v : v === null || v === undefined || v === "" ? null : Number(v);
    case "checkbox": return Boolean(v);
    default: return (v as FormulaValue) ?? null;
  }
}

/** Testo leggibile di una proprietà (tabella, galleria, ricerca). */
export function displayValue(col: DbColumn, row: PropRow, ctx: PropContext): string {
  if (col.type === "created_time") return fmtDateTime(row.createdAt);
  if (col.type === "last_edited") return fmtDateTime(row.updatedAt);
  return formatFormulaValue(rawValue(col, row, ctx));
}

/** Editor/visualizzazione per i tipi nuovi. `compact` = cella di tabella. */
export function ExtraPropEditor({
  col,
  row,
  ctx,
  readOnly,
  compact,
  onSave,
}: {
  col: DbColumn;
  row: PropRow;
  ctx: PropContext;
  readOnly: boolean;
  compact?: boolean;
  onSave: (value: unknown) => void;
}) {
  const value = row.properties?.[col.name];
  const inputCls = compact ? "neu-bare w-full rounded px-1.5 py-1 text-xs outline-none" : "h-8 w-full max-w-72 text-sm outline-none";

  if (COMPUTED_TYPES.has(col.type)) {
    if (col.type === "formula") {
      const { value: v, error } = formulaResult(col, row, ctx);
      return (
        <span className={`jv-num ${compact ? "text-xs" : "text-sm"} ${error ? "text-red-600" : ""}`} title={error || col.formula}>
          {error ? "Errore nella formula" : formatFormulaValue(v)}
        </span>
      );
    }
    return <span className={`jv-num text-app-text2 ${compact ? "text-xs" : "text-sm"}`}>{displayValue(col, row, ctx)}</span>;
  }

  if (col.type === "email" || col.type === "phone") {
    const textVal = value === null || value === undefined ? "" : String(value);
    const href = textVal ? (col.type === "email" ? `mailto:${textVal}` : `tel:${textVal.replace(/[^\d+]/g, "")}`) : "";
    return (
      <span className="flex items-center gap-1">
        <input
          type={col.type === "email" ? "email" : "tel"}
          defaultValue={textVal}
          key={`${col.id}-${textVal}`}
          disabled={readOnly}
          placeholder={col.type === "email" ? "nome@dominio.it" : "+39 …"}
          aria-label={col.name}
          onBlur={(e) => { if (e.target.value !== textVal) onSave(e.target.value.trim() || null); }}
          className={inputCls}
        />
        {href && (
          <a href={href} className="shrink-0 text-[11px] text-app-accent hover:underline" title={col.type === "email" ? "Scrivi" : "Chiama"}>
            {col.type === "email" ? "✉" : "☎"}
          </a>
        )}
      </span>
    );
  }

  if (col.type === "relation") {
    return <RelationEditor col={col} value={value} ctx={ctx} readOnly={readOnly} compact={compact} onSave={onSave} />;
  }

  if (col.type === "file") {
    return <FileEditor col={col} value={value} pageId={row.id} readOnly={readOnly} compact={compact} onSave={onSave} />;
  }

  return null;
}

function RelationEditor({
  col, value, ctx, readOnly, compact, onSave,
}: { col: DbColumn; value: unknown; ctx: PropContext; readOnly: boolean; compact?: boolean; onSave: (v: unknown) => void }) {
  const ids = Array.isArray(value) ? (value as string[]) : [];
  const candidates = ctx.pages.filter((p) => p.parentId === col.relationDbId && !ids.includes(p.id));
  return (
    <div className={`flex flex-wrap items-center gap-1 ${compact ? "text-xs" : "text-sm"}`}>
      {ids.map((id) => {
        const p = ctx.pages.find((x) => x.id === id);
        return (
          <span key={id} className="neu-badge inline-flex items-center gap-1">
            <button type="button" className="hover:text-app-accent" onClick={() => ctx.onOpenPage?.(id)}>
              {p?.icon || "📄"} {p?.title || "Pagina eliminata"}
            </button>
            {!readOnly && (
              <button type="button" aria-label="Rimuovi collegamento" onClick={() => onSave(ids.filter((x) => x !== id))}>
                <X className="size-3" aria-hidden />
              </button>
            )}
          </span>
        );
      })}
      {!readOnly && col.relationDbId && (
        <select
          value=""
          aria-label={`Collega ${col.name}`}
          onChange={(e) => { if (e.target.value) onSave([...ids, e.target.value]); }}
          className="neu-bare max-w-32 cursor-pointer rounded px-1 py-0.5 text-xs text-app-text3 outline-none"
        >
          <option value="">+ Collega</option>
          {candidates.map((p) => <option key={p.id} value={p.id}>{p.title || "Senza titolo"}</option>)}
        </select>
      )}
      {!col.relationDbId && <span className="text-xs text-app-text3">Scegli il database collegato dal menu colonna</span>}
    </div>
  );
}

function FileEditor({
  col, value, pageId, readOnly, compact, onSave,
}: { col: DbColumn; value: unknown; pageId: string; readOnly: boolean; compact?: boolean; onSave: (v: unknown) => void }) {
  const files = Array.isArray(value) ? (value as FileRef[]) : [];
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    setBusy(true);
    setErr("");
    const added: FileRef[] = [];
    for (const f of Array.from(list)) {
      const fd = new FormData();
      fd.append("file", f);
      fd.append("pageId", pageId);
      const res = await fetch("/api/files", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setErr(data.error || "Caricamento non riuscito"); continue; }
      added.push({ name: data.name, url: data.url });
    }
    if (added.length) onSave([...files, ...added]);
    setBusy(false);
  };
  return (
    <div className={`flex flex-wrap items-center gap-1 ${compact ? "text-xs" : "text-sm"}`}>
      {files.map((f, i) => (
        <span key={`${f.url}-${i}`} className="neu-badge inline-flex max-w-48 items-center gap-1">
          <a href={f.url} target="_blank" rel="noopener noreferrer" className="truncate hover:text-app-accent">{f.name}</a>
          {!readOnly && (
            <button type="button" aria-label={`Rimuovi ${f.name}`} onClick={() => onSave(files.filter((_, j) => j !== i))}>
              <X className="size-3" aria-hidden />
            </button>
          )}
        </span>
      ))}
      {!readOnly && (
        <>
          <button type="button" disabled={busy} onClick={() => input.current?.click()} className="inline-flex items-center gap-1 text-xs text-app-text3 hover:text-app-accent">
            <Paperclip className="size-3" aria-hidden />
            {busy ? "Caricamento…" : "Aggiungi file"}
          </button>
          <input ref={input} type="file" multiple hidden aria-label={`Carica file in ${col.name}`} onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
        </>
      )}
      {err && <span className="text-[11px] text-red-600">{err}</span>}
    </div>
  );
}
