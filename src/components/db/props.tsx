"use client";

import { useRef, useState } from "react";
import { Paperclip, X } from "lucide-react";
import type { DbColumn } from "../types";
import { formatFormulaValue } from "./formula";

export {
  TYPE_LABEL, EXTRA_TYPES, COMPUTED_TYPES, formulaResult, rawValue, displayValue,
  type PropRow, type PropContext, type FileRef,
} from "./values";
import { COMPUTED_TYPES, displayValue, formulaResult, type FileRef, type PropContext, type PropRow } from "./values";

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
  const inputCls = compact ? "neu-bare db-cell-input" : "neu-bare db-cell-input h-7";

  if (COMPUTED_TYPES.has(col.type)) {
    if (col.type === "formula") {
      const { value: v, error } = formulaResult(col, row, ctx);
      return (
        <span className={`jv-num text-sm ${error ? "text-red-600" : ""}`} title={error || col.formula}>
          {error ? "Errore nella formula" : formatFormulaValue(v)}
        </span>
      );
    }
    return <span className="jv-num text-sm text-app-text2">{displayValue(col, row, ctx)}</span>;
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
