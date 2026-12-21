import { NextRequest, NextResponse } from "next/server";
import { syncTwoWay } from "@/lib/relations";
import { z } from "zod";
import { bodyOf, route } from "@/lib/http";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { duplicateName } from "@/lib/db-schema";
import { canWritePage, pageAccess } from "@/lib/perm";
import { ConflictError, archiveTree, snapshotVersion, updatePageLocked } from "@/lib/pages";
import { purgeOrphanFiles } from "@/lib/files";
import { mentionedUserIds, notify } from "@/lib/notify";

type Ctx = { params: Promise<{ id: string }> };

/** GET: pagina completa (contenuto, proprietà, schema DB se database) */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  const page = await prisma.page.findUnique({
    where: { id },
    include: {
      permissions: { include: { user: { select: { id: true, name: true, email: true } } } },
      children: { where: { isArchived: false }, select: { id: true, title: true, icon: true, isDatabase: true }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
      creator: { select: { id: true, name: true } },
      assignee: { select: { id: true, name: true } },
    },
  });
  if (!page) return NextResponse.json({ error: "Pagina non trovata" }, { status: 404 });
  const access = await pageAccess(id, user);
  if (!access.read) return NextResponse.json({ error: "Accesso negato" }, { status: 403 });
  const canWrite = access.write;
  const publicToken = canWrite ? page.publicToken : null;
  return NextResponse.json({
    id: page.id,
    workspaceId: page.workspaceId,
    parentId: page.parentId,
    title: page.title,
    icon: page.icon,
    isDatabase: page.isDatabase,
    databaseSchema: page.databaseSchema ? JSON.parse(page.databaseSchema) : null,
    properties: page.properties ? JSON.parse(page.properties) : null,
    content: page.content ? JSON.parse(page.content) : [],
    visibility: page.visibility,
    version: page.version,
    updatedAt: page.updatedAt,
    createdAt: page.createdAt,
    coverUrl: page.coverUrl,
    databaseViews: page.databaseViews ? JSON.parse(page.databaseViews) : null,
    creator: page.creator,
    assignee: page.assignee,
    subpages: page.children,
    permissions: page.permissions.map((p) => ({ userId: p.userId, name: p.user.name, email: p.user.email, accessLevel: p.accessLevel })),
    canWrite,
    publicToken,
  });
}

/** PATCH: aggiornamento con optimistic locking (version) — specifiche §3.2 */
const PatchBody = z.object({
  title: z.string().max(500).optional(),
  icon: z.string().max(100).nullish(),
  content: z.array(z.unknown()).optional(),
  properties: z.record(z.string(), z.unknown()).optional(),
  databaseSchema: z.array(z.record(z.string(), z.unknown())).optional(),
  databaseViews: z.union([z.array(z.unknown()), z.record(z.string(), z.unknown()), z.null()]).optional(),
  coverUrl: z.string().nullish(),
  visibility: z.string().optional(),
  assigneeId: z.string().nullish(),
  parentId: z.string().nullish(),
  expectedVersion: z.number().int().optional(),
  force: z.boolean().optional(),
  publicShare: z.boolean().optional(),
  contentAppend: z.array(z.unknown()).optional(),
  propertiesPatch: z.record(z.string(), z.unknown()).optional(),
});

export const PATCH = route(async (req: NextRequest, ctx: Ctx) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  const page = await prisma.page.findUnique({ where: { id } });
  if (!page) return NextResponse.json({ error: "Pagina non trovata" }, { status: 404 });
  if (!(await canWritePage(id, user))) return NextResponse.json({ error: "Accesso negato" }, { status: 403 });

  const body = await bodyOf(req, PatchBody);
  const { title, icon, content, properties, databaseSchema, databaseViews, coverUrl, visibility, assigneeId, parentId, expectedVersion, force } = body;

  if (parentId) {
    if (parentId === id) return NextResponse.json({ error: "Non puoi spostare una pagina dentro se stessa" }, { status: 400 });
    let cursor: string | null = parentId;
    const seen = new Set<string>();
    while (cursor) {
      if (cursor === id) return NextResponse.json({ error: "Non puoi spostare una pagina dentro una sua sottopagina" }, { status: 400 });
      if (seen.has(cursor)) break;
      seen.add(cursor);
      const parent: { parentId: string | null; workspaceId: string; isArchived: boolean } | null = await prisma.page.findUnique({
        where: { id: cursor },
        select: { parentId: true, workspaceId: true, isArchived: true },
      });
      if (!parent || parent.workspaceId !== page.workspaceId || parent.isArchived) {
        return NextResponse.json({ error: "Destinazione non valida" }, { status: 400 });
      }
      cursor = parent.parentId;
    }
  }

  if (databaseSchema) {
    const dup = duplicateName(databaseSchema as { name: string }[]);
    if (dup) return NextResponse.json({ error: `Esiste già una colonna chiamata «${dup}»` }, { status: 409 });
  }

  const data: Record<string, unknown> = {};
  if (title !== undefined) data.title = title;
  if (icon !== undefined) data.icon = icon;
  if (content !== undefined) data.content = JSON.stringify(content);
  if (properties !== undefined) data.properties = JSON.stringify(properties);
  if (databaseSchema !== undefined) data.databaseSchema = JSON.stringify(databaseSchema);
  if (databaseViews !== undefined) data.databaseViews = databaseViews === null ? null : JSON.stringify(databaseViews);
  if (coverUrl !== undefined) data.coverUrl = typeof coverUrl === "string" && coverUrl ? coverUrl.slice(0, 2000) : null;
  if (visibility !== undefined && ["PRIVATE", "RESTRICTED", "WORKSPACE"].includes(visibility)) data.visibility = visibility;
  if (parentId !== undefined) data.parentId = parentId || null;
  if (assigneeId !== undefined) data.assigneeId = assigneeId || null;

  // Il blocco di versione vale solo per i campi che un'altra scrittura potrebbe sovrascrivere
  // (contenuto, proprietà complete, schema). Titolo, icona, spostamenti ecc. non confliggono.
  const guarded = content !== undefined || properties !== undefined || databaseSchema !== undefined;
  const lockExpected = guarded && !force && typeof expectedVersion === "number" ? expectedVersion : undefined;
  const append = Array.isArray(body.contentAppend) ? (body.contentAppend as unknown[]) : null;
  const propsPatch = body.propertiesPatch && typeof body.propertiesPatch === "object" && !Array.isArray(body.propertiesPatch)
    ? (body.propertiesPatch as Record<string, unknown>) : null;
  const merging = !!(append || propsPatch);

  let updated;
  try {
    for (let attempt = 0; ; attempt++) {
      const cur = attempt === 0 ? page : await prisma.page.findUniqueOrThrow({ where: { id } });
      const d = { ...data };
      if (append) d.content = JSON.stringify([...(cur.content ? JSON.parse(cur.content) : []), ...append]);
      if (propsPatch) {
        const merged: Record<string, unknown> = { ...(cur.properties ? JSON.parse(cur.properties) : {}), ...propsPatch };
        for (const k of Object.keys(merged)) if (merged[k] === null) delete merged[k];
        d.properties = JSON.stringify(merged);
      }
      try {
        updated = await updatePageLocked(id, d, merging ? cur.version : lockExpected);
        break;
      } catch (e) {
        if (!(merging && e instanceof ConflictError && attempt < 5)) throw e;
      }
    }
  } catch (e) {
    if (e instanceof ConflictError) {
      return NextResponse.json(
        { error: "Conflitto di versione", currentVersion: e.currentVersion, current: { title: e.current?.title, content: e.current?.content ? JSON.parse(e.current.content) : [] } },
        { status: 409 }
      );
    }
    throw e;
  }
  // relazioni bidirezionali: le righe collegate aggiornano la colonna gemella
  if (properties !== undefined || propsPatch) await syncTwoWay(id, page.properties, updated.properties);
  const contentChanged = content !== undefined || append !== null;
  const finalContent = content !== undefined ? JSON.stringify(content) : updated.content;

  // @menzioni nuove nel testo della pagina → notifica a chi è stato aggiunto
  if (contentChanged && finalContent) {
    const before = mentionedUserIds(page.content);
    const added = [...mentionedUserIds(finalContent)].filter((u) => !before.has(u));
    if (added.length)
      await notify(added, { kind: "mention", actor: user, pageId: id, text: `${user.name} ti ha menzionato in «${updated.title}»`, origin: req.nextUrl.origin }).catch(() => 0);
  }

  // Snapshot cronologia versioni quando cambia il contenuto (nuovo snapshot ogni 10 minuti, altrimenti aggiorna l'ultimo)
  if (contentChanged && finalContent) {
    await snapshotVersion(id, finalContent, updated.properties, user.id, 10 * 60 * 1000);
  }

  // file non più citati da nessuna parte: si liberano (limite del piano gratuito di Neon)
  if (contentChanged || properties !== undefined || propsPatch || coverUrl !== undefined) await purgeOrphanFiles(id).catch(() => 0);

  let publicToken = updated.publicToken;
  if (body.publicShare === true) {
    publicToken = randomBytes(16).toString("hex");
    await prisma.page.update({ where: { id }, data: { publicToken } });
  } else if (body.publicShare === false) {
    publicToken = null;
    await prisma.page.update({ where: { id }, data: { publicToken } });
  }

  return NextResponse.json({
    id: updated.id,
    version: updated.version,
    updatedAt: updated.updatedAt,
    publicToken,
  });
});

/** DELETE: soft-delete -> Cestino (§3.4) */
export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  const page = await prisma.page.findUnique({ where: { id } });
  if (!page) return NextResponse.json({ error: "Pagina non trovata" }, { status: 404 });
  if (!(await canWritePage(id, user))) return NextResponse.json({ error: "Accesso negato" }, { status: 403 });
  // Archivia la pagina e tutti i discendenti (stesso archivedAt)
  await archiveTree(id);
  return NextResponse.json({ ok: true });
}
