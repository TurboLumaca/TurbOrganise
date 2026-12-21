import { prisma } from "./db";
import { canReadPage, canWritePage } from "./perm";
import { blocksToMarkdown } from "./markdown";
import { ConflictError, createPage, snapshotVersion, updatePageLocked, visibleTo } from "./pages";
import { HttpError } from "./http";
import { toNamed } from "./db-schema";
import { plainText } from "./plain-text";
import { searchPages } from "./search";
import { ID, WS, parseJson, resolveWorkspace, pageUrl, type Args, type Col, type McpUser } from "./mcp-util";
import { EXTRA_DEFS, EXTRA_HANDLERS } from "./mcp-tools";
import { mdToBlocks } from "./page-links";

export type { McpUser };

const COLUMN_TYPES = [
  "text", "number", "select", "multiselect", "date", "checkbox", "status", "url", "email", "phone",
];

const BASE_DEFS = [
  {
    name: "list_workspaces",
    description: "Elenca i workspace di NClone accessibili all'utente.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "search_pages",
    description:
      "Cerca pagine e database per titolo o per testo del contenuto. Con query vuota elenca le pagine modificate più di recente. Rispetta i permessi.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: WS,
        query: { type: "string", description: "Testo da cercare (titolo o contenuto)" },
        limit: { type: "integer", description: "Massimo risultati (default 25, max 100)" },
      },
    },
  },
  {
    name: "list_databases",
    description: "Elenca i database del workspace con le loro colonne (nome, tipo, opzioni).",
    inputSchema: { type: "object", properties: { workspace_id: WS } },
  },
  {
    name: "get_page",
    description:
      "Legge una pagina in Markdown con le sue proprietà. Per un database restituisce anche le colonne e le righe (con i valori delle proprietà).",
    inputSchema: { type: "object", properties: { page_id: ID }, required: ["page_id"] },
  },
  {
    name: "create_page",
    description:
      "Crea una pagina dal Markdown. Se parent_id è un database la pagina diventa una riga e 'properties' imposta le colonne (chiave = nome della colonna). Senza visibility la pagina è WORKSPACE (visibile ai membri del workspace); PRIVATE = solo tua.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: WS,
        parent_id: { type: "string", description: "Pagina o database padre (facoltativo)" },
        title: { type: "string" },
        markdown_content: { type: "string", description: "Contenuto in Markdown (vedi la sintassi nelle istruzioni del server: [[Titolo]] per collegare pagine, <callout>, <details>, [TOC], elenchi annidati con 2 spazi…)" },
        visibility: { type: "string", enum: ["PRIVATE", "RESTRICTED", "WORKSPACE"] },
        properties: { type: "object", description: "Valori delle colonne se il padre è un database" },
        icon: { type: "string", description: "Emoji come icona" },
        children: {
          type: "array",
          description: "Sottopagine da creare",
          items: { type: "object", properties: { title: { type: "string" }, markdown_content: { type: "string" } } },
        },
      },
      required: ["title"],
    },
  },
  {
    name: "append_content",
    description:
      "Aggiunge Markdown in fondo a una pagina esistente senza toccare il resto.",
    inputSchema: {
      type: "object",
      properties: { page_id: ID, markdown_content: { type: "string" }, expected_version: { type: "integer" } },
      required: ["page_id", "markdown_content"],
    },
  },
  {
    name: "update_page",
    description:
      "Modifica titolo, icona, proprietà e/o contenuto. markdown_content SOSTITUISCE tutto il contenuto: parti dal Markdown di get_page (i blocchi senza sintassi Markdown compaiono come <!--nblock {...} --> e vanno lasciati intatti, così non si perdono). Le proprietà vengono unite a quelle esistenti: un valore null rimuove la proprietà.",
    inputSchema: {
      type: "object",
      properties: {
        page_id: ID,
        title: { type: "string" },
        icon: { type: "string" },
        markdown_content: { type: "string", description: "Nuovo contenuto completo in Markdown" },
        properties: { type: "object", description: "Proprietà da impostare (chiave = nome colonna)" },
        expected_version: { type: "integer", description: "Versione attesa (blocco ottimistico, facoltativo)" },
      },
      required: ["page_id"],
    },
  },
  {
    name: "create_database",
    description: "Crea un database con le colonne indicate (la colonna Titolo c'è sempre). Il database parte vuoto.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: WS,
        parent_id: ID,
        title: { type: "string" },
        schema: {
          type: "array",
          description: "Colonne del database",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              type: { type: "string", enum: COLUMN_TYPES },
              options: { type: "array", items: { type: "string" }, description: "Opzioni per select/multiselect/status" },
            },
            required: ["name", "type"],
          },
        },
      },
      required: ["title", "schema"],
    },
  },
];

export const TOOL_DEFS = [...BASE_DEFS, ...EXTRA_DEFS];

const COLORS = ["#6366f1", "#10b981", "#f59e0b", "#ef4444", "#0ea5e9", "#ec4899", "#8b5cf6", "#64748b"];

/** Valida/normalizza i valori delle proprietà di una riga rispetto alle colonne del database. */
function normalizeProps(cols: Col[], input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    const col = cols.find((c) => c.name === k);
    if (!col) throw new Error(`Colonna sconosciuta «${k}». Colonne: ${cols.map((c) => c.name).join(", ") || "(nessuna)"}`);
    if (["formula", "created_time", "created_by", "last_edited", "id"].includes(col.type)) {
      throw new Error(`La colonna «${k}» è calcolata e non si può impostare`);
    }
    if (v === null) { out[col.id] = null; continue; }
    if ((col.type === "select" || col.type === "status") && col.options && typeof v === "string" && !col.options.some((o) => o.label === v)) {
      throw new Error(`Valore «${v}» non valido per «${k}». Opzioni: ${col.options.map((o) => o.label).join(", ")}`);
    }
    if (col.type === "multiselect" && !Array.isArray(v)) throw new Error(`«${k}» richiede un elenco di valori`);
    if (col.type === "number" && typeof v !== "number") throw new Error(`«${k}» richiede un numero`);
    if (col.type === "checkbox" && typeof v !== "boolean") throw new Error(`«${k}» richiede true/false`);
    out[col.id] = v; // i valori sono salvati per id di colonna
  }
  return out;
}

function stripInternal(props: Record<string, unknown> | null) {
  if (!props) return {};
  const { __id: _id, ...rest } = props;
  void _id;
  return rest;
}

async function list_workspaces(_args: Args, user: McpUser): Promise<unknown> {
  const memberships = await prisma.workspaceMember.findMany({ where: { userId: user.id }, include: { workspace: true } });
  return memberships.map((m) => ({ id: m.workspace.id, name: m.workspace.name, slug: m.workspace.slug, role: m.role }));
}

async function search_pages(args: Args, user: McpUser, baseUrl: string): Promise<unknown> {
  const ws = await resolveWorkspace(args.workspace_id, user.id);
  const q = String(args.query ?? "").trim();
  const limit = Math.min(Math.max(Number(args.limit) || 25, 1), 100);
  const pages = await searchPages({ workspaceIds: [ws.id], userId: user.id, q, limit });
  return pages.map((p) => ({
    id: p.id,
    title: p.title,
    icon: p.icon,
    is_database: p.isDatabase,
    visibility: p.visibility,
    parent_id: p.parentId,
    updated_at: p.updatedAt,
    url: `${baseUrl}/w/${ws.slug}?p=${p.id}`,
  }));
}

async function list_databases(args: Args, user: McpUser, baseUrl: string): Promise<unknown> {
  const ws = await resolveWorkspace(args.workspace_id, user.id);
  const dbs = await prisma.page.findMany({
    where: { workspaceId: ws.id, isArchived: false, isDatabase: true },
    orderBy: { updatedAt: "desc" },
  });
  return (await visibleTo(dbs, user.id)).map((d) => ({
    id: d.id,
    title: d.title,
    icon: d.icon,
    columns: parseJson<Col[]>(d.databaseSchema, []).map((c) => ({ name: c.name, type: c.type, options: c.options?.map((o) => o.label) })),
    url: `${baseUrl}/w/${ws.slug}?p=${d.id}`,
  }));
}

async function get_page(args: Args, user: McpUser, baseUrl: string): Promise<unknown> {
  const page = await prisma.page.findUnique({ where: { id: String(args.page_id) } });
  if (!page || page.isArchived) throw new Error("Pagina non trovata");
  if (!(await canReadPage(page.id, user))) throw new Error("Accesso negato alla pagina");
  const children = await visibleTo(
    await prisma.page.findMany({ where: { parentId: page.id, isArchived: false }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }),
    user.id
  );
  const ownCols = page.isDatabase ? parseJson<Col[]>(page.databaseSchema, []) : [];
  const parentPage = !page.isDatabase && page.parentId ? await prisma.page.findUnique({ where: { id: page.parentId }, select: { isDatabase: true, databaseSchema: true } }) : null;
  const parentCols = parentPage?.isDatabase ? parseJson<Col[]>(parentPage.databaseSchema, []) : [];
  return {
    id: page.id,
    title: page.title,
    icon: page.icon,
    workspace_id: page.workspaceId,
    parent_id: page.parentId,
    is_database: page.isDatabase,
    visibility: page.visibility,
    version: page.version,
    url: await pageUrl(page, baseUrl),
    properties: toNamed(stripInternal(parseJson<Record<string, unknown> | null>(page.properties, null)), parentCols),
    markdown: blocksToMarkdown(parseJson(page.content, [])),
    columns: page.isDatabase ? parseJson<Col[]>(page.databaseSchema, []).map((c) => ({ name: c.name, type: c.type, options: c.options?.map((o) => o.label) })) : undefined,
    subpages: page.isDatabase ? undefined : children.map((c) => ({ id: c.id, title: c.title, is_database: c.isDatabase })),
    rows: page.isDatabase
      ? children.map((r) => ({ id: r.id, title: r.title, properties: toNamed(stripInternal(parseJson<Record<string, unknown> | null>(r.properties, null)), ownCols) }))
      : undefined,
  };
}

async function create_page(args: Args, user: McpUser, baseUrl: string): Promise<unknown> {
  const ws = await resolveWorkspace(args.workspace_id, user.id);
  const { parent_id, title, markdown_content, visibility, properties, icon, children } = args;
  if (visibility !== undefined && !["PRIVATE", "RESTRICTED", "WORKSPACE"].includes(visibility)) throw new Error("visibility non valida");
  const ctx = { workspaceId: ws.id, userId: user.id };
  const main = await mdToBlocks(markdown_content || "", ctx);
  const warnings = [...main.warnings];
  let page;
  try {
    page = await createPage(
      {
        workspaceId: ws.id,
        parentId: parent_id ? String(parent_id) : null,
        createdBy: user.id,
        title: title ? String(title) : null,
        icon,
        content: main.blocks,
        visibility,
        properties: properties || {},
        normalizeProps: (schema, input) => normalizeProps(schema as Col[], input),
      },
      user
    );
  } catch (e) {
    if (e instanceof HttpError) throw new Error(e.message);
    throw e;
  }
  let childCount = 0;
  if (Array.isArray(children)) {
    for (const ch of children) {
      const sub = await mdToBlocks(ch.markdown_content || "", ctx);
      warnings.push(...sub.warnings);
      const subJson = JSON.stringify(sub.blocks);
      await prisma.page.create({
        data: {
          workspaceId: ws.id,
          parentId: page.id,
          createdBy: user.id,
          title: ch.title || "Senza titolo",
          content: subJson,
          plainText: plainText(subJson),
          visibility: page.visibility,
        },
      });
      childCount++;
    }
  }
  return { id: page.id, title: page.title, children_created: childCount, url: await pageUrl(page, baseUrl), ...(warnings.length ? { warnings } : {}) };
}

async function writePage(name: "append_content" | "update_page", args: Args, user: McpUser, baseUrl: string): Promise<unknown> {
  const page = await prisma.page.findUnique({ where: { id: String(args.page_id) } });
  if (!page || page.isArchived) throw new Error("Pagina non trovata");
  if (!(await canWritePage(page.id, user))) throw new Error("Accesso negato alla pagina");
  const data: Record<string, unknown> = {};
  const ctx = { workspaceId: page.workspaceId, userId: user.id };
  let warnings: string[] = [];
  if (args.title !== undefined) data.title = String(args.title);
  if (args.icon !== undefined) data.icon = args.icon || null;
  if (name === "append_content") {
    if (typeof args.markdown_content !== "string") throw new Error("markdown_content richiesto");
    const r = await mdToBlocks(args.markdown_content, ctx);
    warnings = r.warnings;
    data.content = JSON.stringify([...parseJson<unknown[]>(page.content, []), ...r.blocks]);
  } else if (args.markdown_content !== undefined) {
    const r = await mdToBlocks(args.markdown_content, ctx);
    warnings = r.warnings;
    data.content = JSON.stringify(r.blocks);
  }
  if (args.properties !== undefined) {
    if (typeof args.properties !== "object" || !args.properties) throw new Error("properties deve essere un oggetto");
    const parent = page.parentId ? await prisma.page.findUnique({ where: { id: page.parentId } }) : null;
    const cols = parent?.isDatabase ? parseJson<Col[]>(parent.databaseSchema, []) : null;
    const incoming = cols ? normalizeProps(cols, args.properties) : (args.properties as Record<string, unknown>);
    const merged = { ...parseJson<Record<string, unknown>>(page.properties, {}), ...incoming };
    for (const k of Object.keys(merged)) if (merged[k] === null) delete merged[k];
    data.properties = JSON.stringify(merged);
  }
  let updated;
  try {
    // append: il blocco usa sempre la versione letta, così due append concorrenti non si perdono contenuto
    updated = await updatePageLocked(page.id, data, args.expected_version ?? (name === "append_content" ? page.version : undefined));
  } catch (e) {
    if (e instanceof ConflictError) throw new Error(`Conflitto di versione: attesa ${args.expected_version}, attuale ${e.currentVersion}. Rileggi la pagina con get_page.`);
    throw e;
  }
  if (typeof data.content === "string") await snapshotVersion(page.id, data.content, updated.properties, user.id);
  return { id: updated.id, title: updated.title, version: updated.version, updated_at: updated.updatedAt, url: await pageUrl(updated, baseUrl), ...(warnings.length ? { warnings } : {}) };
}

async function create_database(args: Args, user: McpUser, baseUrl: string): Promise<unknown> {
  const ws = await resolveWorkspace(args.workspace_id, user.id);
  const { parent_id, title, schema } = args;
  if (!title) throw new Error("title richiesto");
  if (!Array.isArray(schema)) throw new Error("schema richiesto (elenco di colonne)");
  if (parent_id) {
    const parent = await prisma.page.findUnique({ where: { id: String(parent_id) } });
    if (!parent || parent.workspaceId !== ws.id || parent.isArchived) throw new Error("Pagina padre non valida");
    if (!(await canWritePage(parent.id, user))) throw new Error("Accesso negato alla pagina padre");
  }
  const stamp = Date.now().toString(36);
  const cols: Col[] = schema.map((c: any, i: number) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!c?.name || !COLUMN_TYPES.includes(c.type)) throw new Error(`Colonna ${i + 1} non valida: tipi ammessi ${COLUMN_TYPES.join(", ")}`);
    const needsOptions = ["select", "multiselect", "status"].includes(c.type);
    return {
      id: `col_${stamp}${i}`,
      name: String(c.name),
      type: c.type,
      ...(needsOptions
        ? { options: (Array.isArray(c.options) ? c.options : []).map((o: string, j: number) => ({ label: String(o), color: COLORS[j % COLORS.length] })) }
        : {}),
    };
  });
  const db = await prisma.page.create({
    data: {
      workspaceId: ws.id,
      parentId: parent_id || null,
      createdBy: user.id,
      title: String(title),
      icon: "🗄️",
      isDatabase: true,
      databaseSchema: JSON.stringify(cols),
      visibility: "WORKSPACE",
      content: JSON.stringify([]),
    },
  });
  return { id: db.id, title: db.title, columns: cols.map((c) => ({ name: c.name, type: c.type })), url: await pageUrl(db, baseUrl) };
}

const HANDLERS: Record<string, (args: Args, user: McpUser, baseUrl: string) => Promise<unknown>> = {
  list_workspaces,
  search_pages,
  list_databases,
  get_page,
  create_page,
  append_content: (a, u, b) => writePage("append_content", a, u, b),
  update_page: (a, u, b) => writePage("update_page", a, u, b),
  create_database,
  ...EXTRA_HANDLERS,
};

export async function executeTool(name: string, args: Args, user: McpUser, baseUrl = ""): Promise<unknown> {
  const h = Object.prototype.hasOwnProperty.call(HANDLERS, name) ? HANDLERS[name] : null;
  if (!h) throw new Error(`Tool sconosciuto: ${name}`);
  return h(args, user, baseUrl);
}
