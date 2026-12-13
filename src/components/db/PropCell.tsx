"use client";

import { DbColumn } from "../types";
import { COMPUTED_TYPES, EXTRA_TYPES, ExtraPropEditor, type PropContext } from "./props";
import type { RowT } from "./rowTypes";

export default function PropCell({
  col,
  row,
  ctx,
  members,
  readOnly,
  onSave,
}: {
  col: DbColumn;
  row: RowT;
  ctx: PropContext;
  members: { id: string; name: string }[];
  readOnly: boolean;
  onSave: (properties: Record<string, unknown>, extra?: Record<string, unknown>) => void;
}) {
  const value = row.properties?.[col.name];

  if (EXTRA_TYPES.has(col.type)) {
    return (
      <ExtraPropEditor
        col={col}
        row={row}
        ctx={ctx}
        readOnly={readOnly || COMPUTED_TYPES.has(col.type)}
        compact
        onSave={(v) => onSave({ ...(row.properties || {}), [col.name]: v })}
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
        onChange={(e) => onSave({ ...(row.properties || {}), [col.name]: e.target.checked })}
      />
    );
  }

  if (col.type === "url") {
    const textVal = value === null || value === undefined ? "" : String(value);
    return (
      <input
        type="url"
        defaultValue={textVal}
        disabled={readOnly}
        placeholder="https://"
        aria-label={col.name}
        onBlur={(e) => {
          if (e.target.value !== textVal) onSave({ ...(row.properties || {}), [col.name]: e.target.value || null });
        }}
        className="neu-bare w-full rounded px-1.5 py-1 text-xs outline-none"
      />
    );
  }

  if (col.type === "status" || col.type === "select") {
    const opt = col.options?.find((o) => o.label === value);
    return (
      <select
        value={(value as string) || ""}
        disabled={readOnly}
        onChange={(e) => onSave({ ...(row.properties || {}), [col.name]: e.target.value || null })}
        className="neu-bare max-w-full cursor-pointer rounded px-1.5 py-1 text-xs outline-none"
        style={opt ? { color: opt.color, fontWeight: 600 } : { color: "var(--app-text3)" }}
      >
        <option value="">—</option>
        {col.options?.map((o) => (
          <option key={o.label} value={o.label}>{o.label}</option>
        ))}
      </select>
    );
  }

  if (col.type === "multiselect") {
    const selected = Array.isArray(value) ? (value as string[]) : [];
    // Come Notion: la tabella mostra solo i tag assegnati; l'insieme completo si gestisce dalla scheda della riga
    const opt = (label: string) => col.options?.find((o) => o.label === label);
    return (
      <div className="flex flex-wrap gap-1">
        {selected.map((s) => {
          const o = opt(s);
          if (!o) return <span key={s} className="neu-badge">{s}</span>;
          return (
            <button
              key={s}
              disabled={readOnly}
              onClick={() => onSave({ ...(row.properties || {}), [col.name]: selected.filter((x) => x !== s) })}
              className="rounded-full px-2 py-0.5 text-[11px] font-semibold text-white"
              style={{ background: o.color }}
              title="Rimuovi il tag"
            >
              {o.label}
            </button>
          );
        })}
      </div>
    );
  }

  if (col.type === "user") {
    return (
      <select
        value={row.properties?.[col.name] === undefined ? "" : String(row.properties[col.name])}
        disabled={readOnly}
        onChange={(e) => {
          const name = e.target.value || null;
          const member = members.find((m) => m.name === name);
          // salva il nome nella proprietà e imposta l'assegnatario reale (per l'Hub)
          onSave({ ...(row.properties || {}), [col.name]: name }, { assigneeId: member?.id || null });
        }}
        className="neu-bare w-full cursor-pointer rounded px-1.5 py-1 text-xs outline-none"
      >
        <option value="">—</option>
        {members.map((m) => <option key={m.id} value={m.name}>{m.name}</option>)}
      </select>
    );
  }

  if (col.type === "date") {
    return (
      <input
        type="date"
        value={(value as string) || ""}
        disabled={readOnly}
        onChange={(e) => onSave({ ...(row.properties || {}), [col.name]: e.target.value || null })}
        className="neu-bare rounded px-1.5 py-1 text-xs outline-none"
      />
    );
  }

  const textVal = value === null || value === undefined ? "" : String(value);
  return (
    <input
      type={col.type === "number" ? "number" : "text"}
      defaultValue={textVal}
      disabled={readOnly}
      onBlur={(e) => {
        if (e.target.value !== textVal) {
          const v = col.type === "number" ? (e.target.value === "" ? null : Number(e.target.value)) : e.target.value || null;
          onSave({ ...(row.properties || {}), [col.name]: v });
        }
      }}
      className="neu-bare w-full rounded px-1.5 py-1 text-xs outline-none jv-num"
    />
  );
}

