import { prisma } from "./db";
import { canReadPage } from "./perm";
import type { Col } from "./db-schema";
import { loadRows, parseFilters, parseSorts, prepareRows, rowValues } from "./db-rows";
import type { DbColumn } from "@/components/types";
import type { RowT } from "@/components/db/rowTypes";
import type { PropContext } from "@/components/db/values";
import { applyView, viewFilters, viewSorts, type DbViewDef } from "@/components/db/viewModel";

/**
 * Home personale: una vista sui database di TUTTI i workspace di cui l'utente è membro
 * (di base quelli che si chiamano «Task»). I dati restano nei rispettivi database:
 * qui si uniscono solo per la lettura. Le colonne con lo stesso nome diventano una sola,
 * più la colonna «Workspace» calcolata. La configurazione (database scelti e viste) sta in users.homeConfig.
 */

export const HOME_WS_COL = "__ws";
export const HOME_WS_NAME = "Workspace";
export const DEFAULT_SOURCE_TITLE = "task";

export type HomeConfig = { sources?: string[] | null; views?: DbViewDef[] };

export const DEFAULT_HOME_VIEWS: DbViewDef[] = [
  { id: "v_home_ws", name: "Per workspace", type: "table", groupBy: HOME_WS_NAME },
  { id: "v_home_board", name: "Board", type: "board" },
];

export type HomeSource = {
  id: string;
  title: string;
  workspace: { id: string; name: string; slug: string };
  columns: Col[];
};

/** Colonna unita della Home (lato client: readOnly blocca la modifica dalla Home). */
export type HomeCol = Col & { readOnly?: boolean };

export function parseHomeConfig(raw: string | null | undefined): HomeConfig {
  try {
    const v = raw ? JSON.parse(raw) : {};
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

export async function readHomeConfig(userId: string): Promise<HomeConfig> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { homeConfig: true } });
  return parseHomeConfig(u?.homeConfig);
}

/** Database da aggregare: quelli scelti, oppure i database «Task» di ogni workspace (visibili all'utente). */
export async function homeSources(user: { id: string }, config?: HomeConfig): Promise<HomeSource[]> {
  const cfg = config ?? (await readHomeConfig(user.id));
  const memberships = await prisma.workspaceMember.findMany({
    where: { userId: user.id },
    select: { workspace: { select: { id: true, name: true, slug: true } } },
  });
  const wsById = new Map(memberships.map((m) => [m.workspace.id, m.workspace]));
  const chosen = Array.isArray(cfg.sources) ? cfg.sources.filter((x) => typeof x === "string") : null;
  const dbs = await prisma.page.findMany({
    where: {
      isDatabase: true,
      isArchived: false,
      workspaceId: { in: [...wsById.keys()] },
      ...(chosen ? { id: { in: chosen } } : { title: { equals: DEFAULT_SOURCE_TITLE, mode: "insensitive" } }),
    },
    select: { id: true, title: true, workspaceId: true, databaseSchema: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  const out: HomeSource[] = [];
  for (const db of dbs) {
    if (!(await canReadPage(db.id, user))) continue;
    out.push({
      id: db.id,
      title: db.title,
      workspace: wsById.get(db.workspaceId)!,
      columns: db.databaseSchema ? JSON.parse(db.databaseSchema) : [],
    });
  }
  // ordine: quello scelto, altrimenti per nome del workspace
  if (chosen) out.sort((a, b) => chosen.indexOf(a.id) - chosen.indexOf(b.id));
  else out.sort((a, b) => a.workspace.name.localeCompare(b.workspace.name, "it"));
  return out;
}

/** Tutti i database che si possono aggiungere alla Home (per la scelta delle sorgenti). */
export async function homeCandidates(user: { id: string }) {
  const memberships = await prisma.workspaceMember.findMany({
    where: { userId: user.id },
    select: { workspace: { select: { id: true, name: true, slug: true } } },
  });
  const wsById = new Map(memberships.map((m) => [m.workspace.id, m.workspace]));
  const dbs = await prisma.page.findMany({
    where: { isDatabase: true, isArchived: false, workspaceId: { in: [...wsById.keys()] } },
    select: { id: true, title: true, icon: true, workspaceId: true, visibility: true, createdBy: true },
    orderBy: [{ workspaceId: "asc" }, { title: "asc" }],
    take: 500,
  });
  const out = [];
  for (const d of dbs) {
    if (await canReadPage(d.id, user)) out.push({ id: d.id, title: d.title, icon: d.icon, workspace: wsById.get(d.workspaceId)! });
  }
  return out;
}

const keyOf = (name: string) => name.trim().toLowerCase();

/**
 * Colonne unite per nome. «Workspace» è sempre la prima. Le opzioni si uniscono per etichetta
 * (vince il colore della prima). Relazioni, ID e colonne calcolate restano in sola lettura:
 * puntano a database diversi in ogni workspace.
 */
export function mergeColumns(sources: HomeSource[]): HomeCol[] {
  const ws: HomeCol = {
    id: HOME_WS_COL,
    name: HOME_WS_NAME,
    type: "select",
    readOnly: true,
    options: sources
      .map((s) => s.workspace)
      .filter((w, i, a) => a.findIndex((x) => x.id === w.id) === i)
      .map((w, i) => ({ label: w.name, color: ["#7a0f1a", "#337ea9", "#448361", "#9065b0", "#d9730d", "#c14c8a", "#9f6b53", "#787774"][i % 8] })),
  };
  const cols: HomeCol[] = [ws];
  const byKey = new Map<string, HomeCol>([[keyOf(HOME_WS_NAME), ws]]);
  for (const s of sources) {
    for (const c of s.columns) {
      const k = keyOf(c.name);
      const have = byKey.get(k);
      if (have === ws) continue;
      if (!have) {
        const col: HomeCol = {
          id: `h_${cols.length}`,
          name: c.name,
          type: c.type,
          ...(c.options ? { options: c.options.map((o) => ({ ...o })) } : {}),
          ...(c.formula !== undefined ? { formula: c.formula } : {}),
          ...(c.prefix ? { prefix: c.prefix } : {}),
          ...(["relation", "id", "formula"].includes(c.type) ? { readOnly: true } : {}),
        };
        cols.push(col);
        byKey.set(k, col);
        continue;
      }
      if (have.options && c.options) {
        for (const o of c.options) if (!have.options.some((x) => x.label === o.label)) have.options.push({ ...o });
      }
    }
  }
  return cols;
}

/** Colonna della sorgente che corrisponde a una colonna unita (stesso nome). */
export function sourceColumn(source: HomeSource, name: string): Col | undefined {
  return source.columns.find((c) => keyOf(c.name) === keyOf(name));
}

type NamedRow = RowT & { sourceId: string; ctx: PropContext };

/** Righe di tutte le sorgenti con proprietà per nome (unito) e la colonna Workspace. */
async function namedRows(user: { id: string }, sources: HomeSource[], cols: HomeCol[]) {
  const rows: NamedRow[] = [];
  const pages: { id: string; title: string; icon?: string | null; parentId: string | null; isDatabase?: boolean }[] = [];
  for (const s of sources) {
    const raw = await loadRows(s.id, user.id);
    const prep = await prepareRows(raw, s.columns, user.id);
    pages.push(...prep.pages);
    for (const r of prep.rows) {
      const named: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(r.properties || {})) {
        const col = cols.find((c) => keyOf(c.name) === keyOf(k));
        named[col ? col.name : k] = v;
      }
      named[HOME_WS_NAME] = s.workspace.name;
      rows.push({ ...r, properties: named, sourceId: s.id, ctx: prep.ctxFor(r) });
    }
  }
  return { rows, pages };
}

/** Dati per l'interfaccia: colonne unite, viste, righe (valori per id di colonna unita), pagine e membri. */
export async function homeData(user: { id: string }) {
  const config = await readHomeConfig(user.id);
  const sources = await homeSources(user, config);
  const columns = mergeColumns(sources);
  const { rows, pages } = await namedRows(user, sources, columns);
  const byName = new Map(columns.map((c) => [c.name, c.id]));
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId: { in: [...new Set(sources.map((s) => s.workspace.id))] } },
    select: { workspaceId: true, user: { select: { id: true, name: true } } },
  });
  const uniq = new Map(members.map((m) => [m.user.id, m.user]));
  return {
    configured: Array.isArray(config.sources),
    sources,
    columns,
    views: Array.isArray(config.views) && config.views.length ? config.views : DEFAULT_HOME_VIEWS,
    rows: rows.map(({ ctx: _ctx, sourceId, ...r }) => {
      void _ctx;
      const props: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(r.properties || {})) props[byName.get(k) ?? k] = v;
      return { ...r, parentId: sourceId, properties: props };
    }),
    pages,
    members: [...uniq.values()],
    memberships: members.map((m) => ({ workspaceId: m.workspaceId, userId: m.user.id })),
  };
}

/** Interrogazione della Home (MCP): filtri e ordinamenti per nome di colonna, anche su «Workspace». */
export async function queryHome(
  user: { id: string },
  opts: { viewId?: string; filters?: unknown; sorts?: unknown; query?: string; limit?: number; offset?: number },
) {
  const config = await readHomeConfig(user.id);
  const sources = await homeSources(user, config);
  const cols = mergeColumns(sources);
  let filters = parseFilters(opts.filters, cols);
  let sorts = parseSorts(opts.sorts, cols);
  if (opts.viewId) {
    const views = Array.isArray(config.views) && config.views.length ? config.views : DEFAULT_HOME_VIEWS;
    const v = views.find((x) => x.id === opts.viewId || x.name === opts.viewId);
    if (!v) throw new Error(`Vista «${opts.viewId}» non trovata. Viste: ${views.map((x) => x.name).join(", ")}`);
    filters = [...viewFilters(v), ...filters];
    if (!sorts.length) sorts = viewSorts(v);
  }
  const { rows, pages } = await namedRows(user, sources, cols);
  const ctxById = new Map(rows.map((r) => [r.id, r.ctx]));
  // formule e relazioni si calcolano con lo schema del proprio database
  const ctxFor = (r: RowT): PropContext => ({ ...ctxById.get(r.id)!, columns: cols as DbColumn[] });
  const shown = applyView(rows, cols as DbColumn[], { query: opts.query, filters, sorts, ctxFor });
  const limit = Math.min(Math.max(Number(opts.limit) || 100, 1), 500);
  const offset = Math.max(Number(opts.offset) || 0, 0);
  const part = shown.slice(offset, offset + limit);
  const srcById = new Map(sources.map((s) => [s.id, s]));
  return {
    total: shown.length,
    offset,
    has_more: offset + part.length < shown.length,
    rows: part.map((r) => {
      const s = srcById.get((r as NamedRow).sourceId)!;
      return {
        id: r.id,
        title: r.title,
        icon: r.icon,
        database_id: s.id,
        workspace: s.workspace.name,
        properties: { [HOME_WS_NAME]: s.workspace.name, ...rowValues(r, cols, ctxFor(r), pages) },
      };
    }),
  };
}

/** Salva la configurazione: database scelti (null = automatico, i «Task») e viste. */
export async function saveHomeConfig(user: { id: string }, patch: HomeConfig) {
  const cur = await readHomeConfig(user.id);
  const next: HomeConfig = { ...cur };
  if (patch.sources !== undefined) {
    if (patch.sources === null) delete next.sources;
    else {
      if (!Array.isArray(patch.sources)) throw new Error("sources deve essere un elenco di id di database");
      const ids = [...new Set(patch.sources.map(String))];
      const found = await homeSources(user, { sources: ids });
      const missing = ids.filter((id) => !found.some((s) => s.id === id));
      if (missing.length) throw new Error(`Database non trovati o non accessibili: ${missing.join(", ")}`);
      next.sources = ids;
    }
  }
  if (patch.views !== undefined) {
    if (!Array.isArray(patch.views)) throw new Error("views deve essere un elenco di viste");
    next.views = patch.views;
  }
  await prisma.user.update({ where: { id: user.id }, data: { homeConfig: JSON.stringify(next) } });
  return next;
}
