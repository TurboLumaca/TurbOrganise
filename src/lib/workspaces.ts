import { prisma } from "./db";
import { HttpError } from "./http";
import { canWritePage } from "./perm";
import { createPage } from "./pages";
import { NAMED_COLORS } from "./db-rows";
import { canEditWorkspace, canManage, getRole } from "./members";
import type { Col } from "./db-schema";

/**
 * Workspace: creazione (con il database Task già pronto), rinomina, spostamento di pagine da un workspace all'altro.
 * Usato da REST e MCP.
 */

const c = (name: keyof typeof NAMED_COLORS) => NAMED_COLORS[name];

/** Colonne del database Task di ogni nuovo workspace (come il Task di Notion, senza Area e Luogo). */
export function taskTemplate(): Col[] {
  return [
    {
      id: "col_stato", name: "Stato", type: "status",
      options: [
        { label: "si fa dopo", color: c("gray"), group: "todo" },
        { label: "To do", color: c("red"), group: "todo" },
        { label: "In progress", color: c("blue"), group: "in_progress" },
        { label: "Mario", color: c("blue"), group: "in_progress" },
        { label: "Done", color: c("green"), group: "done" },
      ],
    },
    { id: "col_priorita", name: "Priorità", type: "select", options: [{ label: "Alta", color: c("red") }, { label: "Media", color: c("yellow") }, { label: "Bassa", color: c("green") }] },
    { id: "col_scadenza", name: "Scadenza", type: "date" },
    { id: "col_sezione", name: "Sezione", type: "select", options: [] },
    { id: "col_assignee", name: "Assignee", type: "user" },
    { id: "col_pianificato", name: "Pianificato", type: "select", options: [{ label: "NO", color: c("gray") }, { label: "SI", color: c("green") }] },
    { id: "col_settimana", name: "Questa settimana?", type: "select", options: [{ label: "NO", color: c("pink") }, { label: "SI", color: c("brown") }] },
  ];
}

export const TASK_VIEWS = [
  { id: "v_tabella", name: "Tabella", type: "table" },
  { id: "v_board", name: "Board", type: "board", groupBy: "Stato" },
  { id: "v_calendario", name: "Calendario", type: "calendar", dateBy: "Scadenza" },
];

/** Database «Task» con Sotto-task ↔ Task padre (relazione bidirezionale sullo stesso database). */
export async function createTaskDatabase(workspaceId: string, user: { id: string }) {
  const db = await createPage({ workspaceId, createdBy: user.id, title: "Task", icon: "✅", isDatabase: true, databaseSchema: taskTemplate() }, user);
  const cols: Col[] = [
    ...taskTemplate(),
    { id: "col_sottotask", name: "Sotto-task", type: "relation", relationDbId: db.id, pairColId: "col_taskpadre" },
    { id: "col_taskpadre", name: "Task padre", type: "relation", relationDbId: db.id, pairColId: "col_sottotask" },
  ];
  await prisma.page.update({ where: { id: db.id }, data: { databaseSchema: JSON.stringify(cols), databaseViews: JSON.stringify(TASK_VIEWS) } });
  return db;
}

function slugOf(name: string) {
  return `${name.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 20) || "ws"}-${Math.random().toString(36).slice(2, 6)}`;
}

/** Nuovo workspace di cui l'utente è proprietario; di base nasce con il database Task. */
export async function createWorkspace(user: { id: string }, name: string, opts: { withTasks?: boolean } = {}) {
  const n = name.trim();
  if (!n) throw new HttpError(400, "Nome richiesto");
  if (n.length > 100) throw new HttpError(400, "Nome troppo lungo");
  const ws = await prisma.$transaction(async (tx) => {
    const w = await tx.workspace.create({ data: { name: n, slug: slugOf(n), ownerId: user.id } });
    await tx.workspaceMember.create({ data: { workspaceId: w.id, userId: user.id, role: "OWNER" } });
    return w;
  });
  const tasks = opts.withTasks === false ? null : await createTaskDatabase(ws.id, user);
  return { id: ws.id, name: ws.name, slug: ws.slug, role: "OWNER" as const, taskDatabaseId: tasks?.id ?? null };
}

export async function renameWorkspace(workspaceId: string, user: { id: string }, name: string) {
  const role = await getRole(workspaceId, user.id);
  if (!role) throw new HttpError(403, "Workspace non accessibile");
  if (!canManage(role)) throw new HttpError(403, "Solo proprietario e admin possono rinominare il workspace");
  const n = name.trim();
  if (!n || n.length > 100) throw new HttpError(400, "Nome non valido");
  const ws = await prisma.workspace.update({ where: { id: workspaceId }, data: { name: n } });
  return { id: ws.id, name: ws.name, slug: ws.slug };
}

/**
 * Sposta una pagina (con tutte le sottopagine, righe comprese) in un altro workspace, sotto `parentId` o alla radice.
 * Le condivisioni con persone che non sono membri del nuovo workspace vengono tolte.
 * Restituisce avvisi per i collegamenti che restano verso il vecchio workspace (relazioni, blocchi sincronizzati).
 */
export async function moveToWorkspace(pageId: string, targetWorkspaceId: string, parentId: string | null, user: { id: string }) {
  const page = await prisma.page.findUnique({ where: { id: pageId } });
  if (!page || page.isArchived) throw new HttpError(404, "Pagina non trovata");
  if (!(await canWritePage(pageId, user))) throw new HttpError(403, "Accesso negato");
  if (!canEditWorkspace(await getRole(targetWorkspaceId, user.id))) throw new HttpError(403, "Nel workspace di destinazione non puoi creare pagine");
  if (page.workspaceId === targetWorkspaceId) throw new HttpError(400, "La pagina è già in questo workspace: usa move_page senza workspace_id");

  // sottoalbero completo (anche le pagine nel cestino, che seguono la radice)
  const subtree: string[] = [pageId];
  for (let i = 0; i < subtree.length; i++) {
    const kids = await prisma.page.findMany({ where: { parentId: subtree[i] }, select: { id: true } });
    subtree.push(...kids.map((k) => k.id));
    if (subtree.length > 5000) throw new HttpError(400, "Troppe sottopagine da spostare in una volta");
  }
  const inTree = new Set(subtree);
  if (parentId) {
    if (inTree.has(parentId)) throw new HttpError(400, "Non puoi spostare una pagina dentro una sua sottopagina");
    const parent = await prisma.page.findUnique({ where: { id: parentId }, select: { workspaceId: true, isArchived: true } });
    if (!parent || parent.workspaceId !== targetWorkspaceId || parent.isArchived) throw new HttpError(400, "Pagina di destinazione non valida");
    if (!(await canWritePage(parentId, user))) throw new HttpError(403, "Accesso negato alla pagina di destinazione");
  }

  // collegamenti che restano verso il vecchio workspace
  const warnings: string[] = [];
  const pages = await prisma.page.findMany({ where: { id: { in: subtree } }, select: { id: true, title: true, isDatabase: true, databaseSchema: true, content: true } });
  for (const p of pages) {
    if (p.isDatabase && p.databaseSchema) {
      for (const col of JSON.parse(p.databaseSchema) as Col[]) {
        if (col.type === "relation" && col.relationDbId && !inTree.has(col.relationDbId)) {
          warnings.push(`«${p.title}»: la relazione «${col.name}» punta a un database rimasto nel vecchio workspace.`);
        }
      }
    }
    if (p.content && p.content.includes('"synced"')) warnings.push(`«${p.title}»: contiene blocchi sincronizzati del vecchio workspace.`);
  }
  const incoming = await prisma.page.findMany({
    where: { workspaceId: page.workspaceId, isDatabase: true, id: { notIn: subtree }, databaseSchema: { not: null } },
    select: { title: true, databaseSchema: true },
  });
  for (const d of incoming) {
    for (const col of JSON.parse(d.databaseSchema!) as Col[]) {
      if (col.type === "relation" && col.relationDbId && inTree.has(col.relationDbId)) {
        warnings.push(`Il database «${d.title}» (vecchio workspace) ha la relazione «${col.name}» verso un database spostato.`);
      }
    }
  }

  const members = await prisma.workspaceMember.findMany({ where: { workspaceId: targetWorkspaceId }, select: { userId: true } });
  const last = await prisma.page.findFirst({ where: { workspaceId: targetWorkspaceId, parentId }, orderBy: { sortOrder: "desc" }, select: { sortOrder: true } });
  await prisma.$transaction([
    prisma.page.updateMany({ where: { id: { in: subtree } }, data: { workspaceId: targetWorkspaceId } }),
    prisma.page.update({ where: { id: pageId }, data: { parentId, sortOrder: (last?.sortOrder ?? 0) + 1 } }),
    prisma.pagePermission.deleteMany({ where: { pageId: { in: subtree }, userId: { notIn: members.map((m) => m.userId) } } }),
  ]);
  return { moved: subtree.length, warnings };
}
