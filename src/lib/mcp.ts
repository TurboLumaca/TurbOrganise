import { prisma } from "./db";
import { canReadPage, canWritePage } from "./perm";
import { markdownToBlocks, blocksToMarkdown } from "./markdown";

export interface McpUser {
  id: string;
  name: string;
  email: string;
}

const COLUMN_TYPES = [
  "text", "number", "select", "multiselect", "date", "checkbox", "status", "url", "email", "phone",
];

const ID = { type: "string" } as const;
const WS = { type: "string", description: "ID del workspace (facoltativo se ne hai uno solo)" } as const;

export const TOOL_DEFS = [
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
      "Crea una pagina dal Markdown. Se parent_id è un database la pagina diventa una riga e 'properties' imposta le colonne (chiave = nome della colonna). Senza visibility la pagina è PRIVATE (solo tua), le righe di database sono WORKSPACE.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: WS,
        parent_id: { type: "string", description: "Pagina o database padre (facoltativo)" },
        title: { type: "string" },
        markdown_content: { type: "string", description: "Contenuto in Markdown" },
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
      "Aggiunge Markdown in fondo a una pagina esistente senza toccare il resto (consigliato rispetto a update_page per non perdere blocchi speciali).",
    inputSchema: {
      type: "object",
      properties: { page_id: ID, markdown_content: { type: "string" }, expected_version: { type: "integer" } },
      required: ["page_id", "markdown_content"],
    },
  },
  {
    name: "update_page",
    description:
      "Modifica titolo, icona, proprietà e/o contenuto. ATTENZIONE: markdown_content SOSTITUISCE tutto il contenuto (i blocchi speciali come colonne, equazioni o embed vanno persi). Le proprietà vengono unite a quelle esistenti: un valore null rimuove la proprietà.",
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

const COLORS = ["#6366f1", "#10b981", "#f59e0b", "#ef4444", "#0ea5e9", "#ec4899", "#8b5cf6", "#64748b"];

function parseJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try { return JSON.parse(s) as T; } catch { return fallback; }
}

/** Workspace indicato, oppure l'unico a cui l'utente appartiene. */
async function resolveWorkspace(workspaceId: string | undefined, userId: string): Promise<{ id: string; slug: string }> {
  if (workspaceId) {
    const m = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      include: { workspace: true },
    });
    if (!m) throw new Error("Workspace non accessibile");
    return { id: m.workspace.id, slug: m.workspace.slug };
  }
  const ms = await prisma.workspaceMember.findMany({ where: { userId }, include: { workspace: true } });
  if (ms.length === 0) throw new Error("Nessun workspace disponibile");
  if (ms.length > 1) throw new Error("Hai più workspace: indica workspace_id (usa list_workspaces)");
  return { id: ms[0].workspace.id, slug: ms[0].workspace.slug };
}

async function pageUrl(page: { id: string; workspaceId: string }, base: string) {
  const ws = await prisma.workspace.findUnique({ where: { id: page.workspaceId }, select: { slug: true } });
  return `${base}/w/${ws?.slug ?? ""}?p=${page.id}`;
}

/** Visibilità effettiva di una lista di pagine (come in /api/pages). */
async function visibleTo<T extends { id: string; visibility: string; createdBy: string }>(pages: T[], userId: string) {
  const permIds = new Set((await prisma.pagePermission.findMany({ where: { userId } })).map((p) => p.pageId));
  return pages.filter((p) => {
    if (p.createdBy === userId) return true;
    if (p.visibility === "PRIVATE") return false;
    if (p.visibility === "RESTRICTED") return permIds.has(p.id);
    return true;
  });
}

type Col = { id: string; name: string; type: string; options?: { label: string; color: string }[] };

/** Valida/normalizza i valori delle proprietà di una riga rispetto alle colonne del database. */
function normalizeProps(cols: Col[], input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    const col = cols.find((c) => c.name === k);
    if (!col) throw new Error(`Colonna sconosciuta «${k}». Colonne: ${cols.map((c) => c.name).join(", ") || "(nessuna)"}`);
    if (["formula", "created_time", "created_by", "last_edited", "id"].includes(col.type)) {
      throw new Error(`La colonna «${k}» è calcolata e non si può impostare`);
    }
    if (v === null) { out[k] = null; continue; }
    if ((col.type === "select" || col.type === "status") && col.options && typeof v === "string" && !col.options.some((o) => o.label === v)) {
      throw new Error(`Valore «${v}» non valido per «${k}». Opzioni: ${col.options.map((o) => o.label).join(", ")}`);
    }
    if (col.type === "multiselect" && !Array.isArray(v)) throw new Error(`«${k}» richiede un elenco di valori`);
    if (col.type === "number" && typeof v !== "number") throw new Error(`«${k}» richiede un numero`);
    if (col.type === "checkbox" && typeof v !== "boolean") throw new Error(`«${k}» richiede true/false`);
    out[k] = v;
  }
  return out;
}

async function snapshotVersion(pageId: string, content: string, properties: string | null, userId: string) {
  const last = await prisma.pageVersion.findFirst({ where: { pageId }, orderBy: { createdAt: "desc" } });
  if (last && last.contentSnapshot === content) return;
  const count = await prisma.pageVersion.count({ where: { pageId } });
  await prisma.pageVersion.create({
    data: { pageId, contentSnapshot: content, propertiesSnapshot: properties, versionNumber: count + 1, savedBy: userId },
  });
}

async function nextRowId(databaseId: string) {
  const siblings = await prisma.page.findMany({ where: { parentId: databaseId }, select: { properties: true } });
  let max = 0;
  for (const s of siblings) max = Math.max(max, Number(parseJson<Record<string, unknown>>(s.properties, {}).__id) || 0);
  return Math.max(max, siblings.length) + 1;
}

function stripInternal(props: Record<string, unknown> | null) {
  if (!props) return {};
  const { __id: _id, ...rest } = props;
  void _id;
  return rest;
}

export async function executeTool(
  name: string,
  args: Record<string, any>, // eslint-disable-line @typescript-eslint/no-explicit-any
  user: McpUser,
  baseUrl = ""
): Promise<unknown> {
  switch (name) {
    case "list_workspaces": {
      const memberships = await prisma.workspaceMember.findMany({ where: { userId: user.id }, include: { workspace: true } });
      return memberships.map((m) => ({ id: m.workspace.id, name: m.workspace.name, slug: m.workspace.slug, role: m.role }));
    }

    case "search_pages": {
      const ws = await resolveWorkspace(args.workspace_id, user.id);
      const q = String(args.query ?? "").trim();
      const limit = Math.min(Math.max(Number(args.limit) || 25, 1), 100);
      const pages = await prisma.page.findMany({
        where: {
          workspaceId: ws.id,
          isArchived: false,
          ...(q ? { OR: [{ title: { contains: q, mode: "insensitive" } }, { content: { contains: q, mode: "insensitive" } }] } : {}),
        },
        orderBy: { updatedAt: "desc" },
        take: 300,
      });
      return (await visibleTo(pages, user.id)).slice(0, limit).map((p) => ({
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

    case "list_databases": {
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

    case "get_page": {
      const page = await prisma.page.findUnique({ where: { id: String(args.page_id) } });
      if (!page || page.isArchived) throw new Error("Pagina non trovata");
      if (!(await canReadPage(page.id, user))) throw new Error("Accesso negato alla pagina");
      const children = await visibleTo(
        await prisma.page.findMany({ where: { parentId: page.id, isArchived: false }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }),
        user.id
      );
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
        properties: stripInternal(parseJson<Record<string, unknown> | null>(page.properties, null)),
        markdown: blocksToMarkdown(parseJson(page.content, [])),
        columns: page.isDatabase ? parseJson<Col[]>(page.databaseSchema, []).map((c) => ({ name: c.name, type: c.type, options: c.options?.map((o) => o.label) })) : undefined,
        subpages: page.isDatabase ? undefined : children.map((c) => ({ id: c.id, title: c.title, is_database: c.isDatabase })),
        rows: page.isDatabase
          ? children.map((r) => ({ id: r.id, title: r.title, properties: stripInternal(parseJson<Record<string, unknown> | null>(r.properties, null)) }))
          : undefined,
      };
    }

    case "create_page": {
      const ws = await resolveWorkspace(args.workspace_id, user.id);
      const { parent_id, title, markdown_content, visibility, properties, icon, children } = args;
      let parentIsDb = false;
      let rowProps: Record<string, unknown> | null = null;
      if (parent_id) {
        const parent = await prisma.page.findUnique({ where: { id: String(parent_id) } });
        if (!parent || parent.workspaceId !== ws.id || parent.isArchived) throw new Error("Pagina padre non valida");
        if (!(await canWritePage(parent.id, user))) throw new Error("Accesso negato alla pagina padre");
        parentIsDb = parent.isDatabase;
        if (parentIsDb) {
          rowProps = { ...normalizeProps(parseJson<Col[]>(parent.databaseSchema, []), properties || {}), __id: await nextRowId(parent.id) };
        }
      }
      if (visibility !== undefined && !["PRIVATE", "RESTRICTED", "WORKSPACE"].includes(visibility)) throw new Error("visibility non valida");
      const page = await prisma.page.create({
        data: {
          workspaceId: ws.id,
          parentId: parent_id || null,
          createdBy: user.id,
          title: title ? String(title) : parentIsDb ? "Nuova riga" : "Senza titolo",
          icon: icon || (parentIsDb ? "📄" : null),
          content: JSON.stringify(markdownToBlocks(markdown_content || "")),
          visibility: visibility || (parentIsDb ? "WORKSPACE" : "PRIVATE"),
          properties: rowProps ? JSON.stringify(rowProps) : null,
        },
      });
      let childCount = 0;
      if (Array.isArray(children)) {
        for (const ch of children) {
          await prisma.page.create({
            data: {
              workspaceId: ws.id,
              parentId: page.id,
              createdBy: user.id,
              title: ch.title || "Senza titolo",
              content: JSON.stringify(markdownToBlocks(ch.markdown_content || "")),
              visibility: page.visibility,
            },
          });
          childCount++;
        }
      }
      return { id: page.id, title: page.title, children_created: childCount, url: await pageUrl(page, baseUrl) };
    }

    case "append_content":
    case "update_page": {
      const page = await prisma.page.findUnique({ where: { id: String(args.page_id) } });
      if (!page || page.isArchived) throw new Error("Pagina non trovata");
      if (!(await canWritePage(page.id, user))) throw new Error("Accesso negato alla pagina");
      if (args.expected_version !== undefined && args.expected_version !== page.version)
        throw new Error(`Conflitto di versione: attesa ${args.expected_version}, attuale ${page.version}`);
      const data: Record<string, unknown> = { version: { increment: 1 } };
      if (args.title !== undefined) data.title = String(args.title);
      if (args.icon !== undefined) data.icon = args.icon || null;
      if (name === "append_content") {
        if (typeof args.markdown_content !== "string") throw new Error("markdown_content richiesto");
        data.content = JSON.stringify([...parseJson<unknown[]>(page.content, []), ...markdownToBlocks(args.markdown_content)]);
      } else if (args.markdown_content !== undefined) {
        data.content = JSON.stringify(markdownToBlocks(String(args.markdown_content)));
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
      const updated = await prisma.page.update({ where: { id: page.id }, data: data as never });
      if (typeof data.content === "string") await snapshotVersion(page.id, data.content, updated.properties, user.id);
      return { id: updated.id, title: updated.title, version: updated.version, updated_at: updated.updatedAt, url: await pageUrl(updated, baseUrl) };
    }

    case "create_database": {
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

    default:
      throw new Error(`Tool sconosciuto: ${name}`);
  }
}
