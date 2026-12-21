/**
 * Modello delle viste di un database, sul modello di Notion/AFFiNE:
 * più filtri (in AND) con operatori per tipo, più ordinamenti, raggruppamento,
 * calcoli a piè di tabella e modo di apertura delle righe.
 * Le viste salvate prima (un filtro «contiene» e un ordinamento) si leggono ancora.
 */
import type { DbColumn, DbColumnType } from "../types";
import { displayValue, rawValue, type PropContext } from "./values";
import type { RowT } from "./rowTypes";

export type ViewType = "table" | "board" | "list" | "gallery" | "calendar" | "timeline" | "chart";

export type FilterOp =
  | "contains" | "not_contains" | "is" | "is_not" | "empty" | "not_empty"
  | "gt" | "lt" | "gte" | "lte" | "before" | "after" | "checked" | "unchecked";

/** Filtro: `col` è il nome della colonna (o «Titolo»); segue le rinomine lato server. */
export interface DbFilter { id: string; col: string; op: FilterOp; value: string }
export interface DbSort { name: string; dir: "asc" | "desc" }
export type OpenMode = "side" | "center" | "page";
export type CalcOp =
  | "count" | "count_values" | "count_empty" | "percent_empty" | "percent_not_empty"
  | "sum" | "avg" | "min" | "max" | "checked" | "unchecked";

export interface DbViewDef {
  id: string;
  name: string;
  type: ViewType;
  /** Vecchio formato (un solo filtro «contiene»): letto se `filters` manca. */
  filterCol?: string;
  filterValue?: string;
  filters?: DbFilter[];
  /** Primo ordinamento, tenuto per compatibilità; `sorts` è l'elenco completo. */
  sort?: DbSort | null;
  sorts?: DbSort[];
  /** Id delle proprietà nascoste in questa vista. */
  hidden?: string[];
  /** Nome della proprietà per il raggruppamento (colonne della Board, gruppi di Tabella e Lista). */
  groupBy?: string;
  /** Gruppi chiusi (chiave del gruppo). */
  collapsed?: string[];
  /** Calendario: nome della proprietà data da usare. */
  dateBy?: string;
  /** Calcoli a piè di tabella, per id di colonna («__title» per il titolo). */
  calcs?: Record<string, CalcOp>;
  /** Come si aprono le righe: anteprima laterale (predefinita), centrata o pagina intera. */
  openIn?: OpenMode;
  /** Testo delle celle a capo invece che troncato. */
  wrap?: boolean;
}

export const TITLE = "Titolo";

export function newId(prefix: string) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

export function viewFilters(v: DbViewDef): DbFilter[] {
  if (Array.isArray(v.filters)) return v.filters;
  return v.filterCol ? [{ id: "f_legacy", col: v.filterCol, op: "contains", value: v.filterValue || "" }] : [];
}

export function viewSorts(v: DbViewDef): DbSort[] {
  if (Array.isArray(v.sorts)) return v.sorts;
  return v.sort ? [v.sort] : [];
}

/** Patch che salva i filtri nel nuovo formato (e toglie il vecchio). */
export const filtersPatch = (filters: DbFilter[]): Partial<DbViewDef> => ({ filters, filterCol: undefined, filterValue: undefined });
/** Patch che salva gli ordinamenti (il primo resta anche in `sort`). */
export const sortsPatch = (sorts: DbSort[]): Partial<DbViewDef> => ({ sorts, sort: sorts[0] ?? null });

/** Tipi su cui si può raggruppare (e quindi fare una Board). */
export const GROUPABLE = new Set<DbColumnType>(["select", "status", "user", "checkbox"]);

export const OP_LABEL: Record<FilterOp, string> = {
  contains: "contiene",
  not_contains: "non contiene",
  is: "è",
  is_not: "non è",
  empty: "è vuoto",
  not_empty: "non è vuoto",
  gt: ">",
  lt: "<",
  gte: "≥",
  lte: "≤",
  before: "prima del",
  after: "dopo il",
  checked: "è spuntato",
  unchecked: "non è spuntato",
};

/** Operatori disponibili per tipo di proprietà (il primo è quello predefinito). */
export function opsFor(type: DbColumnType | "title"): FilterOp[] {
  if (type === "checkbox") return ["checked", "unchecked"];
  if (type === "number") return ["is", "is_not", "gt", "lt", "gte", "lte", "empty", "not_empty"];
  if (type === "date" || type === "created_time" || type === "last_edited") return ["is", "before", "after", "empty", "not_empty"];
  if (type === "select" || type === "status" || type === "user") return ["is", "is_not", "empty", "not_empty"];
  if (type === "multiselect") return ["contains", "not_contains", "empty", "not_empty"];
  return ["contains", "not_contains", "is", "is_not", "empty", "not_empty"];
}

export const opNeedsValue = (op: FilterOp) => !["empty", "not_empty", "checked", "unchecked"].includes(op);

/** Testo leggibile di un filtro, per le etichette sotto la barra («Stato: Fatto»). */
export function filterLabel(f: DbFilter): string {
  if (!opNeedsValue(f.op)) return `${f.col}: ${OP_LABEL[f.op]}`;
  if (!f.value) return f.col;
  if (f.op === "is" || f.op === "contains") return `${f.col}: ${f.value}`;
  return `${f.col}: ${OP_LABEL[f.op]} ${f.value}`;
}

const dayOf = (v: unknown): string => {
  if (v instanceof Date) return isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  return String(v ?? "").slice(0, 10);
};

/** Una riga passa il filtro? Un filtro senza valore (ancora da compilare) non esclude nulla. */
export function matchFilter(f: DbFilter, col: DbColumn | undefined, row: RowT, ctx: PropContext): boolean {
  const type: DbColumnType | "title" = col ? col.type : "title";
  if (opNeedsValue(f.op) && !f.value.trim()) return true;
  if (type === "checkbox" && col) {
    const on = Boolean(row.properties?.[col.name]);
    return f.op === "checked" ? on : !on;
  }
  const raw = col ? rawValue(col, row, ctx) : row.title;
  const text = (col ? displayValue(col, row, ctx) : row.title).toLowerCase();
  const isEmpty = raw === null || raw === undefined || raw === "" || (Array.isArray(raw) && raw.length === 0);
  if (f.op === "empty") return isEmpty;
  if (f.op === "not_empty") return !isEmpty;
  const val = f.value.trim().toLowerCase();

  if (type === "number") {
    const n = typeof raw === "number" ? raw : Number(raw);
    const x = Number(f.value);
    if (isEmpty || isNaN(n) || isNaN(x)) return f.op === "is_not";
    switch (f.op) {
      case "is": return n === x;
      case "is_not": return n !== x;
      case "gt": return n > x;
      case "lt": return n < x;
      case "gte": return n >= x;
      case "lte": return n <= x;
      default: return true;
    }
  }
  if (type === "date" || type === "created_time" || type === "last_edited") {
    const d = dayOf(raw);
    if (!d) return false;
    if (f.op === "is") return d === f.value;
    if (f.op === "before") return d < f.value;
    if (f.op === "after") return d > f.value;
    return true;
  }
  if (type === "multiselect") {
    const list = Array.isArray(raw) ? (raw as string[]).map((s) => String(s).toLowerCase()) : [];
    const has = list.includes(val);
    return f.op === "not_contains" ? !has : has;
  }
  if (type === "select" || type === "status" || type === "user") {
    const same = text === val;
    return f.op === "is_not" ? !same : same;
  }
  switch (f.op) {
    case "contains": return text.includes(val);
    case "not_contains": return !text.includes(val);
    case "is": return text === val;
    case "is_not": return text !== val;
    default: return true;
  }
}

/**
 * Valori che una nuova riga creata dalla vista eredita dai suoi filtri, come in Notion.
 * Solo gli operatori che dicono un valore preciso: uguale/è, contiene per multi-select, spuntato/non spuntato.
 * Gli operatori negativi, di intervallo o di testo libero non si deducono. Il primo filtro per colonna vince.
 */
export function filterDefaults(filters: DbFilter[], columns: DbColumn[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of filters) {
    const col = columns.find((c) => c.name === f.col);
    if (!col || col.name === TITLE || col.name in out) continue;
    const v = f.value.trim();
    const t = col.type;
    if (t === "checkbox") {
      if (f.op === "checked") out[col.name] = true;
      else if (f.op === "unchecked") out[col.name] = false;
      continue;
    }
    if (f.op !== "is" && !(f.op === "contains" && t === "multiselect")) continue;
    if (!v) continue;
    if (t === "multiselect") out[col.name] = [v];
    else if (t === "number") {
      const n = Number(v);
      if (Number.isFinite(n)) out[col.name] = n;
    } else if (["select", "status", "user", "text", "url", "email", "phone", "date"].includes(t)) out[col.name] = v;
  }
  return out;
}

export const CALC_LABEL: Record<CalcOp, string> = {
  count: "Conta tutto",
  count_values: "Conta valori",
  count_empty: "Conta vuoti",
  percent_empty: "% vuoti",
  percent_not_empty: "% non vuoti",
  sum: "Somma",
  avg: "Media",
  min: "Minimo",
  max: "Massimo",
  checked: "Spuntati",
  unchecked: "Non spuntati",
};

export function calcsFor(type: DbColumnType | "title"): CalcOp[] {
  if (type === "title") return ["count", "count_values", "count_empty"];
  if (type === "checkbox") return ["count", "checked", "unchecked"];
  const base: CalcOp[] = ["count", "count_values", "count_empty", "percent_empty", "percent_not_empty"];
  if (type === "number" || type === "formula") return [...base, "sum", "avg", "min", "max"];
  return base;
}

const fmtNum = (n: number) => (Number.isInteger(n) ? String(n) : n.toLocaleString("it-IT", { maximumFractionDigits: 2 }));

/** Risultato di un calcolo a piè di colonna, già formattato. */
export function computeCalc(op: CalcOp, col: DbColumn | null, rows: RowT[], ctxFor: (r: RowT) => PropContext): string {
  if (op === "count") return String(rows.length);
  const vals = rows.map((r) => (col ? rawValue(col, r, ctxFor(r)) : r.title));
  const empty = (v: unknown) => v === null || v === undefined || v === "" || v === false || (Array.isArray(v) && v.length === 0);
  const filled = vals.filter((v) => !empty(v)).length;
  switch (op) {
    case "count_values": return String(filled);
    case "count_empty": return String(rows.length - filled);
    case "percent_empty": return rows.length ? `${Math.round(((rows.length - filled) / rows.length) * 100)}%` : "0%";
    case "percent_not_empty": return rows.length ? `${Math.round((filled / rows.length) * 100)}%` : "0%";
    case "checked": return String(vals.filter((v) => v === true).length);
    case "unchecked": return String(vals.filter((v) => v !== true).length);
  }
  const nums = vals.map((v) => (typeof v === "number" ? v : v === null || v === "" ? NaN : Number(v))).filter((n) => !isNaN(n));
  if (!nums.length) return "—";
  if (op === "sum") return fmtNum(nums.reduce((a, b) => a + b, 0));
  if (op === "avg") return fmtNum(nums.reduce((a, b) => a + b, 0) / nums.length);
  if (op === "min") return fmtNum(Math.min(...nums));
  if (op === "max") return fmtNum(Math.max(...nums));
  return "";
}

export interface RowGroup {
  /** Chiave stabile: etichetta dell'opzione, nome utente, «true»/«false», o «__none__». */
  key: string;
  label: string;
  color: string;
  /** Valore da scrivere nella riga quando la si sposta o crea in questo gruppo. */
  value: unknown;
  rows: RowT[];
}

/** Gruppi di righe per una proprietà Select/Stato/Utente/Checkbox. Il gruppo vuoto viene per primo, come in Notion. */
export function groupRows(col: DbColumn, rows: RowT[], members: { id: string; name: string }[]): RowGroup[] {
  const val = (r: RowT) => r.properties?.[col.name];
  if (col.type === "checkbox") {
    const on: RowT[] = [];
    const off: RowT[] = [];
    for (const r of rows) (val(r) ? on : off).push(r);
    return [
      { key: "true", label: "Spuntato", color: "#62646c", value: true, rows: on },
      { key: "false", label: "Non spuntato", color: "#b4b8c6", value: false, rows: off },
    ];
  }
  const options: { label: string; color: string }[] =
    col.type === "user" ? members.map((m) => ({ label: m.name, color: "#62646c" })) : col.options || [];
  // un solo passaggio sulle righe: O(righe + opzioni) invece di O(righe × opzioni)
  const buckets = new Map<string, RowT[]>(options.map((o) => [o.label, []]));
  const noneRows: RowT[] = [];
  for (const r of rows) {
    const v = val(r);
    const bucket = v ? buckets.get(String(v)) : undefined;
    if (bucket) {
      if (v === String(v)) bucket.push(r);
    } else noneRows.push(r);
  }
  const none: RowGroup = { key: "__none__", label: `Senza ${col.name}`, color: "#b4b8c6", value: null, rows: noneRows };
  return [none, ...options.map((o) => ({ key: o.label, label: o.label, color: o.color, value: o.label, rows: buckets.get(o.label) ?? [] }))];
}

/** Colore di sfondo tenue per un'etichetta (pill) a partire dal colore dell'opzione. */
export function tint(color: string | undefined, alpha = 0.18): string {
  const c = (color || "#b4b8c6").trim();
  const m = /^#([0-9a-f]{6})$/i.exec(c);
  if (!m) return "var(--app-hover)";
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/**
 * Righe mostrate da una vista: ricerca testuale, filtri (in AND) e ordinamenti multipli.
 * Unica implementazione per l'interfaccia (DatabaseView) e per il server (MCP, Home).
 */
export function applyView(
  rows: RowT[],
  columns: DbColumn[],
  opts: { query?: string; filters?: DbFilter[]; sorts?: DbSort[]; ctxFor: (r: RowT) => PropContext },
): RowT[] {
  const { ctxFor } = opts;
  const textOf = (c: DbColumn, r: RowT) => displayValue(c, r, ctxFor(r));
  const q = (opts.query || "").trim().toLowerCase();
  let list = rows.filter((row) => {
    if (!q) return true;
    if (row.title.toLowerCase().includes(q)) return true;
    return columns.some((col) => textOf(col, row).toLowerCase().includes(q));
  });
  for (const f of opts.filters || []) {
    const col = f.col === TITLE ? undefined : columns.find((c) => c.name === f.col);
    if (f.col !== TITLE && !col) continue;
    list = list.filter((r) => matchFilter(f, col, r, ctxFor(r)));
  }
  const keys = (opts.sorts || [])
    .map((s) => ({ s, col: columns.find((c) => c.name === s.name) }))
    .filter(({ s, col }) => s.name === TITLE || col);
  if (keys.length) {
    const keyOf = (r: RowT, col: DbColumn | undefined): string | number => {
      if (!col) return r.title;
      const v = rawValue(col, r, ctxFor(r));
      if (v instanceof Date) return v.getTime();
      if (typeof v === "number") return v;
      return textOf(col, r);
    };
    list = [...list].sort((a, b) => {
      for (const { s, col } of keys) {
        const av = keyOf(a, col);
        const bv = keyOf(b, col);
        // i valori vuoti vanno sempre in fondo, come in Notion
        if (av === "" && bv !== "") return 1;
        if (bv === "" && av !== "") return -1;
        const n = typeof av === "number" && typeof bv === "number" ? av - bv : String(av).localeCompare(String(bv), "it", { numeric: true });
        if (n !== 0) return s.dir === "asc" ? n : -n;
      }
      return 0;
    });
  }
  return list;
}
