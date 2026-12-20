import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { bodyOf, route } from "@/lib/http";
import { SESSION_COOKIE, createSession, getSessionUserId, hashPassword, sessionCookieOptions } from "@/lib/auth";
import { findInvite } from "@/lib/members";
import { notify } from "@/lib/notify";

type Ctx = { params: Promise<{ token: string }> };

/** GET: dati dell'invito (pubblico: chi ha il link vede workspace, email e ruolo). */
export const GET = route(async (_req: NextRequest, ctx: Ctx) => {
  const { token } = await ctx.params;
  const inv = await findInvite(token);
  if (!inv) return NextResponse.json({ error: "Invito non valido o scaduto" }, { status: 404 });
  const uid = await getSessionUserId();
  const me = uid ? await prisma.user.findUnique({ where: { id: uid }, select: { email: true } }) : null;
  const hasAccount = !!(await prisma.user.findUnique({ where: { email: inv.email }, select: { id: true } }));
  return NextResponse.json({
    workspace: inv.workspace.name,
    email: inv.email,
    role: inv.role,
    expiresAt: inv.expiresAt,
    hasAccount,
    loggedInAs: me?.email ?? null,
  });
});

/**
 * POST: accetta l'invito.
 * - Già connesso con la stessa email: diventa membro.
 * - Nessun account con quell'email: { name, password } crea l'account, poi accede.
 * - Account esistente ma non connesso: 409, bisogna prima accedere.
 */
export const POST = route(async (req: NextRequest, ctx: Ctx) => {
  const { token } = await ctx.params;
  const inv = await findInvite(token);
  if (!inv) return NextResponse.json({ error: "Invito non valido o scaduto" }, { status: 404 });
  const uid = await getSessionUserId();
  let userId: string;
  let newSession = false;
  if (uid) {
    const me = await prisma.user.findUnique({ where: { id: uid } });
    if (!me) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
    if (me.email !== inv.email)
      return NextResponse.json({ error: `L'invito è per ${inv.email}: esci e accedi con quell'account` }, { status: 403 });
    userId = me.id;
  } else {
    const existing = await prisma.user.findUnique({ where: { email: inv.email } });
    if (existing) return NextResponse.json({ error: "Hai già un account: accedi per accettare l'invito", needsLogin: true }, { status: 409 });
    const b = await bodyOf(req, z.object({ name: z.string().max(100), password: z.string().max(200) }));
    if (!b.name.trim()) return NextResponse.json({ error: "Il nome è obbligatorio" }, { status: 400 });
    if (b.password.length < 8) return NextResponse.json({ error: "La password deve avere almeno 8 caratteri" }, { status: 400 });
    const u = await prisma.user.create({ data: { email: inv.email, name: b.name.trim(), passwordHash: await hashPassword(b.password) } });
    userId = u.id;
    newSession = true;
  }
  // consumo atomico: due richieste parallele non usano lo stesso invito
  const used = await prisma.invitation.updateMany({ where: { id: inv.id, acceptedAt: null }, data: { acceptedAt: new Date() } });
  if (used.count === 0) return NextResponse.json({ error: "Invito già usato" }, { status: 409 });
  await prisma.workspaceMember.upsert({
    where: { workspaceId_userId: { workspaceId: inv.workspaceId, userId } },
    create: { workspaceId: inv.workspaceId, userId, role: inv.role },
    update: {},
  });
  // chi ha invitato viene avvisato dell'ingresso
  const joined = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true } });
  if (joined) await notify([inv.invitedBy], { kind: "joined", actor: joined, text: `${joined.name} è entrato nel workspace «${inv.workspace.name}»` }).catch(() => 0);
  const res = NextResponse.json({ ok: true, slug: inv.workspace.slug });
  if (newSession) {
    const { token: st, expiresAt } = await createSession(userId);
    res.cookies.set(SESSION_COOKIE, st, sessionCookieOptions(expiresAt));
  }
  return res;
});
