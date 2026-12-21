import { randomBytes } from "node:crypto";
import { prisma } from "./db";
import { canReadPage, canWritePage, pageAccess } from "./perm";
import { archiveTree, reorderPages, restoreTree, restoreVersion, trashRoots, updatePageLocked, visibleTo } from "./pages";
import { addColumn, deleteColumn, patchColumn, COLUMN_TYPES } from "./schema-ops";
import { addComment } from "./comments";
import { sharePage, unsharePage } from "./sharing";
import { findBacklinks } from "./backlinks";
import { markdownToBlocks, blocksToMarkdown } from "./markdown";
import { mdToBlocks } from "./page-links";
import { columnInfo, normalizeOptions, normalizeViews, queryDatabase } from "./db-rows";
import { makeTwoWay } from "./relations";
import { createWorkspace, moveToWorkspace, renameWorkspace } from "./workspaces";
import { createInvitation, listMembers, removeMember, revokeInvitation, setMemberRole } from "./members";
import { DEFAULT_HOME_VIEWS, homeSources, mergeColumns, queryHome, readHomeConfig, saveHomeConfig } from "./home";
import { ID, WS, parseJson, resolveWorkspace, pageUrl, type Args, type Col, type McpUser } from "./mcp-util";

/** Strumenti MCP aggiuntivi: schema dei database, cestino, spostamenti, viste, commenti, versioni, condivisione, file. */

const MAX_FILE_BYTES = 4 * 1024 * 1024;

type Handler = (args: Args, user: McpUser, baseUrl: string) => Promise<unknown>;

async function writablePage(id: unknown, user: McpUser) {
  const page = await prisma.page.findUnique({ where: { id: String(id) } });
  if (!page || page.isArchived) throw new Error("Pagina non trovata");
  if (!(await canWritePage(page.id, user))) throw new Error("Accesso negato alla pagina");
  return page;
}

async function readablePage(id: unknown, user: McpUser) {
  const page = await prisma.page.findUnique({ where: { id: String(id) } });
  if (!page || page.isArchived) throw new Error("Pagina non trovata");
  if (!(await canReadPage(page.id, user))) throw new Error("Accesso negato alla pagina");
  return page;
}

async function writableDatabase(id: unknown, user: McpUser) {
  const db = await writablePage(id, user);
  if (!db.isDatabase) throw new Error("La pagina non è un database");
  return { db, cols: parseJson<Col[]>(db.databaseSchema, []) };
}

function colByName(cols: Col[], name: unknown): Col {
  const n = String(name ?? "").trim().toLowerCase();
  const c = cols.find((x) => x.name.trim().toLowerCase() === n);
  if (!c) throw new Error(`Colonna «${name}» non trovata. Colonne: ${cols.map((x) => x.name).join(", ") || "(nessuna)"}`);
  return c;
}

const colInfo = (c: Col) => columnInfo(c);

/** Il database collegato da una relazione: esistente, nello stesso workspace e leggibile. */
async function relationTarget(id: unknown, workspaceId: string, user: McpUser) {
  if (id === undefined || id === null || id === "") return undefined;
  const t = await prisma.page.findUnique({ where: { id: String(id) }, select: { id: true, isDatabase: true, workspaceId: true, isArchived: true } });
  if (!t || !t.isDatabase || t.isArchived) throw new Error("relation_database_id non è un database");
  if (t.workspaceId !== workspaceId) throw new Error("Il database collegato deve stare nello stesso workspace");
  if (!(await canReadPage(t.id, user))) throw new Error("Accesso negato al database collegato");
  return t.id;
}

// ---------- colonne ----------
const add_column: Handler = async (a, u) => {
  const { db } = await writableDatabase(a.database_id, u);
  if (!a.name || !a.type) throw new Error("name e type richiesti");
  const relationDbId = String(a.type) === "relation" ? await relationTarget(a.relation_database_id, db.workspaceId, u) : undefined;
  if (a.two_way && !relationDbId) throw new Error("two_way richiede relation_database_id");
  if (a.two_way && !String(a.reverse_name || "").trim()) throw new Error("two_way richiede reverse_name (nome della colonna nel database collegato)");
  if (a.options !== undefined && !Array.isArray(a.options)) throw new Error("options deve essere un elenco");
  const r = await addColumn(db.id, { name: String(a.name), type: String(a.type), options: a.options, formula: a.formula, relationDbId, prefix: a.prefix });
  if (a.two_way) {
    if (!(await canWritePage(relationDbId!, u))) throw new Error("Accesso negato al database collegato");
    const t = await makeTwoWay(db.id, r.column.id, String(a.reverse_name));
    return { column: colInfo(t.column), reverse_column: { database_id: t.targetDbId, ...colInfo(t.twin) } };
  }
  return { column: colInfo(r.column), version: r.version };
};

const update_column: Handler = async (a, u) => {
  const { db, cols } = await writableDatabase(a.database_id, u);
  const col = colByName(cols, a.column);
  const b: Parameters<typeof patchColumn>[1] = { columnId: col.id };
  if (a.name !== undefined) b.name = String(a.name);
  if (a.type !== undefined) b.type = String(a.type);
  if (a.options !== undefined) {
    if (!Array.isArray(a.options)) throw new Error("options deve essere un elenco di opzioni");
    // le opzioni esistenti mantengono colore e gruppo, se non indicati
    b.options = normalizeOptions(a.options, String(a.type ?? col.type), col.options || []);
  }
  if (a.option_renames !== undefined) b.optionRenames = a.option_renames;
  if (a.formula !== undefined) b.formula = String(a.formula);
  if (a.prefix !== undefined) b.prefix = a.prefix === null ? null : String(a.prefix);
  if (a.relation_database_id !== undefined) b.relationDbId = a.relation_database_id === null ? null : (await relationTarget(a.relation_database_id, db.workspaceId, u)) ?? null;
  if (b.type !== undefined && !COLUMN_TYPES.includes(b.type)) throw new Error(`Tipo non valido. Tipi ammessi: ${COLUMN_TYPES.join(", ")}`);
  if (a.two_way && !String(a.reverse_name || "").trim()) throw new Error("two_way richiede reverse_name");
  const hasPatch = Object.keys(b).length > 1;
  const r = hasPatch ? await patchColumn(db.id, b) : null;
  if (a.two_way) {
    const target = b.relationDbId ?? col.relationDbId;
    if (target && !(await canWritePage(target, u))) throw new Error("Accesso negato al database collegato");
    const t = await makeTwoWay(db.id, col.id, String(a.reverse_name));
    const fresh = parseJson<Col[]>((await prisma.page.findUniqueOrThrow({ where: { id: db.id }, select: { databaseSchema: true } })).databaseSchema, []);
    return { columns: fresh.map(colInfo), reverse_column: { database_id: t.targetDbId, ...colInfo(t.twin) } };
  }
  if (!r) throw new Error("Nessuna modifica indicata");
  return { columns: (r.databaseSchema as Col[]).map(colInfo), version: r.version };
};

const delete_column: Handler = async (a, u) => {
  const { db, cols } = await writableDatabase(a.database_id, u);
  return deleteColumn(db.id, colByName(cols, a.column).id);
};

// ---------- cestino ----------
const delete_page: Handler = async (a, u) => {
  const page = await writablePage(a.page_id, u);
  await archiveTree(page.id);
  return { ok: true, message: `«${page.title}» (e le sue sottopagine) spostata nel cestino. Si ripristina con restore_page.` };
};

const list_trash: Handler = async (a, u) => {
  const ws = await resolveWorkspace(a.workspace_id, u.id);
  const rows = await trashRoots(ws.id, u.id);
  return rows.map((r) => ({ id: r.id, title: r.title, icon: r.icon, archived_at: r.archivedAt }));
};

const restore_page: Handler = async (a, u, base) => {
  const page = await prisma.page.findUnique({ where: { id: String(a.page_id) } });
  if (!page || !page.isArchived || page.createdBy !== u.id) throw new Error("Pagina non trovata nel tuo cestino");
  await restoreTree(page.id);
  const now = await prisma.page.findUniqueOrThrow({ where: { id: page.id } });
  return { ok: true, id: now.id, parent_id: now.parentId, url: await pageUrl(now, base) };
};

const purge_page: Handler = async (a, u) => {
  const page = await prisma.page.findUnique({ where: { id: String(a.page_id) } });
  if (!page || !page.isArchived || page.createdBy !== u.id) throw new Error("Solo le tue pagine già nel cestino si possono eliminare definitivamente");
  await prisma.page.delete({ where: { id: page.id } });
  return { ok: true, message: `«${page.title}» eliminata definitivamente (irreversibile).` };
};

// ---------- spostare e riordinare ----------
const move_page: Handler = async (a, u) => {
  const page = await writablePage(a.page_id, u);
  // in un altro workspace: tutto il sottoalbero cambia workspace
  if (a.workspace_id && String(a.workspace_id) !== page.workspaceId) {
    const ws = await resolveWorkspace(String(a.workspace_id), u.id);
    const r = await moveToWorkspace(page.id, ws.id, a.parent_id ? String(a.parent_id) : null, u);
    return { ok: true, workspace_id: ws.id, parent_id: a.parent_id || null, pages_moved: r.moved, ...(r.warnings.length ? { warnings: r.warnings } : {}) };
  }
  const parentId: string | null = a.parent_id === undefined ? page.parentId : a.parent_id ? String(a.parent_id) : null;
  const siblings = (await prisma.page.findMany({
    where: { workspaceId: page.workspaceId, parentId, isArchived: false, id: { not: page.id } },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: { id: true, visibility: true, createdBy: true },
  }));
  const vis = await visibleTo(siblings, u.id);
  let ordered: string[];
  if (a.before_id) {
    const i = vis.findIndex((s) => s.id === String(a.before_id));
    if (i < 0) throw new Error("before_id non è una sottopagina visibile della destinazione");
    ordered = [...vis.slice(0, i).map((s) => s.id), page.id, ...vis.slice(i).map((s) => s.id)];
  } else {
    ordered = [...vis.map((s) => s.id), page.id];
  }
  await reorderPages(u, parentId, ordered);
  return { ok: true, parent_id: parentId };
};

const reorder_pages: Handler = async (a, u) => {
  if (!Array.isArray(a.ordered_ids)) throw new Error("ordered_ids richiesto (elenco di id)");
  const r = await reorderPages(u, a.parent_id ? String(a.parent_id) : null, a.ordered_ids.map(String));
  return { ok: true, ...r };
};

// ---------- viste ----------
const get_database_views: Handler = async (a, u) => {
  const db = await readablePage(a.database_id, u);
  if (!db.isDatabase) throw new Error("La pagina non è un database");
  return { views: parseJson<unknown[]>(db.databaseViews, []), version: db.version };
};

const query_database: Handler = async (a, u) => {
  const db = await readablePage(a.database_id, u);
  if (!db.isDatabase) throw new Error("La pagina non è un database");
  return queryDatabase(db, u.id, { viewId: a.view, filters: a.filters, sorts: a.sorts, query: a.query, limit: a.limit, offset: a.offset });
};

const set_database_views: Handler = async (a, u) => {
  const { db, cols } = await writableDatabase(a.database_id, u);
  a.views = normalizeViews(a.views, cols);
  const json = JSON.stringify(a.views);
  if (json.length > 200_000) throw new Error("Viste troppo grandi");
  const updated = await updatePageLocked(db.id, { databaseViews: json }, a.expected_version);
  return { ok: true, version: updated.version };
};

// ---------- Home personale (Task di tutti i workspace) ----------
const get_home: Handler = async (_a, u) => {
  const config = await readHomeConfig(u.id);
  const sources = await homeSources(u, config);
  return {
    automatic: !Array.isArray(config.sources),
    sources: sources.map((s) => ({ database_id: s.id, title: s.title, workspace: s.workspace.name, workspace_id: s.workspace.id })),
    columns: mergeColumns(sources).map((c) => ({ ...columnInfo(c), ...(c.readOnly ? { read_only: true } : {}) })),
    views: Array.isArray(config.views) && config.views.length ? config.views : DEFAULT_HOME_VIEWS,
  };
};

const set_home: Handler = async (a, u) => {
  if (a.sources === undefined && a.views === undefined) throw new Error("Indica sources e/o views");
  let views: unknown;
  if (a.views !== undefined) {
    const sources = await homeSources(u, a.sources !== undefined ? { sources: a.sources } : undefined);
    views = normalizeViews(a.views, mergeColumns(sources));
  }
  const cfg = await saveHomeConfig(u, { ...(a.sources !== undefined ? { sources: a.sources } : {}), ...(views ? { views: views as never } : {}) });
  return { ok: true, automatic: !Array.isArray(cfg.sources) };
};

const query_home: Handler = async (a, u) =>
  queryHome(u, { viewId: a.view, filters: a.filters, sorts: a.sorts, query: a.query, limit: a.limit, offset: a.offset });

// ---------- commenti ----------
const list_comments: Handler = async (a, u) => {
  const page = await readablePage(a.page_id, u);
  const rows = await prisma.comment.findMany({ where: { pageId: page.id }, include: { user: { select: { name: true } } }, orderBy: { createdAt: "asc" } });
  return rows.map((c) => ({ id: c.id, parent_id: c.parentId, author: c.user.name, body: c.body, block_id: c.blockId, quote: c.quote, resolved: c.resolved, created_at: c.createdAt }));
};

const add_comment: Handler = async (a, u, base) => {
  const page = await readablePage(a.page_id, u);
  const c = await addComment(page.id, u, { body: String(a.body ?? ""), parentId: a.parent_id, blockId: a.block_id, quote: a.quote }, base);
  return { id: c.id, parent_id: c.parentId, body: c.body };
};

const resolve_comment: Handler = async (a, u) => {
  const page = await readablePage(a.page_id, u);
  const c = await prisma.comment.findUnique({ where: { id: String(a.comment_id) } });
  if (!c || c.pageId !== page.id) throw new Error("Commento non trovato");
  if (c.parentId) throw new Error("Si risolve il thread (il commento radice), non la risposta");
  const resolved = a.resolved === undefined ? true : !!a.resolved;
  await prisma.comment.update({ where: { id: c.id }, data: { resolved } });
  return { ok: true, resolved };
};

const delete_comment: Handler = async (a, u) => {
  const page = await readablePage(a.page_id, u);
  const c = await prisma.comment.findUnique({ where: { id: String(a.comment_id) } });
  if (!c || c.pageId !== page.id) throw new Error("Commento non trovato");
  if (c.userId !== u.id) throw new Error("Puoi eliminare solo i tuoi commenti");
  await prisma.comment.deleteMany({ where: { OR: [{ id: c.id }, { parentId: c.id }] } });
  return { ok: true };
};

const update_comment: Handler = async (a, u) => {
  const page = await readablePage(a.page_id, u);
  const c = await prisma.comment.findUnique({ where: { id: String(a.comment_id) } });
  if (!c || c.pageId !== page.id) throw new Error("Commento non trovato");
  if (c.userId !== u.id) throw new Error("Puoi modificare solo i tuoi commenti");
  const body = String(a.body ?? "");
  if (!body.trim()) throw new Error("Commento vuoto");
  if (body.length > 10000) throw new Error("Commento troppo lungo");
  const up = await prisma.comment.update({ where: { id: c.id }, data: { body } });
  return { id: up.id, body: up.body };
};

// ---------- workspace, membri e inviti ----------
const create_workspace: Handler = async (a, u) => {
  const ws = await createWorkspace(u, String(a.name ?? ""), { withTasks: a.with_tasks !== false });
  return { id: ws.id, name: ws.name, slug: ws.slug, role: ws.role, task_database_id: ws.taskDatabaseId };
};

const update_workspace: Handler = async (a, u) => {
  const ws = await resolveWorkspace(a.workspace_id, u.id);
  return renameWorkspace(ws.id, u, String(a.name ?? ""));
};

const list_members: Handler = async (a, u) => {
  const ws = await resolveWorkspace(a.workspace_id, u.id);
  const r = await listMembers(ws.id, u.id);
  return {
    my_role: r.myRole,
    max_members: r.maxMembers,
    members: r.members.map((m) => ({ id: m.id, name: m.name, email: m.email, role: m.role })),
    invitations: r.invitations.map((i) => ({ id: i.id, email: i.email, role: i.role, expires_at: i.expiresAt })),
  };
};

const invite_member: Handler = async (a, u, base) => {
  const ws = await resolveWorkspace(a.workspace_id, u.id);
  const r = await createInvitation(ws.id, u, { email: String(a.email ?? ""), role: a.role }, base || process.env.APP_URL || "");
  return { id: r.id, email: r.email, role: r.role, expires_at: r.expiresAt, url: r.url, email_sent: r.emailSent, ...(r.emailError ? { email_error: r.emailError } : {}) };
};

const update_member_role: Handler = async (a, u) => {
  const ws = await resolveWorkspace(a.workspace_id, u.id);
  await setMemberRole(ws.id, u.id, String(a.user_id ?? ""), a.role);
  return { ok: true };
};

const remove_member: Handler = async (a, u) => {
  const ws = await resolveWorkspace(a.workspace_id, u.id);
  await removeMember(ws.id, u.id, String(a.user_id ?? ""));
  return { ok: true };
};

const revoke_invitation: Handler = async (a, u) => {
  const ws = await resolveWorkspace(a.workspace_id, u.id);
  await revokeInvitation(ws.id, u.id, String(a.invitation_id ?? ""));
  return { ok: true };
};

// ---------- versioni ----------
const list_versions: Handler = async (a, u) => {
  const page = await readablePage(a.page_id, u);
  const rows = await prisma.pageVersion.findMany({ where: { pageId: page.id }, include: { user: { select: { name: true } } }, orderBy: { createdAt: "desc" }, take: 50 });
  return rows.map((v) => ({ id: v.id, version_number: v.versionNumber, saved_by: v.user.name, created_at: v.createdAt }));
};

const get_version: Handler = async (a, u) => {
  const page = await readablePage(a.page_id, u);
  const v = await prisma.pageVersion.findUnique({ where: { id: String(a.version_id) } });
  if (!v || v.pageId !== page.id) throw new Error("Versione non trovata");
  return { id: v.id, version_number: v.versionNumber, created_at: v.createdAt, markdown: blocksToMarkdown(parseJson(v.contentSnapshot, [])) };
};

const restore_version: Handler = async (a, u) => {
  const page = await writablePage(a.page_id, u);
  const r = await restoreVersion(page.id, String(a.version_id), u.id);
  return { ok: true, version: r.version };
};

// ---------- condivisione e permessi ----------
const get_permissions: Handler = async (a, u, base) => {
  const page = await readablePage(a.page_id, u);
  const perms = await prisma.pagePermission.findMany({ where: { pageId: page.id }, include: { user: { select: { name: true, email: true } } } });
  const access = await pageAccess(page.id, u);
  return {
    visibility: page.visibility,
    can_write: access.write,
    shared_with: perms.map((p) => ({ name: p.user.name, email: p.user.email, access_level: p.accessLevel })),
    public_url: access.write && page.publicToken ? `${base}/p/${page.publicToken}` : null,
  };
};

const share_page: Handler = async (a, u) => {
  const page = await writablePage(a.page_id, u);
  if (!a.email) throw new Error("email richiesta");
  const r = await sharePage(page.id, String(a.email), a.access_level);
  return { ok: true, shared_with: r.name, access_level: r.accessLevel, visibility: "RESTRICTED" };
};

const unshare_page: Handler = async (a, u) => {
  const page = await writablePage(a.page_id, u);
  const target = await prisma.user.findUnique({ where: { email: String(a.email ?? "").trim().toLowerCase() } });
  if (!target) throw new Error("Utente non trovato");
  await unsharePage(page.id, target.id);
  const now = await prisma.page.findUniqueOrThrow({ where: { id: page.id }, select: { visibility: true } });
  return { ok: true, visibility: now.visibility };
};

const set_visibility: Handler = async (a, u) => {
  const page = await writablePage(a.page_id, u);
  if (!["PRIVATE", "RESTRICTED", "WORKSPACE"].includes(a.visibility)) throw new Error("visibility deve essere PRIVATE, RESTRICTED o WORKSPACE");
  await prisma.page.update({ where: { id: page.id }, data: { visibility: a.visibility } });
  return { ok: true, visibility: a.visibility };
};

const set_public_link: Handler = async (a, u, base) => {
  const page = await writablePage(a.page_id, u);
  if (a.enabled === false) {
    await prisma.page.update({ where: { id: page.id }, data: { publicToken: null } });
    return { ok: true, public_url: null };
  }
  const token = page.publicToken || randomBytes(16).toString("hex");
  if (!page.publicToken) await prisma.page.update({ where: { id: page.id }, data: { publicToken: token } });
  return { ok: true, public_url: `${base}/p/${token}` };
};

const get_backlinks: Handler = async (a, u, base) => {
  const page = await readablePage(a.page_id, u);
  const links = (await findBacklinks(page.id, u.id)) ?? [];
  return Promise.all(links.map(async (l) => ({ ...l, url: await pageUrl({ id: l.id, workspaceId: page.workspaceId }, base) })));
};

// ---------- blocchi sincronizzati ----------
async function syncedFor(id: unknown, userId: string, write: boolean) {
  const rec = await prisma.syncedBlock.findUnique({ where: { id: String(id) } });
  if (!rec) throw new Error("Blocco sincronizzato non trovato");
  const m = await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: rec.workspaceId, userId } } });
  if (!m || (write && m.role === "VIEWER")) throw new Error("Blocco sincronizzato non accessibile");
  return rec;
}

const create_synced_block: Handler = async (a, u) => {
  const ws = await resolveWorkspace(a.workspace_id, u.id);
  const m = await prisma.workspaceMember.findUniqueOrThrow({ where: { workspaceId_userId: { workspaceId: ws.id, userId: u.id } } });
  if (m.role === "VIEWER") throw new Error("Sola lettura");
  const { blocks, warnings } = await mdToBlocks(a.markdown_content, { workspaceId: ws.id, userId: u.id });
  const rec = await prisma.syncedBlock.create({ data: { workspaceId: ws.id, content: JSON.stringify(blocks), createdBy: u.id } });
  return { id: rec.id, version: rec.version, ...(warnings.length ? { warnings } : {}) };
};

const get_synced_block: Handler = async (a, u) => {
  const rec = await syncedFor(a.synced_block_id, u.id, false);
  return { id: rec.id, version: rec.version, markdown: blocksToMarkdown(parseJson(rec.content, [])) };
};

const update_synced_block: Handler = async (a, u) => {
  const rec = await syncedFor(a.synced_block_id, u.id, true);
  const { blocks, warnings } = await mdToBlocks(a.markdown_content, { workspaceId: rec.workspaceId, userId: u.id });
  const json = JSON.stringify(blocks);
  if (json.length > 1_000_000) throw new Error("Contenuto troppo grande");
  const up = await prisma.syncedBlock.update({ where: { id: rec.id }, data: { content: json, version: { increment: 1 } } });
  return { id: up.id, version: up.version, message: "Tutte le pagine che usano il blocco lo vedono aggiornato.", ...(warnings.length ? { warnings } : {}) };
};

// ---------- file ----------
const upload_file: Handler = async (a, u, base) => {
  const page = await writablePage(a.page_id, u);
  if (typeof a.data_base64 !== "string" || !a.data_base64) throw new Error("data_base64 richiesto");
  const data = Buffer.from(a.data_base64.replace(/^data:[^,]*,/, ""), "base64");
  if (data.length === 0) throw new Error("File vuoto o base64 non valido");
  if (data.length > MAX_FILE_BYTES) throw new Error("File troppo grande (max 4 MB)");
  const rec = await prisma.fileBlob.create({
    data: { pageId: page.id, name: String(a.name || "file").slice(0, 200), mime: String(a.mime || "application/octet-stream"), size: data.length, data, createdBy: u.id },
    select: { id: true, name: true, mime: true, size: true },
  });
  const url = `/api/files/${rec.id}`;
  let appended = false;
  if (a.append_to_page) {
    const isImg = rec.mime.startsWith("image/");
    const md = isImg ? `![${rec.name}](${url})` : `[${rec.name}](${url})`;
    const cur = await prisma.page.findUniqueOrThrow({ where: { id: page.id } });
    const content = JSON.stringify([...parseJson<unknown[]>(cur.content, []), ...markdownToBlocks(md)]);
    await updatePageLocked(page.id, { content }, cur.version);
    appended = true;
  }
  return { ...rec, url, full_url: `${base}${url}`, appended_to_page: appended };
};

export const EXTRA_HANDLERS: Record<string, Handler> = {
  add_column, update_column, delete_column,
  delete_page, list_trash, restore_page, purge_page,
  move_page, reorder_pages,
  get_database_views, set_database_views, query_database,
  get_home, set_home, query_home,
  list_comments, add_comment, resolve_comment, delete_comment, update_comment,
  create_workspace, update_workspace, list_members, invite_member, update_member_role, remove_member, revoke_invitation,
  list_versions, get_version, restore_version,
  get_permissions, share_page, unshare_page, set_visibility, set_public_link, get_backlinks,
  create_synced_block, get_synced_block, update_synced_block,
  upload_file,
};

const DB = { ...ID, description: "ID del database" };
const PAGE = { ...ID, description: "ID della pagina" };
const COL = { type: "string", description: "Nome della colonna" } as const;

export const EXTRA_DEFS = [
  {
    name: "add_column",
    description: `Aggiunge una colonna a un database. Tipi: ${COLUMN_TYPES.join(", ")}. Per select/multiselect/status passa 'options'.`,
    inputSchema: {
      type: "object",
      properties: {
        database_id: DB, name: { type: "string" }, type: { type: "string", enum: COLUMN_TYPES },
        options: { type: "array", description: "Opzioni: etichette, oppure oggetti {label, color, group}. color: #rrggbb o un colore di Notion (gray, brown, orange, yellow, green, blue, purple, pink, red). group solo per status: todo, in_progress, done.", items: { anyOf: [{ type: "string" }, { type: "object", properties: { label: { type: "string" }, color: { type: "string" }, group: { type: "string", enum: ["todo", "in_progress", "done"] } }, required: ["label"] }] } },
        formula: { type: "string", description: 'Solo per formula, es. prop("Prezzo") * prop("Quantità")' },
        relation_database_id: { type: "string", description: "Solo per relation: database collegato (anche lo stesso database, per sotto-elementi)" },
        two_way: { type: "boolean", description: "Solo per relation: bidirezionale, come in Notion. Crea nel database collegato la colonna reverse_name, che si aggiorna da sola." },
        reverse_name: { type: "string", description: "Nome della colonna inversa (con two_way), es. «Task padre» per «Sotto-task»" },
        prefix: { type: "string", description: "Solo per id: prefisso, es. TASK" },
      },
      required: ["database_id", "name", "type"],
    },
  },
  {
    name: "update_column",
    description:
      "Modifica una colonna (indicata per nome): rinomina, cambia tipo (i valori delle righe vengono convertiti), sostituisce le opzioni, rinomina opzioni (option_renames: {\"vecchia\":\"nuova\"}, migra i valori), formula, prefisso. Aggiorna anche formule e viste che la citano.",
    inputSchema: {
      type: "object",
      properties: {
        database_id: DB, column: COL, name: { type: "string", description: "Nuovo nome" }, type: { type: "string", enum: COLUMN_TYPES },
        options: { type: "array", description: "Elenco completo delle opzioni: etichette, oppure oggetti {label, color, group}. color: #rrggbb o un colore di Notion (gray, brown, orange, yellow, green, blue, purple, pink, red). group solo per status: todo, in_progress, done.", items: { anyOf: [{ type: "string" }, { type: "object", properties: { label: { type: "string" }, color: { type: "string" }, group: { type: "string", enum: ["todo", "in_progress", "done"] } }, required: ["label"] }] } },
        option_renames: { type: "object", additionalProperties: { type: "string" } },
        formula: { type: "string" }, prefix: { type: ["string", "null"] }, relation_database_id: { type: ["string", "null"] },
        two_way: { type: "boolean", description: "Rende bidirezionale una relazione esistente (serve reverse_name): crea la colonna inversa e la riempie." },
        reverse_name: { type: "string" },
      },
      required: ["database_id", "column"],
    },
  },
  {
    name: "delete_column",
    description: "Elimina una colonna con tutti i suoi valori nelle righe e i riferimenti nelle viste. Irreversibile: i dati della colonna si perdono.",
    inputSchema: { type: "object", properties: { database_id: DB, column: COL }, required: ["database_id", "column"] },
  },
  {
    name: "delete_page",
    description: "Sposta una pagina (o riga, o database) con le sue sottopagine nel cestino. Reversibile con restore_page.",
    inputSchema: { type: "object", properties: { page_id: PAGE }, required: ["page_id"] },
  },
  {
    name: "list_trash",
    description: "Elenca le tue pagine nel cestino del workspace.",
    inputSchema: { type: "object", properties: { workspace_id: WS } },
  },
  {
    name: "restore_page",
    description: "Ripristina dal cestino una tua pagina e le sottopagine eliminate insieme a lei.",
    inputSchema: { type: "object", properties: { page_id: PAGE }, required: ["page_id"] },
  },
  {
    name: "purge_page",
    description: "Elimina DEFINITIVAMENTE una tua pagina già nel cestino. Irreversibile: chiedi conferma all'utente prima di usarlo.",
    inputSchema: { type: "object", properties: { page_id: PAGE }, required: ["page_id"] },
  },
  {
    name: "move_page",
    description: "Sposta una pagina sotto un altro genitore (parent_id; null = radice) e/o nella posizione voluta (before_id = la mette prima di quella sorella; senza before_id va in fondo). Senza parent_id resta nello stesso genitore. Con workspace_id di un altro workspace sposta la pagina con tutte le sottopagine (e le righe, se è un database) in quel workspace, sotto parent_id o alla radice; avvisa se restano relazioni verso il vecchio workspace.",
    inputSchema: {
      type: "object",
      properties: { page_id: PAGE, parent_id: { type: ["string", "null"] }, before_id: { type: "string" }, workspace_id: { type: "string", description: "Workspace di destinazione (solo per spostare in un altro workspace)" } },
      required: ["page_id"],
    },
  },
  {
    name: "reorder_pages",
    description: "Imposta l'ordine di un elenco di pagine sotto un genitore (parent_id; null = radice). Le pagine di altri genitori vengono spostate lì.",
    inputSchema: {
      type: "object",
      properties: { parent_id: { type: ["string", "null"] }, ordered_ids: { type: "array", items: { type: "string" } } },
      required: ["ordered_ids"],
    },
  },
  {
    name: "query_database",
    description:
      "Cerca righe in un database con filtri e ordinamenti (come una vista di Notion), con paginazione. Restituisce i valori per nome di colonna, comprese formule e relazioni (con titolo). Puoi partire da una vista salvata (view = id o nome) e aggiungere filtri. Operatori: contains, not_contains, is, is_not, empty, not_empty; numeri gt, lt, gte, lte; date is, before, after (AAAA-MM-GG); checkbox checked, unchecked. Per il titolo usa la colonna «Titolo».",
    inputSchema: {
      type: "object",
      properties: {
        database_id: DB,
        view: { type: "string", description: "Vista salvata da usare (id o nome), facoltativa" },
        filters: { type: "array", description: "Filtri in AND", items: { type: "object", properties: { column: { type: "string" }, op: { type: "string" }, value: {} }, required: ["column", "op"] } },
        sorts: { type: "array", items: { type: "object", properties: { column: { type: "string" }, dir: { type: "string", enum: ["asc", "desc"] } }, required: ["column"] } },
        query: { type: "string", description: "Testo da cercare in titolo e valori" },
        limit: { type: "integer", description: "Default 100, max 500" },
        offset: { type: "integer" },
      },
      required: ["database_id"],
    },
  },
  {
    name: "get_home",
    description:
      "Home personale: la vista che unisce i database «Task» di TUTTI i workspace di cui sei membro (o quelli scelti con set_home). Restituisce i database di origine, le colonne unite per nome (con la colonna calcolata «Workspace») e le viste salvate. Le righe restano nei loro database: per modificarle usa update_page sulla riga, per crearle create_page nel database del workspace giusto.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "query_home",
    description:
      "Cerca righe nella Home personale (Task di tutti i workspace) con filtri e ordinamenti come query_database; si può filtrare anche per «Workspace». Ogni riga riporta database_id e workspace di origine.",
    inputSchema: {
      type: "object",
      properties: {
        view: { type: "string", description: "Vista della Home da usare (id o nome), facoltativa" },
        filters: { type: "array", items: { type: "object", properties: { column: { type: "string" }, op: { type: "string" }, value: {} }, required: ["column", "op"] } },
        sorts: { type: "array", items: { type: "object", properties: { column: { type: "string" }, dir: { type: "string", enum: ["asc", "desc"] } }, required: ["column"] } },
        query: { type: "string" },
        limit: { type: "integer", description: "Default 100, max 500" },
        offset: { type: "integer" },
      },
    },
  },
  {
    name: "set_home",
    description:
      "Configura la Home personale. sources: elenco di id di database da unire (null = automatico, cioè i database chiamati «Task» di ogni workspace). views: TUTTE le viste della Home, nella forma di set_database_views (colonne per nome, compresa «Workspace»).",
    inputSchema: {
      type: "object",
      properties: {
        sources: { type: ["array", "null"], items: { type: "string" } },
        views: { type: "array", items: { type: "object" } },
      },
    },
  },
  {
    name: "get_database_views",
    description: "Legge le viste salvate di un database (tabella, board, lista, galleria, calendario, timeline) con filtri, ordinamenti, raggruppamenti.",
    inputSchema: { type: "object", properties: { database_id: DB }, required: ["database_id"] },
  },
  {
    name: "set_database_views",
    description:
      "Sostituisce TUTTE le viste di un database: leggi prima con get_database_views, modifica e rimanda l'elenco completo. Ogni vista: {id, name, type: table|board|list|gallery|calendar|timeline|chart, filters:[{id,col,op,value}], sorts:[{name,dir}], groupBy, hidden:[idColonna], dateBy, calcs, openIn, wrap}. Nei filtri e nei gruppi le colonne sono per nome.",
    inputSchema: {
      type: "object",
      properties: { database_id: DB, views: { type: "array", items: { type: "object" } }, expected_version: { type: "integer" } },
      required: ["database_id", "views"],
    },
  },
  {
    name: "list_comments",
    description: "Elenca i commenti di una pagina (thread: le risposte hanno parent_id).",
    inputSchema: { type: "object", properties: { page_id: PAGE }, required: ["page_id"] },
  },
  {
    name: "add_comment",
    description: "Aggiunge un commento a una pagina, o una risposta (parent_id). @Nome notifica i membri del workspace. Opzionali block_id e quote per commentare un blocco o un testo.",
    inputSchema: {
      type: "object",
      properties: { page_id: PAGE, body: { type: "string" }, parent_id: { type: "string" }, block_id: { type: "string" }, quote: { type: "string" } },
      required: ["page_id", "body"],
    },
  },
  {
    name: "update_comment",
    description: "Modifica il testo di un tuo commento.",
    inputSchema: { type: "object", properties: { page_id: PAGE, comment_id: ID, body: { type: "string" } }, required: ["page_id", "comment_id", "body"] },
  },
  {
    name: "create_workspace",
    description: "Crea un nuovo workspace di cui sei proprietario. Nasce con il database «Task» (Stato, Priorità, Scadenza, Sezione, Assignee, Pianificato, Questa settimana?, Sotto-task ↔ Task padre) e le viste Tabella, Board e Calendario; with_tasks:false lo crea vuoto.",
    inputSchema: { type: "object", properties: { name: { type: "string" }, with_tasks: { type: "boolean" } }, required: ["name"] },
  },
  {
    name: "update_workspace",
    description: "Rinomina un workspace (proprietario o admin).",
    inputSchema: { type: "object", properties: { workspace_id: ID, name: { type: "string" } }, required: ["workspace_id", "name"] },
  },
  {
    name: "list_members",
    description: "Membri del workspace con ruolo (OWNER, ADMIN, EDITOR, VIEWER) e, se sei proprietario o admin, gli inviti in attesa. Gli id servono per le colonne Utente e per le menzioni.",
    inputSchema: { type: "object", properties: { workspace_id: WS } },
  },
  {
    name: "invite_member",
    description: "Invita una persona per email nel workspace (proprietario/admin) con ruolo ADMIN, EDITOR (predefinito) o VIEWER. Restituisce il link d'invito (valido 7 giorni) e se l'email è partita. Rende visibili le pagine del workspace a un'altra persona: chiedi conferma all'utente prima.",
    inputSchema: { type: "object", properties: { workspace_id: WS, email: { type: "string" }, role: { type: "string", enum: ["ADMIN", "EDITOR", "VIEWER"] } }, required: ["email"] },
  },
  {
    name: "update_member_role",
    description: "Cambia il ruolo di un membro (ADMIN, EDITOR, VIEWER). Solo proprietario e admin.",
    inputSchema: { type: "object", properties: { workspace_id: WS, user_id: ID, role: { type: "string", enum: ["ADMIN", "EDITOR", "VIEWER"] } }, required: ["user_id", "role"] },
  },
  {
    name: "remove_member",
    description: "Toglie un membro dal workspace (o te stesso, per uscire). Toglie anche le sue condivisioni sulle pagine del workspace. Chiedi conferma all'utente prima.",
    inputSchema: { type: "object", properties: { workspace_id: WS, user_id: ID }, required: ["user_id"] },
  },
  {
    name: "revoke_invitation",
    description: "Revoca un invito in attesa (id da list_members).",
    inputSchema: { type: "object", properties: { workspace_id: WS, invitation_id: ID }, required: ["invitation_id"] },
  },
  {
    name: "resolve_comment",
    description: "Risolve (o riapre con resolved:false) un thread di commenti.",
    inputSchema: { type: "object", properties: { page_id: PAGE, comment_id: ID, resolved: { type: "boolean" } }, required: ["page_id", "comment_id"] },
  },
  {
    name: "delete_comment",
    description: "Elimina un tuo commento (con le risposte se è la radice del thread).",
    inputSchema: { type: "object", properties: { page_id: PAGE, comment_id: ID }, required: ["page_id", "comment_id"] },
  },
  {
    name: "list_versions",
    description: "Cronologia delle versioni di una pagina (ultime 50).",
    inputSchema: { type: "object", properties: { page_id: PAGE }, required: ["page_id"] },
  },
  {
    name: "get_version",
    description: "Legge il contenuto (Markdown) di una versione della cronologia.",
    inputSchema: { type: "object", properties: { page_id: PAGE, version_id: ID }, required: ["page_id", "version_id"] },
  },
  {
    name: "restore_version",
    description: "Ripristina il contenuto di una versione precedente (la versione attuale resta in cronologia).",
    inputSchema: { type: "object", properties: { page_id: PAGE, version_id: ID }, required: ["page_id", "version_id"] },
  },
  {
    name: "get_permissions",
    description: "Mostra visibilità, persone con cui la pagina è condivisa e link pubblico (se hai il permesso di scrittura).",
    inputSchema: { type: "object", properties: { page_id: PAGE }, required: ["page_id"] },
  },
  {
    name: "share_page",
    description: "Condivide una pagina con un membro del workspace (per email). La pagina diventa RESTRICTED: la vedono solo gli invitati. access_level: EDITOR (default) o VIEWER.",
    inputSchema: {
      type: "object",
      properties: { page_id: PAGE, email: { type: "string" }, access_level: { type: "string", enum: ["EDITOR", "VIEWER"] } },
      required: ["page_id", "email"],
    },
  },
  {
    name: "unshare_page",
    description: "Revoca l'accesso di una persona (per email). Senza più invitati la pagina torna PRIVATE.",
    inputSchema: { type: "object", properties: { page_id: PAGE, email: { type: "string" } }, required: ["page_id", "email"] },
  },
  {
    name: "set_visibility",
    description: "Imposta la visibilità: PRIVATE (solo creatore), RESTRICTED (solo invitati), WORKSPACE (tutti i membri). Passare a WORKSPACE rende la pagina visibile a tutto il team: chiedi conferma.",
    inputSchema: { type: "object", properties: { page_id: PAGE, visibility: { type: "string", enum: ["PRIVATE", "RESTRICTED", "WORKSPACE"] } }, required: ["page_id", "visibility"] },
  },
  {
    name: "set_public_link",
    description: "Crea (enabled:true, default) o revoca (enabled:false) il link pubblico di sola lettura di una pagina. Chiunque abbia il link la legge: chiedi conferma.",
    inputSchema: { type: "object", properties: { page_id: PAGE, enabled: { type: "boolean" } }, required: ["page_id"] },
  },
  {
    name: "get_backlinks",
    description: "Pagine visibili che contengono un link a questa pagina.",
    inputSchema: { type: "object", properties: { page_id: PAGE }, required: ["page_id"] },
  },
  {
    name: "create_synced_block",
    description: "Crea un blocco sincronizzato (contenuto condiviso tra più pagine) dal Markdown. Restituisce l'id da usare nel blocco «sincronizzato» dell'editor.",
    inputSchema: { type: "object", properties: { workspace_id: WS, markdown_content: { type: "string" } } },
  },
  {
    name: "get_synced_block",
    description: "Legge il contenuto (Markdown) di un blocco sincronizzato.",
    inputSchema: { type: "object", properties: { synced_block_id: ID }, required: ["synced_block_id"] },
  },
  {
    name: "update_synced_block",
    description: "Sostituisce il contenuto di un blocco sincronizzato: tutte le pagine che lo usano lo vedono aggiornato.",
    inputSchema: { type: "object", properties: { synced_block_id: ID, markdown_content: { type: "string" } }, required: ["synced_block_id", "markdown_content"] },
  },
  {
    name: "upload_file",
    description: "Carica un file (max 4 MB, in base64) su una pagina; restituisce l'URL. Con append_to_page:true lo inserisce in fondo alla pagina (immagine o link).",
    inputSchema: {
      type: "object",
      properties: { page_id: PAGE, name: { type: "string" }, mime: { type: "string" }, data_base64: { type: "string" }, append_to_page: { type: "boolean" } },
      required: ["page_id", "name", "data_base64"],
    },
  },
];
