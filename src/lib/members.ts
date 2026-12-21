import { randomBytes } from "crypto";
import { prisma } from "./db";
import { hashToken } from "./auth";
import { HttpError } from "./http";
import { sendInviteEmail } from "./mail";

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

// ---------------------------------------------------------------- operazioni (REST e MCP)

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ORDER = { OWNER: 0, ADMIN: 1, EDITOR: 2, VIEWER: 3 } as const;

/** Membri del workspace; a proprietario/admin anche gli inviti in attesa. */
export async function listMembers(workspaceId: string, userId: string) {
  const me = await requireRole(workspaceId, userId, () => true);
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId },
    include: { user: { select: { id: true, name: true, email: true, avatarUrl: true } } },
  });
  const list = members
    .map((m) => ({ ...m.user, role: normRole(m.role) ?? "EDITOR" }))
    .sort((a, b) => ORDER[a.role] - ORDER[b.role] || a.name.localeCompare(b.name));
  const invitations = canManage(me)
    ? (await prisma.invitation.findMany({
        where: { workspaceId, acceptedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: "desc" },
      })).map((i) => ({ id: i.id, email: i.email, role: i.role, expiresAt: i.expiresAt, createdAt: i.createdAt }))
    : [];
  return { myRole: me, members: list, invitations, maxMembers: maxMembers() };
}

/** Cambia il ruolo di un membro (proprietario/admin, con i limiti di assertCanAssign). */
export async function setMemberRole(workspaceId: string, actorId: string, userId: string, role: (typeof INVITE_ROLES)[number]) {
  if (!(INVITE_ROLES as readonly string[]).includes(role)) throw new HttpError(400, `Ruolo non valido: usa ${INVITE_ROLES.join(", ")}`);
  const me = await requireRole(workspaceId, actorId, canManage, "Solo proprietario e admin gestiscono i membri");
  const target = await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } });
  if (!target) throw new HttpError(404, "Membro non trovato");
  if (userId === actorId) throw new HttpError(400, "Non puoi cambiare il tuo ruolo");
  assertCanAssign(me, normRole(target.role), role);
  await prisma.workspaceMember.update({ where: { workspaceId_userId: { workspaceId, userId } }, data: { role } });
}

/** Rimuove un membro (proprietario/admin) o esce dal workspace (se stessi); toglie anche le sue condivisioni puntuali. */
export async function removeMember(workspaceId: string, actorId: string, userId: string) {
  const me = await requireRole(workspaceId, actorId, () => true);
  const target = await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } });
  if (!target) throw new HttpError(404, "Membro non trovato");
  const targetRole = normRole(target.role);
  if (targetRole === "OWNER") throw new HttpError(400, "Il proprietario non può essere rimosso");
  if (userId !== actorId) assertCanAssign(me, targetRole, null);
  await prisma.$transaction([
    prisma.pagePermission.deleteMany({ where: { userId, page: { workspaceId } } }),
    prisma.workspaceMember.delete({ where: { workspaceId_userId: { workspaceId, userId } } }),
  ]);
}

/** Crea un invito (link valido 7 giorni) e prova a mandarlo per email; il link torna sempre indietro. */
export async function createInvitation(
  workspaceId: string,
  actor: { id: string; name: string },
  input: { email: string; role?: string },
  origin: string,
) {
  const role = (input.role || "EDITOR") as (typeof INVITE_ROLES)[number];
  if (!(INVITE_ROLES as readonly string[]).includes(role)) throw new HttpError(400, `Ruolo non valido: usa ${INVITE_ROLES.join(", ")}`);
  const me = await requireRole(workspaceId, actor.id, canManage, "Solo proprietario e admin possono invitare");
  assertCanAssign(me, null, role);
  const email = String(input.email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 200) throw new HttpError(400, "Email non valida");
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existing && (await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId: existing.id } } })))
    throw new HttpError(409, "Questa persona è già membro del workspace");
  await assertSeat(workspaceId, email);

  const { token, tokenHash, expiresAt } = newInviteToken();
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } });
  // un solo invito attivo per email: il nuovo sostituisce i precedenti
  const [, inv] = await prisma.$transaction([
    prisma.invitation.deleteMany({ where: { workspaceId, email, acceptedAt: null } }),
    prisma.invitation.create({ data: { workspaceId, email, role, tokenHash, invitedBy: actor.id, expiresAt } }),
  ]);
  const url = inviteUrl(appOrigin(origin), token);
  const mail = await sendInviteEmail({ to: email, inviter: actor.name, workspace: ws?.name ?? "", role, url });
  return { id: inv.id, email, role: inv.role, expiresAt, url, emailSent: mail.sent, emailError: mail.error ?? null };
}

/** Revoca un invito in attesa. */
export async function revokeInvitation(workspaceId: string, actorId: string, invitationId: string) {
  await requireRole(workspaceId, actorId, canManage, "Solo proprietario e admin gestiscono gli inviti");
  const r = await prisma.invitation.deleteMany({ where: { id: invitationId, workspaceId, acceptedAt: null } });
  if (r.count === 0) throw new HttpError(404, "Invito non trovato");
}
