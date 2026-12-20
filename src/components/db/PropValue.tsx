"use client";

import { Check } from "lucide-react";
import type { DbColumn } from "../types";
import { displayValue, type PropContext } from "./props";
import type { RowT } from "./rowTypes";
import { tint } from "./viewModel";

/** Etichetta colorata di un'opzione (Select, Multi-select, Stato), come in Notion. */
export function OptionPill({ label, color, dot }: { label: string; color?: string; dot?: boolean }) {
  return (
    <span className="db-pill" style={{ background: tint(color) }} title={label}>
      {dot && <i className="db-dot" style={{ background: color || "#b4b8c6" }} aria-hidden />}
      <span>{label}</span>
    </span>
  );
}

export function UserPill({ name }: { name: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-[13px]">
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-app-active text-[10px] font-semibold uppercase" aria-hidden>
        {name.slice(0, 1)}
      </span>
      <span className="truncate">{name}</span>
    </span>
  );
}

export const fmtDate = (iso: string) => {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString("it-IT", { day: "numeric", month: "long", year: "numeric" });
};

/** Valore di una proprietà in sola lettura (schede di Board e Galleria, Lista). Null se vuoto. */
export default function PropValue({ col, row, ctx }: { col: DbColumn; row: RowT; ctx: PropContext }) {
  const v = row.properties?.[col.name];
  if (col.type === "select" || col.type === "status") {
    if (!v) return null;
    const o = col.options?.find((x) => x.label === v);
    return <OptionPill label={String(v)} color={o?.color} dot={col.type === "status"} />;
  }
  if (col.type === "multiselect") {
    const list = Array.isArray(v) ? (v as string[]) : [];
    if (!list.length) return null;
    return (
      <span className="flex min-w-0 flex-wrap gap-1">
        {list.map((s) => <OptionPill key={s} label={s} color={col.options?.find((o) => o.label === s)?.color} />)}
      </span>
    );
  }
  if (col.type === "checkbox") {
    if (!v) return null;
    return (
      <span className="inline-flex items-center gap-1 text-[13px] text-app-text2">
        <Check className="size-3.5" aria-hidden />
        {col.name}
      </span>
    );
  }
  if (col.type === "user") return v ? <UserPill name={String(v)} /> : null;
  if (col.type === "date") return v ? <span className="text-[13px] text-app-text2">{fmtDate(String(v))}</span> : null;
  const text = displayValue(col, row, ctx);
  if (!text || !text.trim()) return null;
  return <span className="truncate text-[13px] text-app-text2">{text}</span>;
}
