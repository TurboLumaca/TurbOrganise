/**
 * Valori delle proprietà di database (tipi, formule, testo leggibile): funzioni pure,
 * usate dall'interfaccia e dal server (MCP, Home). Niente React qui.
 */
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


/** Tavolozza delle opzioni di select/stato: le nuove prendono il colore successivo. */
export const OPTION_COLORS = ["#7a0f1a", "#a4525a", "#b4561d", "#62646c", "#b4b8c6", "#8a4a52", "#9a6a30", "#55575e"];
