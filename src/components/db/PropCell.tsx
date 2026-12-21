"use client";

import { useRef, useState } from "react";
import { X } from "lucide-react";
import Popover from "./Popover";
import { DbColumn } from "../types";
import { COMPUTED_TYPES, EXTRA_TYPES, ExtraPropEditor, type PropContext } from "./props";
import { fmtDate, OptionPill, UserPill } from "./PropValue";
import type { RowT } from "./rowTypes";

/** Selettore nativo trasparente sopra l'etichetta: si vede la «pill» di Notion, si sceglie con il menu del sistema. */
const overlay = "neu-bare absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default";

/** Cella di tabella: valore piatto, modificabile sul posto (come le celle di Notion). */
export default function PropCell({
  col,
  row,
  ctx,
  members,
  readOnly,
  onSave,
  onAddOption,
}: {
  col: DbColumn;
  row: RowT;
  ctx: PropContext;
  members: { id: string; name: string }[];
  readOnly: boolean;
  onSave: (properties: Record<string, unknown>, extra?: Record<string, unknown>) => void;
  /** Se presente, i menu delle opzioni offrono «Nuova opzione…» (come «Crea» di Notion). */
  onAddOption?: (label: string) => Promise<void>;
}) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const value = row.properties?.[col.name];
  const save = (v: unknown, extra?: Record<string, unknown>) => onSave({ ...(row.properties || {}), [col.name]: v }, extra);

  const NEW = "__new_option__";
  const canCreate = !!onAddOption && !readOnly;
  const commitNew = async (apply: (label: string) => void) => {
    const label = draft.trim();
    if (!label || busy) return;
    const existing = col.options?.find((o) => o.label.toLowerCase() === label.toLowerCase());
    setBusy(true);
    setErr("");
    try {
      if (!existing) await onAddOption!(label);
      apply(existing ? existing.label : label);
      setCreating(false);
      setDraft("");
    } catch (e) {
      setErr((e as Error).message || "Impossibile creare l'opzione");
    } finally {
      setBusy(false);
    }
  };
  const creator = (apply: (label: string) => void) => (
    <Popover anchor={anchorRef.current} open={creating} onClose={() => { setCreating(false); setDraft(""); setErr(""); }} width={240} label={`Crea opzione in ${col.name}`}>
      <form onSubmit={(e) => { e.preventDefault(); void commitNew(apply); }} className="flex flex-col gap-1.5">
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Nome della nuova opzione"
          aria-label={`Nuova opzione di ${col.name}`}
          className="neu-bare db-field w-full"
        />
        {err && <span className="px-1 text-xs text-app-danger">{err}</span>}
        <button type="submit" disabled={!draft.trim() || busy} data-testid="create-option" className="rounded-md px-2 py-1.5 text-left text-sm text-app-accent hover:bg-[var(--db-hover)] disabled:opacity-50">
          {draft.trim() ? `Crea «${draft.trim()}»` : "Crea"}
        </button>
      </form>
    </Popover>
  );

  if (EXTRA_TYPES.has(col.type)) {
    return (
      <ExtraPropEditor
        col={col}
        row={row}
        ctx={ctx}
        readOnly={readOnly || COMPUTED_TYPES.has(col.type)}
        compact
        onSave={save}
      />
    );
  }

  if (col.type === "checkbox") {
    return (
      <input
        type="checkbox"
        checked={Boolean(value)}
        disabled={readOnly}
        aria-label={col.name}
        onChange={(e) => save(e.target.checked)}
        className="size-4 cursor-pointer accent-[var(--db-accent)]"
      />
    );
  }

  if (col.type === "status" || col.type === "select") {
    const opt = col.options?.find((o) => o.label === value);
    return (
      <span ref={anchorRef} className="relative flex min-h-6 min-w-0 items-center">
        {value ? <OptionPill label={String(value)} color={opt?.color} dot={col.type === "status"} /> : <span className="h-5 w-full" />}
        <select
          value={(value as string) || ""}
          disabled={readOnly}
          aria-label={col.name}
          onChange={(e) => {
            if (e.target.value === NEW) { setCreating(true); return; }
            save(e.target.value || null);
          }}
          className={overlay}
        >
          <option value="">Vuoto</option>
          {col.options?.map((o) => <option key={o.label} value={o.label}>{o.label}</option>)}
          {canCreate && <option value={NEW}>＋ Nuova opzione…</option>}
        </select>
        {canCreate && creator((label) => save(label))}
      </span>
    );
  }

  if (col.type === "multiselect") {
    const selected = Array.isArray(value) ? (value as string[]) : [];
    const rest = (col.options || []).filter((o) => !selected.includes(o.label));
    return (
      <div ref={anchorRef as unknown as React.RefObject<HTMLDivElement>} className="group/ms flex min-h-6 flex-wrap items-center gap-1">
        {selected.map((s) => (
          <span key={s} className="relative inline-flex items-center">
            <OptionPill label={s} color={col.options?.find((o) => o.label === s)?.color} />
            {!readOnly && (
              <button
                type="button"
                onClick={() => save(selected.filter((x) => x !== s))}
                aria-label={`Rimuovi ${s}`}
                title="Rimuovi il tag"
                className="ml-0.5 hidden text-app-text3 hover:text-app-accent group-hover/ms:inline-flex"
              >
                <X className="size-3" aria-hidden />
              </button>
            )}
          </span>
        ))}
        {!readOnly && (rest.length > 0 || canCreate) && (
          <select
            value=""
            aria-label={`Aggiungi ${col.name}`}
            onChange={(e) => {
              if (e.target.value === NEW) { setCreating(true); return; }
              if (e.target.value) save([...selected, e.target.value]);
            }}
            className="neu-bare w-6 cursor-pointer text-xs text-app-text3 opacity-0 group-hover/ms:opacity-100 focus:opacity-100"
          >
            <option value="">+</option>
            {rest.map((o) => <option key={o.label} value={o.label}>{o.label}</option>)}
            {canCreate && <option value={NEW}>＋ Nuova opzione…</option>}
          </select>
        )}
        {canCreate && creator((label) => save(selected.includes(label) ? selected : [...selected, label]))}
      </div>
    );
  }

  if (col.type === "user") {
    const name = value === undefined || value === null ? "" : String(value);
    return (
      <span className="relative flex min-h-6 min-w-0 items-center">
        {name ? <UserPill name={name} /> : <span className="h-5 w-full" />}
        <select
          value={name}
          disabled={readOnly}
          aria-label={col.name}
          onChange={(e) => {
            const n = e.target.value || null;
            const member = members.find((m) => m.name === n);
            // salva il nome nella proprietà e imposta l'assegnatario reale (per l'Hub)
            save(n, { assigneeId: member?.id || null });
          }}
          className={overlay}
        >
          <option value="">Vuoto</option>
          {members.map((m) => <option key={m.id} value={m.name}>{m.name}</option>)}
        </select>
      </span>
    );
  }

  if (col.type === "date") {
    const iso = (value as string) || "";
    return (
      <span className="relative flex min-h-6 min-w-0 items-center text-sm">
        <span className={iso ? "truncate" : "h-5 w-full"}>{iso ? fmtDate(iso) : ""}</span>
        <input
          type="date"
          value={iso}
          disabled={readOnly}
          aria-label={col.name}
          onClick={(e) => { try { (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.(); } catch {} }}
          onChange={(e) => save(e.target.value || null)}
          className={overlay}
        />
      </span>
    );
  }

  if (col.type === "url") {
    const textVal = value === null || value === undefined ? "" : String(value);
    return (
      <input
        type="url"
        defaultValue={textVal}
        key={textVal}
        disabled={readOnly}
        aria-label={col.name}
        onBlur={(e) => { if (e.target.value !== textVal) save(e.target.value || null); }}
        className="neu-bare db-cell-input underline decoration-app-text3/50 underline-offset-2"
      />
    );
  }

  const textVal = value === null || value === undefined ? "" : String(value);
  return (
    <input
      type={col.type === "number" ? "number" : "text"}
      defaultValue={textVal}
      key={textVal}
      disabled={readOnly}
      title={col.name}
      onBlur={(e) => {
        if (e.target.value !== textVal) {
          const v = col.type === "number" ? (e.target.value === "" ? null : Number(e.target.value)) : e.target.value || null;
          save(v);
        }
      }}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
      className={`neu-bare db-cell-input jv-num ${col.type === "number" ? "text-right" : ""}`}
    />
  );
}
