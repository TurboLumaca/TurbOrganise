import { prisma } from "./db";
import { filterVisiblePages, hiddenByAncestors } from "./perm";
import type { PageNode, UserInfo, WorkspaceInfo } from "@/components/types";

export interface ShellData {
  user: UserInfo;
  workspaces: WorkspaceInfo[];
  pages: PageNode[];
}

/** Dati iniziali della shell, letti sul server così il primo HTML non è uno stato vuoto. */
export async function loadShell(slug: string, userId: string): Promise<ShellData | null> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return null;
  const memberships = await prisma.workspaceMember.findMany({
    where: { userId },
    include: { workspace: true },
  });
  const current = memberships.find((m) => m.workspace.slug === slug);
  if (!current) return null;

  const pages = await prisma.page.findMany({
    where: { workspaceId: current.workspaceId, isArchived: false },
    select: {
      id: true,
      parentId: true,
      title: true,
      icon: true,
      isDatabase: true,
      visibility: true,
      createdBy: true,
      updatedAt: true,
      version: true,
      creator: { select: { name: true } },
    },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  const permIds = new Set(
    (await prisma.pagePermission.findMany({ where: { userId } })).map((p) => p.pageId)
  );
  const own = filterVisiblePages(pages, userId, permIds);
  const hidden = await hiddenByAncestors(own.map((p) => p.id), userId);
  const visible = hidden.size ? own.filter((p) => !hidden.has(p.id)) : own;

  return {
    user: { id: user.id, email: user.email, name: user.name, avatarUrl: user.avatarUrl },
    workspaces: memberships.map((m) => ({
      id: m.workspace.id,
      name: m.workspace.name,
      slug: m.workspace.slug,
      role: m.role,
    })),
    pages: visible.map((p) => ({
      id: p.id,
      parentId: p.parentId,
      title: p.title || "Senza titolo",
      icon: p.icon,
      isDatabase: p.isDatabase,
      visibility: p.visibility as PageNode["visibility"],
      createdBy: p.createdBy,
      updatedAt: p.updatedAt.toISOString(),
      version: p.version,
      creator: p.creator,
      canWrite: p.createdBy === userId || p.visibility === "WORKSPACE",
    })),
  };
}
