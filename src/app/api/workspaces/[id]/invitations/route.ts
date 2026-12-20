import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { bodyOf, route } from "@/lib/http";
import { getCurrentUser } from "@/lib/auth";
import { appOrigin, assertCanAssign, assertSeat, canManage, inviteUrl, newInviteToken, requireRole } from "@/lib/members";
import { sendInviteEmail } from "@/lib/mail";

type Ctx = { params: Promise<{ id: string }> };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * POST { email, role }: crea un invito (link valido 7 giorni) e prova a mandarlo per email.
 * Risponde sempre con il link, così si può copiare se l'email non parte.
 */
export const POST = route(async (req: NextRequest, ctx: Ctx) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  const b = await bodyOf(req, z.object({ email: z.string().max(200), role: z.enum(["ADMIN", "EDITOR", "VIEWER"]).default("EDITOR") }));
  const me = await requireRole(id, user.id, canManage, "Solo proprietario e admin possono invitare");
  assertCanAssign(me, null, b.role);
  const email = b.email.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return NextResponse.json({ error: "Email non valida" }, { status: 400 });
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existing && (await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: id, userId: existing.id } } })))
    return NextResponse.json({ error: "Questa persona è già membro del workspace" }, { status: 409 });
  await assertSeat(id, email);

  const { token, tokenHash, expiresAt } = newInviteToken();
  const ws = await prisma.workspace.findUnique({ where: { id }, select: { name: true } });
  // un solo invito attivo per email: il nuovo sostituisce i precedenti
  const [, inv] = await prisma.$transaction([
    prisma.invitation.deleteMany({ where: { workspaceId: id, email, acceptedAt: null } }),
    prisma.invitation.create({ data: { workspaceId: id, email, role: b.role, tokenHash, invitedBy: user.id, expiresAt } }),
  ]);
  const url = inviteUrl(appOrigin(req.nextUrl.origin), token);
  const mail = await sendInviteEmail({ to: email, inviter: user.name, workspace: ws?.name ?? "", role: b.role, url });
  return NextResponse.json({ id: inv.id, email, role: inv.role, expiresAt, url, emailSent: mail.sent, emailError: mail.error ?? null });
});

/** DELETE ?id=: revoca un invito in attesa. */
export const DELETE = route(async (req: NextRequest, ctx: Ctx) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const { id } = await ctx.params;
  await requireRole(id, user.id, canManage, "Solo proprietario e admin gestiscono gli inviti");
  const invId = req.nextUrl.searchParams.get("id");
  if (!invId) return NextResponse.json({ error: "id richiesto" }, { status: 400 });
  const r = await prisma.invitation.deleteMany({ where: { id: invId, workspaceId: id, acceptedAt: null } });
  if (r.count === 0) return NextResponse.json({ error: "Invito non trovato" }, { status: 404 });
  return NextResponse.json({ ok: true });
});
