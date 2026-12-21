/**
 * Database: i valori delle righe sono salvati per ID di colonna (non per nome).
 * Funzioni pure, usate da server (endpoint schema, MCP, hub) e client (traduzione id ↔ nome).
 */

/** Gruppi delle opzioni di Stato, come in Notion: da fare, in corso, completato. */
export type StatusGroup = "todo" | "in_progress" | "done";

export type Col = {
  id: string;
  name: string;
  type: string;
  options?: { label: string; color: string; group?: StatusGroup }[];
  relationDbId?: string;
  /** Relazione bidirezionale: id della colonna gemella nel database collegato */
  pairColId?: string;
  formula?: string;
  prefix?: string;
};

const COLORS = ["#7a0f1a", "#a4525a", "#b4561d", "#62646c", "#b4b8c6", "#8a4a52", "#9a6a30", "#55575e"];

type Props = Record<string, unknown>;

/** Valori salvati (per id) → valori per nome di colonna (la forma che usa l'interfaccia). */
export function toNamed(props: Props | null | undefined, cols: Col[]): Props {
  const out: Props = {};
  if (!props) return out;
  const byId = new Map(cols.map((c) => [c.id, c.name]));
  for (const [k, v] of Object.entries(props)) out[byId.get(k) ?? k] = v;
  return out;
}

/** Valori per nome → per id (chiavi sconosciute invariate; i valori null restano per poter cancellare). */
export function toIds(props: Props | null | undefined, cols: Col[]): Props {
  const out: Props = {};
  if (!props) return out;
  const byName = new Map(cols.map((c) => [c.name, c.id]));
  for (const [k, v] of Object.entries(props)) out[byName.get(k) ?? k] = v;
  return out;
}

export const norm = (s: string) => s.trim().toLowerCase();

/** Primo nome duplicato (senza distinguere maiuscole), se c'è. */
export function duplicateName(cols: { name: string }[]): string | null {
  const seen = new Set<string>();
  for (const c of cols) {
    const n = norm(c.name);
    if (seen.has(n)) return c.name;
    seen.add(n);
  }
  return null;
}

/** Sostituisce prop("vecchio") con prop("nuovo") in una formula. */
export function renameInFormula(formula: string, oldName: string, newName: string): string {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const q = newName.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return formula.replace(new RegExp(`prop\\(\\s*(["'])${esc(oldName)}\\1\\s*\\)`, "g"), () => `prop("${q}")`);
}

type View = {
  filterCol?: string;
  sort?: { name: string; dir: string } | null;
  groupBy?: string;
  dateBy?: string;
  filters?: { col: string; [k: string]: unknown }[];
  sorts?: { name: string; dir: string }[];
  [k: string]: unknown;
};

/** Aggiorna i riferimenti per nome nelle viste (filtri, ordinamenti, raggruppamento, data del calendario) dopo una rinomina. */
export function renameInViews<T extends View>(views: T[], oldName: string, newName: string): T[] {
  return views.map((v) => ({
    ...v,
    ...(v.filterCol === oldName ? { filterCol: newName } : {}),
    ...(v.sort && v.sort.name === oldName ? { sort: { ...v.sort, name: newName } } : {}),
    ...(v.groupBy === oldName ? { groupBy: newName } : {}),
    ...(v.dateBy === oldName ? { dateBy: newName } : {}),
    ...(Array.isArray(v.filters) ? { filters: v.filters.map((f) => (f.col === oldName ? { ...f, col: newName } : f)) } : {}),
    ...(Array.isArray(v.sorts) ? { sorts: v.sorts.map((s) => (s.name === oldName ? { ...s, name: newName } : s)) } : {}),
  }));
}

/** Filtri «per valore» su una colonna: seguono le opzioni rinominate. */
export function renameOptionInViews<T extends View>(views: T[], colName: string, renames: Record<string, string>): T[] {
  return views.map((v) => ({
    ...v,
    ...(v.filterCol === colName && typeof v.filterValue === "string" && v.filterValue in renames ? { filterValue: renames[v.filterValue] } : {}),
    ...(Array.isArray(v.filters)
      ? { filters: v.filters.map((f) => (f.col === colName && typeof f.value === "string" && f.value in renames ? { ...f, value: renames[f.value] } : f)) }
      : {}),
  }));
}

const TEXTLIKE = new Set(["text", "url", "email", "phone"]);
const OPTION = new Set(["select", "status"]);
const COMPUTED = new Set(["formula", "created_time", "created_by", "last_edited", "id"]);

const asText = (v: unknown): string | null => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "boolean") return v ? "Sì" : null;
  if (Array.isArray(v)) return v.map((x) => (typeof x === "string" ? x : (x as { name?: string })?.name ?? "")).filter(Boolean).join(", ") || null;
  if (typeof v === "object") return null;
  return String(v);
};

/**
 * Converte il valore di una cella da un tipo di colonna a un altro.
 * Restituisce il nuovo valore (null = vuoto) e, per i select, le etichette da aggiungere alle opzioni.
 */
export function convertValue(from: string, to: string, value: unknown): { value: unknown; newLabels: string[] } {
  const keep = (v: unknown) => ({ value: v, newLabels: [] as string[] });
  if (value === null || value === undefined || value === "") return keep(null);
  if (from === to) return keep(value);
  if (COMPUTED.has(to) || COMPUTED.has(from)) return keep(null); // i tipi calcolati non hanno valori propri
  return toSimpleResult(from, to, value);
}

function toSimpleResult(from: string, to: string, value: unknown): { value: unknown; newLabels: string[] } {
  const res = (v: unknown, labels: string[] = []) => ({ value: v, newLabels: labels });
  const text = asText(value);
  if (to === "text" || to === "url" || to === "email" || to === "phone") return res(text);
  if (to === "number") {
    if (typeof value === "number") return res(value);
    const n = Number(String(text ?? "").replace(",", ".").trim());
    return res(text === null || !Number.isFinite(n) ? null : n);
  }
  if (to === "checkbox") {
    if (typeof value === "boolean") return res(value);
    return res(/^(s[iì]|true|1|x|yes|y)$/i.test(String(text ?? "").trim()));
  }
  if (to === "date") {
    const s = String(text ?? "").trim();
    return res(/^\d{4}-\d{2}-\d{2}/.test(s) && !Number.isNaN(Date.parse(s)) ? s : null);
  }
  if (OPTION.has(to)) {
    if (OPTION.has(from) || TEXTLIKE.has(from) || from === "user") return res(text, text ? [text] : []);
    if (from === "multiselect" && Array.isArray(value)) {
      const first = (value as unknown[]).find((x) => typeof x === "string") as string | undefined;
      return res(first ?? null, first ? [first] : []);
    }
    return res(text, text ? [text] : []);
  }
  if (to === "multiselect") {
    if (Array.isArray(value) && from === "multiselect") return res(value, value as string[]);
    if (OPTION.has(from) || TEXTLIKE.has(from)) {
      const labels = String(text ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      return res(labels.length ? labels : null, labels);
    }
    return res(text ? [text] : null, text ? [text] : []);
  }
  if (to === "user") return res(TEXTLIKE.has(from) || OPTION.has(from) ? text : null);
  // relazione, file e altri: i valori di un altro tipo non hanno senso
  return res(null);
}

/** Aggiunge alle opzioni le etichette mancanti (colori a rotazione). */
export function withLabels(options: Col["options"], labels: string[]): NonNullable<Col["options"]> {
  const out = [...(options ?? [])];
  for (const l of labels) if (l && !out.some((o) => o.label === l)) out.push({ label: l, color: COLORS[out.length % COLORS.length] });
  return out;
}

/** Rinomina di opzioni: applica la mappa vecchio→nuovo ai valori select/multiselect/status. */
export function renameOptionValue(type: string, value: unknown, renames: Record<string, string>): unknown {
  if (value === null || value === undefined) return value;
  if (type === "multiselect" && Array.isArray(value)) return value.map((x) => (typeof x === "string" && x in renames ? renames[x] : x));
  if ((type === "select" || type === "status") && typeof value === "string" && value in renames) return renames[value];
  return value;
}
