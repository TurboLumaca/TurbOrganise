import { prisma } from "./db";

export interface McpUser {
  id: string;
  name: string;
  email: string;
}

export type { Col } from "./db-schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Args = Record<string, any>;

export const ID = { type: "string" } as const;
export const WS = { type: "string", description: "ID del workspace (facoltativo se ne hai uno solo)" } as const;

export function parseJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try { return JSON.parse(s) as T; } catch { return fallback; }
}

/** Workspace indicato, oppure l'unico a cui l'utente appartiene. */
export async function resolveWorkspace(workspaceId: string | undefined, userId: string, parentId?: unknown): Promise<{ id: string; slug: string }> {
  // con una pagina padre il workspace è il suo (niente workspace_id da ripetere quando se ne hanno più d'uno)
  if (!workspaceId && typeof parentId === "string" && parentId) {
    const parent = await prisma.page.findUnique({ where: { id: parentId }, select: { workspaceId: true } });
    if (parent) workspaceId = parent.workspaceId;
  }
  if (workspaceId) {
    const m = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      include: { workspace: true },
    });
    if (!m) throw new Error("Workspace non accessibile");
    return { id: m.workspace.id, slug: m.workspace.slug };
  }
  const ms = await prisma.workspaceMember.findMany({ where: { userId }, include: { workspace: true }, orderBy: { workspace: { createdAt: "asc" } } });
  if (ms.length === 0) throw new Error("Nessun workspace disponibile");
  // Più workspace: senza workspace_id si usa il primo di cui si è proprietari (lo spazio personale)
  const pick = ms.length === 1 ? ms[0] : ms.find((m) => m.role === "OWNER");
  if (!pick) throw new Error("Hai più workspace: indica workspace_id (usa list_workspaces)");
  return { id: pick.workspace.id, slug: pick.workspace.slug };
}

export async function pageUrl(page: { id: string; workspaceId: string }, base: string) {
  const ws = await prisma.workspace.findUnique({ where: { id: page.workspaceId }, select: { slug: true } });
  return `${base}/w/${ws?.slug ?? ""}?p=${page.id}`;
}
