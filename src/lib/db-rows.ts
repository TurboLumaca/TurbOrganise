import { prisma } from "./db";
import { visibleTo } from "./pages";
import { toNamed, type Col, type StatusGroup } from "./db-schema";
import type { DbColumn } from "@/components/types";
import type { RowT } from "@/components/db/rowTypes";
import { rawValue, displayValue, type PropContext } from "@/components/db/values";
import { applyView, opsFor, TITLE, viewFilters, viewSorts, type DbFilter, type DbSort, type DbViewDef } from "@/components/db/viewModel";

/**
 * Righe di database lato server (MCP e Home): lettura con valori calcolati, interrogazione
 * con filtri/ordinamenti delle viste, normalizzazione dei valori in scrittura (opzioni, utenti, relazioni).
 */

// ---------------------------------------------------------------- colori e opzioni

/** Colori di Notion → esadecimali (le etichette dell'app vogliono #rrggbb). */
export const NAMED_COLORS: Record<string, string> = {
  default: "#9b9a97", gray: "#787774", grey: "#787774", brown: "#9f6b53", orange: "#d9730d", yellow: "#cb912f",
  green: "#448361", blue: "#337ea9", purple: "#9065b0", pink: "#c14c8a", red: "#d44c47",
};
const PALETTE = ["#7a0f1a", "#a4525a", "#b4561d", "#62646c", "#b4b8c6", "#8a4a52", "#9a6a30", "#55575e"];
const GROUPS: StatusGroup[] = ["todo", "in_progress", "done"];
const GROUP_ALIASES: Record<string, StatusGroup> = {
  todo: "todo", to_do: "todo", "da fare": "todo", in_progress: "in_progress", "in corso": "in_progress", done: "done", complete: "done", completato: "done",
};

export type OptionInput = string | { label?: unknown; name?: unknown; color?: unknown; group?: unknown };
export type Option = { label: string; color: string; group?: StatusGroup };

export function colorOf(c: unknown): string | undefined {
  if (typeof c !== "string" || !c.trim()) return undefined;
  const v = c.trim().toLowerCase().replace(/_background$|_bg$/, "");
  if (/^#[0-9a-f]{6}$/.test(v)) return v;
  if (/^#[0-9a-f]{3}$/.test(v)) return "#" + v.slice(1).split("").map((x) => x + x).join("");
  if (NAMED_COLORS[v]) return NAMED_COLORS[v];
  throw new Error(`Colore «${c}» non valido: usa #rrggbb o ${Object.keys(NAMED_COLORS).join(", ")}`);
}

/**
 * Opzioni di select/multiselect/stato: stringhe oppure {label, color, group}.
 * Le opzioni già esistenti con la stessa etichetta conservano colore e gruppo, se non indicati.
 */
export function normalizeOptions(input: unknown, type: string, existing: Option[] = []): Option[] {
  if (!Array.isArray(input)) return existing;
  const seen = new Set<string>();
  return (input as OptionInput[]).map((o, i) => {
    const raw = typeof o === "string" ? { label: o } : o && typeof o === "object" ? o : { label: String(o) };
    const label = String(raw.label ?? raw.name ?? "").trim();
    if (!label) throw new Error("Ogni opzione deve avere un'etichetta");
    if (seen.has(label.toLowerCase())) throw new Error(`Opzione «${label}» ripetuta`);
    seen.add(label.toLowerCase());
    const prev = existing.find((e) => e.label === label);
    const out: Option = { label, color: colorOf(raw.color) || prev?.color || PALETTE[i % PALETTE.length] };
    if (type === "status") {
      const g = typeof raw.group === "string" ? GROUP_ALIASES[raw.group.trim().toLowerCase()] : undefined;
      if (raw.group !== undefined && raw.group !== null && !g) throw new Error(`Gruppo «${String(raw.group)}» non valido: usa ${GROUPS.join(", ")}`);
      const grp = g || prev?.group;
      if (grp) out.group = grp;
    }
    return out;
  });
}

/** Colonna come la vede l'MCP. */
export function columnInfo(c: Col) {
  return {
    name: c.name,
    type: c.type,
    ...(c.options ? { options: c.options.map((o) => ({ label: o.label, color: o.color, ...(o.group ? { group: o.group } : {}) })) } : {}),
    ...(c.formula !== undefined ? { formula: c.formula } : {}),
    ...(c.relationDbId ? { relation_database_id: c.relationDbId } : {}),
    ...(c.pairColId ? { two_way: true } : {}),
    ...(c.prefix ? { prefix: c.prefix } : {}),
  };
}

// ---------------------------------------------------------------- lettura

type RawRow = {
  id: string; parentId: string | null; title: string; icon: string | null; properties: string | null;
  createdAt: Date; updatedAt: Date; createdBy: string; visibility: string; creator: { name: string } | null;
};

/** Righe visibili di un database, nell'ordine dell'interfaccia. */
export async function loadRows(dbId: string, userId: string): Promise<RawRow[]> {
  const rows = await prisma.page.findMany({
    where: { parentId: dbId, isArchived: false },
    select: { id: true, parentId: true, title: true, icon: true, properties: true, createdAt: true, updatedAt: true, createdBy: true, visibility: true, creator: { select: { name: true } } },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  return visibleTo(rows, userId);
}

/** Titoli delle pagine citate nelle relazioni (solo quelle che l'utente può vedere). */
async function relationPages(rows: { properties: Record<string, unknown> | null }[], cols: Col[], userId: string) {
  const ids = new Set<string>();
  for (const c of cols) {
    if (c.type !== "relation") continue;
    for (const r of rows) {
      const v = r.properties?.[c.name];
      if (Array.isArray(v)) for (const id of v) if (typeof id === "string") ids.add(id);
    }
  }
  if (!ids.size) return [];
  const pages = await prisma.page.findMany({
    where: { id: { in: [...ids] }, isArchived: false },
    select: { id: true, title: true, icon: true, parentId: true, isDatabase: true, visibility: true, createdBy: true },
  });
  return visibleTo(pages, userId);
}

export type RowOut = { id: string; title: string; icon: string | null; properties: Record<string, unknown> };

/** Righe pronte per l'interfaccia di calcolo (proprietà per nome) + contesto per formule e relazioni. */
export async function prepareRows(raw: RawRow[], cols: Col[], userId: string) {
  const rows: RowT[] = raw.map((r) => ({
    id: r.id,
    parentId: r.parentId || "",
    title: r.title,
    icon: r.icon,
    properties: toNamed(r.properties ? JSON.parse(r.properties) : null, cols),
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    creator: r.creator,
  }));
  const pages = await relationPages(rows, cols, userId);
  const byCreation = [...rows].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const index = new Map(byCreation.map((r, i) => [r.id, i]));
  const base: PropContext = { columns: cols as DbColumn[], pages };
  const ctxFor = (r: RowT): PropContext => ({ ...base, rowIndex: index.get(r.id) });
  return { rows, ctxFor, pages };
}

/** Valori di una riga per l'MCP: per nome, relazioni con titolo, colonne calcolate già calcolate. */
export function rowValues(r: RowT, cols: Col[], ctx: PropContext, pages: { id: string; title: string }[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const c of cols) {
    const v = r.properties?.[c.name];
    if (c.type === "relation") {
      if (Array.isArray(v) && v.length) {
        out[c.name] = (v as string[]).map((id) => {
          const p = pages.find((x) => x.id === id);
          return p ? { id, title: p.title } : { id };
        });
      }
      continue;
    }
    if (c.type === "formula" || c.type === "id" || c.type === "created_by") {
      const x = rawValue(c as DbColumn, r, ctx);
      if (x !== null && x !== "") out[c.name] = x instanceof Date ? x.toISOString() : x;
      continue;
    }
    if (c.type === "created_time") { out[c.name] = r.createdAt; continue; }
    if (c.type === "last_edited") { out[c.name] = r.updatedAt; continue; }
    if (v !== undefined && v !== null && v !== "") out[c.name] = v;
  }
  return out;
}

/** Tutte le righe di un database con i valori calcolati (get_page). */
export async function databaseRows(dbId: string, cols: Col[], userId: string): Promise<RowOut[]> {
  const raw = await loadRows(dbId, userId);
  const { rows, ctxFor, pages } = await prepareRows(raw, cols, userId);
  return rows.map((r) => ({ id: r.id, title: r.title, icon: r.icon, properties: rowValues(r, cols, ctxFor(r), pages) }));
}

// ---------------------------------------------------------------- interrogazione

const ALL_OPS = new Set(["contains", "not_contains", "is", "is_not", "empty", "not_empty", "gt", "lt", "gte", "lte", "before", "after", "checked", "unchecked"]);

/** Filtri in ingresso dall'MCP: {column|col, op, value} → filtri della vista, controllati per tipo. */
export function parseFilters(input: unknown, cols: Col[]): DbFilter[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new Error("filters deve essere un elenco");
  return input.map((f, i) => {
    const o = (f || {}) as Record<string, unknown>;
    const name = String(o.column ?? o.col ?? o.property ?? "");
    const isTitle = [TITLE, "title", "Title", "Nome", "Name"].includes(name) && !cols.some((c) => c.name === name);
    const col = cols.find((c) => c.name === name);
    if (!col && !isTitle) throw new Error(`Filtro: colonna «${name}» sconosciuta. Colonne: ${[TITLE, ...cols.map((c) => c.name)].join(", ")}`);
    const op = String(o.op ?? o.operator ?? "is");
    if (!ALL_OPS.has(op)) throw new Error(`Filtro: operatore «${op}» non valido`);
    const allowed = opsFor(col ? (col.type as DbColumn["type"]) : "title");
    if (!allowed.includes(op as never) && !(col?.type === "checkbox" && (op === "checked" || op === "unchecked"))) {
      throw new Error(`Filtro su «${name}»: operatore «${op}» non valido per il tipo ${col ? col.type : "titolo"}. Ammessi: ${allowed.join(", ")}`);
    }
    return { id: `f${i}`, col: col ? col.name : TITLE, op: op as DbFilter["op"], value: o.value === undefined || o.value === null ? "" : String(o.value) };
  });
}

export function parseSorts(input: unknown, cols: Col[]): DbSort[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new Error("sorts deve essere un elenco");
  return input.map((s) => {
    const o = (s || {}) as Record<string, unknown>;
    const name = String(o.column ?? o.name ?? o.property ?? "");
    const isTitle = [TITLE, "title", "Title"].includes(name) && !cols.some((c) => c.name === name);
    if (!isTitle && !cols.some((c) => c.name === name)) throw new Error(`Ordinamento: colonna «${name}» sconosciuta`);
    const dir = String(o.dir ?? o.direction ?? "asc").toLowerCase().startsWith("desc") ? "desc" : "asc";
    return { name: isTitle ? TITLE : name, dir };
  });
}

const VIEW_TYPES = ["table", "board", "list", "gallery", "calendar", "timeline", "chart"];

/** Viste in ingresso dall'MCP: controllate (tipo, colonne di filtri, ordinamenti e gruppi) e riportate alla forma dell'interfaccia. */
export function normalizeViews(input: unknown, cols: Col[]): DbViewDef[] {
  if (!Array.isArray(input)) throw new Error("views deve essere un elenco di viste");
  if (input.length === 0 || input.length > 30) throw new Error("Servono da 1 a 30 viste");
  const ids = new Set<string>();
  return input.map((raw, i) => {
    if (!raw || typeof raw !== "object") throw new Error(`Vista ${i + 1} non valida`);
    const v = { ...(raw as Record<string, unknown>) } as Record<string, unknown> & { id: string; name: string };
    if (typeof v.id !== "string" || !v.id) throw new Error(`Vista ${i + 1}: serve un id (stringa)`);
    if (ids.has(v.id)) throw new Error(`Vista ${i + 1}: id duplicato «${v.id}»`);
    ids.add(v.id);
    if (typeof v.name !== "string") throw new Error(`Vista ${i + 1}: serve name`);
    if (!VIEW_TYPES.includes(v.type as string)) throw new Error(`Vista ${i + 1}: type deve essere uno tra ${VIEW_TYPES.join(", ")}`);
    try {
      parseFilters(v.filters, cols);
      parseSorts(v.sorts, cols);
    } catch (e) {
      throw new Error(`Vista «${v.name}»: ${(e as Error).message}`);
    }
    for (const key of ["groupBy", "dateBy"] as const) {
      if (v[key] && !cols.some((c) => c.name === v[key])) throw new Error(`Vista «${v.name}»: ${key} «${String(v[key])}» non è una colonna`);
    }
    if (Array.isArray(v.filters)) v.filters = v.filters.map((f: Record<string, unknown>, j: number) => ({ id: String(f.id || `f${j}`), col: f.col ?? f.column, op: f.op, value: f.value === undefined || f.value === null ? "" : String(f.value) }));
    if (Array.isArray(v.sorts)) v.sorts = v.sorts.map((x: Record<string, unknown>) => ({ name: x.name ?? x.column, dir: String(x.dir ?? "asc").startsWith("desc") ? "desc" : "asc" }));
    return v as unknown as DbViewDef;
  });
}

export async function queryDatabase(
  db: { id: string; databaseSchema: string | null; databaseViews: string | null },
  userId: string,
  opts: { viewId?: string; filters?: unknown; sorts?: unknown; query?: string; limit?: number; offset?: number },
) {
  const cols: Col[] = db.databaseSchema ? JSON.parse(db.databaseSchema) : [];
  let filters = parseFilters(opts.filters, cols);
  let sorts = parseSorts(opts.sorts, cols);
  if (opts.viewId) {
    const views: DbViewDef[] = db.databaseViews ? JSON.parse(db.databaseViews) : [];
    const v = views.find((x) => x.id === opts.viewId || x.name === opts.viewId);
    if (!v) throw new Error(`Vista «${opts.viewId}» non trovata. Viste: ${views.map((x) => x.name).join(", ") || "(nessuna)"}`);
    filters = [...viewFilters(v), ...filters];
    if (!sorts.length) sorts = viewSorts(v);
  }
  const raw = await loadRows(db.id, userId);
  const { rows, ctxFor, pages } = await prepareRows(raw, cols, userId);
  const shown = applyView(rows, cols as DbColumn[], { query: opts.query, filters, sorts, ctxFor });
  const limit = Math.min(Math.max(Number(opts.limit) || 100, 1), 500);
  const offset = Math.max(Number(opts.offset) || 0, 0);
  const page = shown.slice(offset, offset + limit);
  return {
    total: shown.length,
    offset,
    has_more: offset + page.length < shown.length,
    rows: page.map((r) => ({ id: r.id, title: r.title, icon: r.icon, properties: rowValues(r, cols, ctxFor(r), pages) })),
  };
}

/** Testo leggibile di un valore (per messaggi e ricerca). */
export const textOfValue = (c: Col, r: RowT, ctx: PropContext) => displayValue(c as DbColumn, r, ctx);

// ---------------------------------------------------------------- scrittura

const COMPUTED = new Set(["formula", "created_time", "created_by", "last_edited", "id"]);

/**
 * Valori in ingresso (per nome di colonna) → valori salvati (per id), controllati per tipo.
 * Utenti: id, email, nome o "me" → nome del membro (come li salva l'interfaccia) + assigneeId.
 * Relazioni: id o titoli delle righe del database collegato (o {id}).
 */
export async function normalizeRowInput(
  cols: Col[],
  input: Record<string, unknown>,
  ctx: { workspaceId: string; userId: string },
): Promise<{ props: Record<string, unknown>; assigneeId?: string | null }> {
  const out: Record<string, unknown> = {};
  let assigneeId: string | null | undefined;
  let members: { id: string; name: string; email: string }[] | null = null;
  const getMembers = async () => {
    members ??= (await prisma.workspaceMember.findMany({ where: { workspaceId: ctx.workspaceId }, select: { user: { select: { id: true, name: true, email: true } } } })).map((m) => m.user);
    return members;
  };
  for (const [k, v] of Object.entries(input)) {
    const col = cols.find((c) => c.name === k);
    if (!col) throw new Error(`Colonna sconosciuta «${k}». Colonne: ${cols.map((c) => c.name).join(", ") || "(nessuna)"}`);
    if (COMPUTED.has(col.type)) throw new Error(`La colonna «${k}» è calcolata e non si può impostare`);
    if (v === null) {
      out[col.id] = null;
      if (col.type === "user") assigneeId = null;
      continue;
    }
    switch (col.type) {
      case "select":
      case "status": {
        if (typeof v !== "string") throw new Error(`«${k}» richiede un'etichetta`);
        if (col.options && !col.options.some((o) => o.label === v)) throw new Error(`Valore «${v}» non valido per «${k}». Opzioni: ${col.options.map((o) => o.label).join(", ")}`);
        out[col.id] = v;
        break;
      }
      case "multiselect": {
        if (!Array.isArray(v)) throw new Error(`«${k}» richiede un elenco di valori`);
        const bad = v.find((x) => typeof x !== "string" || (col.options && !col.options.some((o) => o.label === x)));
        if (bad !== undefined) throw new Error(`Valore «${String(bad)}» non valido per «${k}». Opzioni: ${(col.options || []).map((o) => o.label).join(", ")}`);
        out[col.id] = v;
        break;
      }
      case "number":
        if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`«${k}» richiede un numero`);
        out[col.id] = v;
        break;
      case "checkbox":
        if (typeof v !== "boolean") throw new Error(`«${k}» richiede true/false`);
        out[col.id] = v;
        break;
      case "date": {
        const s = String(v);
        if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/.test(s)) throw new Error(`«${k}» richiede una data ISO (AAAA-MM-GG o AAAA-MM-GGTHH:MM)`);
        out[col.id] = s;
        break;
      }
      case "user": {
        const want = String(v).trim();
        const list = await getMembers();
        const m = want.toLowerCase() === "me"
          ? list.find((x) => x.id === ctx.userId)
          : list.find((x) => x.id === want) || list.find((x) => x.email.toLowerCase() === want.toLowerCase()) || list.find((x) => x.name.toLowerCase() === want.toLowerCase());
        if (!m) throw new Error(`«${k}»: «${want}» non è un membro del workspace. Membri: ${list.map((x) => x.name).join(", ")}`);
        out[col.id] = m.name;
        assigneeId = m.id;
        break;
      }
      case "relation": {
        const list = Array.isArray(v) ? v : [v];
        const ids: string[] = [];
        const titles: string[] = [];
        for (const x of list) {
          const s = typeof x === "object" && x ? String((x as { id?: unknown }).id ?? (x as { title?: unknown }).title ?? "") : String(x);
          if (s) (typeof x === "object" && x && (x as { id?: unknown }).id ? ids : titles).push(s);
        }
        const targets = col.relationDbId
          ? await prisma.page.findMany({ where: { parentId: col.relationDbId, isArchived: false }, select: { id: true, title: true } })
          : null;
        const resolved: string[] = [];
        for (const id of ids) {
          if (targets && !targets.some((t) => t.id === id)) throw new Error(`«${k}»: la riga ${id} non è nel database collegato`);
          resolved.push(id);
        }
        for (const t of titles) {
          const byId = targets ? targets.find((x) => x.id === t) : null;
          if (byId || !targets) { resolved.push(t); continue; }
          const hits = targets.filter((x) => x.title.trim().toLowerCase() === t.trim().toLowerCase());
          if (!hits.length) throw new Error(`«${k}»: nessuna riga «${t}» nel database collegato`);
          if (hits.length > 1) throw new Error(`«${k}»: ${hits.length} righe si chiamano «${t}», usa l'id`);
          resolved.push(hits[0].id);
        }
        out[col.id] = [...new Set(resolved)];
        break;
      }
      default:
        out[col.id] = v;
    }
  }
  return { props: out, ...(assigneeId !== undefined ? { assigneeId } : {}) };
}
