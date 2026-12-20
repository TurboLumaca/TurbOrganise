import { randomBytes } from "crypto";
import { prisma } from "./db";
import { hashToken } from "./auth";
import { HttpError } from "./http";

/**
 * Ruoli del workspace:
 * - OWNER:  proprietario (uno solo), tutto compreso eliminare membri e cambiare ruoli.
 * - ADMIN:  gestisce membri e inviti (non può toccare il proprietario né creare altri admin se non è owner).
 * - EDITOR: legge e modifica le pagine condivise col workspace, crea pagine.
 * - VIEWER: sola lettura (può commentare).
 * Il vecchio ruolo MEMBER vale come EDITOR.
 */
export const ROLES = ["OWNER", "ADMIN", "EDITOR", "VIEWER"] as const;
export type Role = (typeof ROLES)[number];
export const INVITE_ROLES = ["ADMIN", "EDITOR", "VIEWER"] as const;
export const INVITE_DAYS = 7;

export function normRole(r: string | null | undefined): Role | null {
  if (!r) return null;
  if (r === "MEMBER") return "EDITOR";
  return (ROLES as readonly string[]).includes(r) ? (r as Role) : null;
}

export async function getRole(workspaceId: string, userId: string): Promise<Role | null> {
  const m = await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } });
  return normRole(m?.role);
}

export const canManage = (r: Role | null) => r === "OWNER" || r === "ADMIN";
export const canEditWorkspace = (r: Role | null) => !!r && r !== "VIEWER";

/** Ruolo dell'utente o 403 se non è membro / non ha il ruolo richiesto. */
export async function requireRole(workspaceId: string, userId: string, check: (r: Role | null) => boolean, msg = "Accesso negato") {
  const r = await getRole(workspaceId, userId);
  if (!r) throw new HttpError(403, "Workspace non accessibile");
  if (!check(r)) throw new HttpError(403, msg);
  return r;
}

/** Un admin (non owner) non può assegnare ADMIN/OWNER né toccare owner o altri admin. */
export function assertCanAssign(actor: Role, targetCurrent: Role | null, newRole: Role | null) {
  if (actor === "OWNER") {
    if (targetCurrent === "OWNER") throw new HttpError(400, "Il ruolo del proprietario non si può cambiare");
    if (newRole === "OWNER") throw new HttpError(400, "Il proprietario è uno solo");
    return;
  }
  if (actor !== "ADMIN") throw new HttpError(403, "Solo proprietario e admin gestiscono i membri");
  if (targetCurrent === "OWNER" || targetCurrent === "ADMIN") throw new HttpError(403, "Solo il proprietario può modificare un admin");
  if (newRole === "OWNER" || newRole === "ADMIN") throw new HttpError(403, "Solo il proprietario può nominare admin");
}

/** Posti per workspace (membri + inviti in attesa). Per ora 3; TEAM_MAX_MEMBERS lo cambia. */
export const maxMembers = () => Number(process.env.TEAM_MAX_MEMBERS) || 3;

export async function assertSeat(workspaceId: string, email: string) {
  const [members, pending] = await Promise.all([
    prisma.workspaceMember.count({ where: { workspaceId } }),
    prisma.invitation.count({ where: { workspaceId, acceptedAt: null, expiresAt: { gt: new Date() }, NOT: { email } } }),
  ]);
  if (members + pending >= maxMembers())
    throw new HttpError(400, `Il workspace ha già ${maxMembers()} persone (inviti in attesa compresi): rimuovine una o revoca un invito`);
}

export function newInviteToken() {
  const token = randomBytes(24).toString("base64url");
  return { token, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + INVITE_DAYS * 24 * 3600 * 1000) };
}

/** Invito valido (non scaduto, non usato) a partire dal token in chiaro. */
export async function findInvite(token: string) {
  if (!token || token.length > 100) return null;
  const inv = await prisma.invitation.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { workspace: { select: { id: true, name: true, slug: true } } },
  });
  if (!inv || inv.acceptedAt || inv.expiresAt.getTime() < Date.now()) return null;
  return inv;
}

export function inviteUrl(origin: string, token: string) {
  return `${origin.replace(/\/$/, "")}/invite/${token}`;
}

/** Origine pubblica dell'app: APP_URL se impostata, altrimenti quella della richiesta. */
export function appOrigin(reqOrigin: string) {
  return (process.env.APP_URL || reqOrigin).replace(/\/$/, "");
}
