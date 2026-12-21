import { prisma } from "./db";
import { plainText } from "./plain-text";
import { HttpError } from "./http";
import { canEditWorkspace, getRole } from "./members";
import { canWriteMany, canWritePage, filterVisiblePages, hiddenByAncestors } from "./perm";
import { planOrder } from "./order";

/**
 * Servizio condiviso tra REST (`/api/*`) e MCP: tutte le operazioni che devono
 * comportarsi allo stesso modo (cestino ricorsivo, blocco ottimistico atomico).
 */

/** Tolleranza (ms) per considerare "archiviate insieme" due pagine (dati vecchi: timestamp separati). */
const SAME_TRASH_MS = 1000;

export class ConflictError extends Error {
  constructor(public currentVersion: number, public current?: { content: string | null; title: string }) {
    super(`Conflitto di versione: la pagina è ora alla versione ${currentVersion}`);
  }
}

/** Archivia la pagina e TUTTI i discendenti non ancora archiviati, con lo stesso `archivedAt`. */
export async function archiveTree(id: string, at = new Date()) {
  await prisma.$executeRaw`
    WITH RECURSIVE t AS (
      SELECT id FROM pages WHERE id = ${id}
      UNION
      SELECT p.id FROM pages p JOIN t ON p."parentId" = t.id
    )
    UPDATE pages SET "isArchived" = true, "archivedAt" = ${at}
    WHERE id IN (SELECT id FROM t) AND "isArchived" = false`;
}

/**
 * Ripristina la pagina e i discendenti archiviati insieme a lei (stesso `archivedAt`).
 * Se il genitore è ancora nel cestino (o non esiste più) la pagina torna alla radice.
 */
export async function restoreTree(id: string) {
  const page = await prisma.page.findUnique({ where: { id }, select: { archivedAt: true, parentId: true, isArchived: true } });
  if (!page || !page.isArchived) return;
  const ts = page.archivedAt ?? new Date(0);
  const parent = page.parentId
    ? await prisma.page.findUnique({ where: { id: page.parentId }, select: { isArchived: true } })
    : null;
  const detach = page.parentId && (!parent || parent.isArchived);
  await prisma.$executeRaw`
    WITH RECURSIVE t AS (
      SELECT id FROM pages WHERE id = ${id}
      UNION
      SELECT p.id FROM pages p JOIN t ON p."parentId" = t.id
      WHERE p."isArchived" AND abs(extract(epoch FROM (p."archivedAt" - ${ts}::timestamp)) * 1000) <= ${SAME_TRASH_MS}
    )
    UPDATE pages SET "isArchived" = false, "archivedAt" = NULL WHERE id IN (SELECT id FROM t)`;
  if (detach) await prisma.page.update({ where: { id }, data: { parentId: null } });
}

/** Radici del cestino: pagine archiviate il cui genitore non è stato archiviato con loro. */
export async function trashRoots(workspaceId: string, userId: string) {
  return prisma.$queryRaw<{ id: string; title: string; icon: string | null; archivedAt: Date }[]>`
    SELECT p.id, p.title, p.icon, p."archivedAt"
    FROM pages p LEFT JOIN pages par ON par.id = p."parentId"
    WHERE p."workspaceId" = ${workspaceId} AND p."isArchived" AND p."createdBy" = ${userId}
      AND (par.id IS NULL OR NOT par."isArchived"
           OR abs(extract(epoch FROM (par."archivedAt" - p."archivedAt")) * 1000) > ${SAME_TRASH_MS})
    ORDER BY p."archivedAt" DESC`;
}

/**
 * Aggiornamento con blocco ottimistico ATOMICO: se `expectedVersion` è dato, la riga viene
 * modificata solo se la versione è ancora quella; altrimenti lancia ConflictError.
 */
export async function updatePageLocked(id: string, data: Record<string, unknown>, expectedVersion?: number | null) {
  const where = expectedVersion === undefined || expectedVersion === null ? { id } : { id, version: expectedVersion };
  const { count } = await prisma.page.updateMany({
    where,
    data: { ...data, ...(typeof data.content === "string" ? { plainText: plainText(data.content) } : {}), version: { increment: 1 }, updatedAt: new Date() } as never,
  });
  if (count === 0) {
    const cur = await prisma.page.findUnique({ where: { id }, select: { version: true, content: true, title: true } });
    if (!cur) throw new Error("Pagina non trovata");
    throw new ConflictError(cur.version, { content: cur.content, title: cur.title });
  }
  return prisma.page.findUniqueOrThrow({ where: { id } });
}

/**
 * Snapshot della cronologia. Con `coalesceMs` aggiorna l'ultimo snapshot se recente
 * (autosalvataggio dell'editor); senza, ne crea uno nuovo quando il contenuto cambia.
 */
export async function snapshotVersion(pageId: string, content: string, properties: string | null, userId: string, coalesceMs = 0) {
  const last = await prisma.pageVersion.findFirst({ where: { pageId }, orderBy: { createdAt: "desc" } });
  if (last && last.contentSnapshot === content) return;
  if (last && coalesceMs > 0 && Date.now() - last.createdAt.getTime() <= coalesceMs) {
    await prisma.pageVersion.update({ where: { id: last.id }, data: { contentSnapshot: content, propertiesSnapshot: properties } });
    return;
  }
  await prisma.pageVersion.create({
    data: { pageId, contentSnapshot: content, propertiesSnapshot: properties, versionNumber: (await nextVersionNumber(pageId)), savedBy: userId },
  });
  await pruneVersions(pageId);
}

/** Numero progressivo della prossima versione (massimo + 1, così resta unico anche dopo la potatura). */
export async function nextVersionNumber(pageId: string): Promise<number> {
  const r = await prisma.pageVersion.aggregate({ where: { pageId }, _max: { versionNumber: true } });
  return (r._max.versionNumber ?? 0) + 1;
}

const KEEP_RECENT_VERSIONS = 50;

/** Cronologia limitata: le ultime 50 versioni più l'ultima di ogni giorno più vecchio. */
export async function pruneVersions(pageId: string) {
  await prisma.$executeRaw`
    DELETE FROM page_versions
    WHERE "pageId" = ${pageId}
      AND id NOT IN (SELECT id FROM page_versions WHERE "pageId" = ${pageId} ORDER BY "createdAt" DESC LIMIT ${KEEP_RECENT_VERSIONS})
      AND id NOT IN (
        SELECT DISTINCT ON (date_trunc('day', "createdAt")) id FROM page_versions WHERE "pageId" = ${pageId}
        ORDER BY date_trunc('day', "createdAt"), "createdAt" DESC)`;
}

/** Prossimo ID riga di un database: contatore atomico (nessun duplicato con creazioni parallele). */
export async function nextRowId(databaseId: string): Promise<number> {
  const rows = await prisma.$queryRaw<{ rowCounter: number }[]>`
    UPDATE pages SET "rowCounter" = "rowCounter" + 1 WHERE id = ${databaseId} RETURNING "rowCounter"`;
  return rows[0].rowCounter;
}

/** Pagine visibili all'utente (stessa regola per REST e MCP). */
export async function visibleTo<T extends { id: string; visibility: string; createdBy: string }>(pages: T[], userId: string) {
  const permIds = new Set((await prisma.pagePermission.findMany({ where: { userId } })).map((p) => p.pageId));
  const own = filterVisiblePages(pages, userId, permIds);
  const hidden = await hiddenByAncestors(own.map((p) => p.id), userId);
  return hidden.size ? own.filter((p) => !hidden.has(p.id)) : own;
}

export type NewPage = {
  workspaceId: string;
  parentId?: string | null;
  createdBy: string;
  title?: string | null;
  icon?: string | null;
  isDatabase?: boolean;
  databaseSchema?: unknown;
  properties?: Record<string, unknown> | null;
  content?: unknown[];
  visibility?: string;
  /** se il padre è un database, valida/normalizza le proprietà (MCP) */
  normalizeProps?: (schema: unknown[], input: Record<string, unknown>) => Record<string, unknown>;
};

/** Crea una pagina / database / riga: unica implementazione per REST e MCP. */
export async function createPage(input: NewPage, user: { id: string }) {
  let parentIsDb = false;
  let rowProps: Record<string, unknown> | null = input.properties && typeof input.properties === "object" ? { ...input.properties } : null;
  if (input.parentId) {
    const parent = await prisma.page.findUnique({ where: { id: input.parentId } });
    if (!parent || parent.workspaceId !== input.workspaceId || parent.isArchived) throw new HttpError(400, "Pagina padre non valida");
    if (!(await canWritePage(parent.id, user))) throw new HttpError(403, "Accesso negato alla pagina padre");
    parentIsDb = parent.isDatabase;
    if (parentIsDb) {
      if (input.normalizeProps) rowProps = input.normalizeProps(parent.databaseSchema ? JSON.parse(parent.databaseSchema) : [], rowProps || {});
      rowProps = { ...(rowProps || {}), __id: await nextRowId(parent.id) };
    }
  } else if (!canEditWorkspace(await getRole(input.workspaceId, user.id))) {
    throw new HttpError(403, "Con il ruolo di lettore non puoi creare pagine");
  }
  return prisma.page.create({
    data: {
      workspaceId: input.workspaceId,
      parentId: input.parentId || null,
      createdBy: input.createdBy,
      title: input.title === undefined || input.title === null ? (parentIsDb ? "Nuova riga" : "Senza titolo") : String(input.title),
      icon: input.icon || (parentIsDb ? "📄" : null),
      isDatabase: !!input.isDatabase,
      // ogni colonna ha un id stabile: i valori delle righe sono salvati per id
      databaseSchema: Array.isArray(input.databaseSchema)
        ? JSON.stringify(
            (input.databaseSchema as Record<string, unknown>[]).map((c, i) => ({ ...c, id: typeof c.id === "string" && c.id ? c.id : `col_${Date.now().toString(36)}${i}` }))
          )
        : null,
      properties: rowProps ? JSON.stringify(rowProps) : null,
      content: JSON.stringify(input.content || []),
      plainText: plainText(JSON.stringify(input.content || [])),
      // Default: visibile a tutti i membri del workspace (le privatezze si scelgono a mano)
      visibility: input.visibility || "WORKSPACE",
    },
  });
}

/**
 * Imposta l'ordine dei fratelli sotto `parentId` e sposta lì le pagine che arrivano da un altro genitore.
 * Non incrementa `version`: l'editor aperto non va in conflitto per un riordino. Usata da REST e MCP.
 */
export async function reorderPages(user: { id: string }, parentId: string | null, orderedIds: string[]) {
  if (orderedIds.length === 0) throw new HttpError(400, "orderedIds richiesto");
  if (new Set(orderedIds).size !== orderedIds.length) throw new HttpError(400, "orderedIds contiene duplicati");
  const pages = await prisma.page.findMany({ where: { id: { in: orderedIds } }, select: { id: true, workspaceId: true, parentId: true, isArchived: true } });
  if (pages.length !== orderedIds.length) throw new HttpError(404, "Pagina non trovata");
  const wsId = pages[0].workspaceId;
  if (pages.some((p) => p.workspaceId !== wsId || p.isArchived)) throw new HttpError(400, "Pagine non valide");

  if (parentId) {
    const parent = await prisma.page.findUnique({ where: { id: parentId }, select: { workspaceId: true, isArchived: true } });
    if (!parent || parent.workspaceId !== wsId || parent.isArchived) throw new HttpError(400, "Destinazione non valida");
    if (!(await canWritePage(parentId, user))) throw new HttpError(403, "Accesso negato alla destinazione");
    // niente cicli: il nuovo genitore non può stare sotto una delle pagine spostate
    const moved = new Set(pages.filter((p) => p.parentId !== parentId).map((p) => p.id));
    let cursor: string | null = parentId;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      if (moved.has(cursor)) throw new HttpError(400, "Non puoi spostare una pagina dentro una sua sottopagina");
      seen.add(cursor);
      const row: { parentId: string | null } | null = await prisma.page.findUnique({ where: { id: cursor }, select: { parentId: true } });
      cursor = row?.parentId ?? null;
    }
  } else {
    const member = await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: wsId, userId: user.id } } });
    if (!member) throw new HttpError(403, "Workspace non accessibile");
  }

  // Ordinamento frazionario: si aggiornano solo le pagine che cambiano posto (di solito una).
  const cur = new Map<string, number | undefined>();
  const siblings = await prisma.page.findMany({ where: { id: { in: orderedIds }, parentId }, select: { id: true, sortOrder: true } });
  for (const sRow of siblings) cur.set(sRow.id, sRow.sortOrder);
  const plan = planOrder(orderedIds, cur);
  const moving = pages.filter((p) => (p.parentId ?? null) !== parentId).map((p) => p.id);
  const ids = new Set([...plan.keys(), ...moving]);
  // serve il permesso di scrittura solo sulle pagine che cambiano davvero
  if (!(await canWriteMany([...ids], user))) throw new HttpError(403, "Accesso negato");
  await prisma.$transaction(
    [...ids].map((id) =>
      prisma.page.update({ where: { id }, data: { parentId, ...(plan.has(id) ? { sortOrder: plan.get(id) } : {}) }, select: { id: true } })
    )
  );
  return { updated: ids.size };
}

/** Ripristina il contenuto di una versione della cronologia (e ne registra una nuova). */
export async function restoreVersion(pageId: string, versionId: string, userId: string) {
  const snapshot = await prisma.pageVersion.findUnique({ where: { id: versionId } });
  if (!snapshot || snapshot.pageId !== pageId) throw new HttpError(404, "Versione non trovata");
  const page = await prisma.page.update({
    where: { id: pageId },
    data: { content: snapshot.contentSnapshot, plainText: plainText(snapshot.contentSnapshot), properties: snapshot.propertiesSnapshot, version: { increment: 1 } },
  });
  const versionNumber = await nextVersionNumber(pageId);
  await prisma.pageVersion.create({
    data: { pageId, contentSnapshot: snapshot.contentSnapshot, propertiesSnapshot: snapshot.propertiesSnapshot, versionNumber, savedBy: userId },
  });
  await pruneVersions(pageId);
  return { version: page.version };
}
