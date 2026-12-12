import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { prisma } from "@/lib/db";
import {
  SESSION_COOKIE,
  createSession,
  deleteSession,
  getSessionUserId,
  hashPassword,
  needsSetup,
  sessionCookieOptions,
  verifyPassword,
} from "@/lib/auth";

/** GET: utente della sessione (nessun fallback demo) + workspace. */
export async function GET() {
  const uid = await getSessionUserId();
  if (!uid) return NextResponse.json({ user: null, workspaces: [], needsSetup: await needsSetup() });
  const user = await prisma.user.findUnique({
    where: { id: uid },
    include: { memberships: { include: { workspace: { select: { id: true, name: true, slug: true } } } } },
  });
  if (!user) return NextResponse.json({ user: null, workspaces: [], needsSetup: await needsSetup() });
  return NextResponse.json({
    user: { id: user.id, email: user.email, name: user.name, avatarUrl: user.avatarUrl },
    workspaces: user.memberships.map((m) => ({ ...m.workspace, role: m.role })),
  });
}

// Freno ai tentativi di accesso: contatore nel database (vale per tutte le istanze serverless).
// Chiave = email: l'intestazione x-forwarded-for è falsificabile e non va usata come chiave.
const MAX_ATTEMPTS = 5;
async function throttled(key: string) {
  const rows = await prisma.$queryRaw<{ count: number }[]>`SELECT count FROM login_attempts WHERE key = ${key} AND until > now()`;
  return (rows[0]?.count ?? 0) >= MAX_ATTEMPTS;
}
async function fail(key: string) {
  await prisma.$executeRaw`
    INSERT INTO login_attempts (key, count, until) VALUES (${key}, 1, now() + interval '60 seconds')
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN login_attempts.until > now() THEN login_attempts.count + 1 ELSE 1 END,
      until = now() + interval '60 seconds'`;
}
async function clearAttempts(key: string) {
  await prisma.$executeRaw`DELETE FROM login_attempts WHERE key = ${key}`;
}
// Hash fittizio: anche per email inesistenti si esegue scrypt, così il tempo di risposta non rivela se l'utente esiste.
const DUMMY_HASH = `${"0".repeat(32)}:${"0".repeat(128)}`;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * POST { action: "setup", name, email, password } — solo se non esiste ancora nessun utente:
 *   crea il proprietario e un workspace personale vuoto.
 * POST { action: "login", email, password } — accesso del proprietario.
 */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const action = body.action === "setup" ? "setup" : "login";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!EMAIL_RE.test(email)) return NextResponse.json({ error: "Email non valida" }, { status: 400 });

  let userId: string;
  if (action === "setup") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return NextResponse.json({ error: "Il nome è obbligatorio" }, { status: 400 });
    if (password.length < 8) return NextResponse.json({ error: "La password deve avere almeno 8 caratteri" }, { status: 400 });
    const allowed = process.env.OWNER_EMAIL?.trim().toLowerCase();
    // In produzione (Vercel) senza OWNER_EMAIL chiunque raggiungesse un DB vuoto diventerebbe proprietario.
    if (!allowed && process.env.VERCEL) {
      return NextResponse.json({ error: "Setup disabilitato: imposta OWNER_EMAIL nelle variabili d'ambiente" }, { status: 403 });
    }
    if (allowed && allowed !== email) return NextResponse.json({ error: "Email non autorizzata" }, { status: 403 });
    const passwordHash = await hashPassword(password);
    try {
      userId = await prisma.$transaction(async (tx) => {
        // Un solo proprietario: lock sulla tabella per evitare due setup concorrenti.
        await tx.$executeRaw`LOCK TABLE "User" IN EXCLUSIVE MODE`;
        if ((await tx.user.count()) > 0) throw new Error("ALREADY");
        const user = await tx.user.create({ data: { email, name, passwordHash } });
        const slug = `ws-${user.id.slice(-8).toLowerCase()}`;
        const ws = await tx.workspace.create({ data: { name: `Workspace di ${name}`, slug, ownerId: user.id } });
        await tx.workspaceMember.create({ data: { workspaceId: ws.id, userId: user.id, role: "OWNER" } });
        return user.id;
      });
    } catch (e) {
      if (e instanceof Error && e.message === "ALREADY")
        return NextResponse.json({ error: "Il proprietario esiste già: accedi con email e password" }, { status: 409 });
      throw e;
    }
  } else {
    const key = `login|${email}`;
    if (await throttled(key)) return NextResponse.json({ error: "Troppi tentativi, riprova fra un minuto" }, { status: 429 });
    const user = await prisma.user.findUnique({ where: { email } });
    if (!(await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH)) || !user) {
      await fail(key);
      return NextResponse.json({ error: "Email o password errate" }, { status: 401 });
    }
    await clearAttempts(key);
    userId = user.id;
  }

  const { token, expiresAt } = await createSession(userId);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(expiresAt));
  return res;
}

/** PATCH { name?, email?, currentPassword?, newPassword? } — aggiorna il profilo del proprietario. */
export async function PATCH(req: NextRequest) {
  const uid = await getSessionUserId();
  if (!uid) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const user = await prisma.user.findUnique({ where: { id: uid } });
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const data: { name?: string; email?: string; passwordHash?: string } = {};
  if (typeof body.name === "string" && body.name.trim()) data.name = body.name.trim();
  if (typeof body.email === "string") {
    const email = body.email.trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return NextResponse.json({ error: "Email non valida" }, { status: 400 });
    data.email = email;
  }
  if (typeof body.newPassword === "string" && body.newPassword) {
    if (!(await verifyPassword(String(body.currentPassword ?? ""), user.passwordHash)))
      return NextResponse.json({ error: "Password attuale errata" }, { status: 403 });
    if (body.newPassword.length < 8) return NextResponse.json({ error: "La password deve avere almeno 8 caratteri" }, { status: 400 });
    data.passwordHash = await hashPassword(body.newPassword);
  }
  const u = await prisma.user.update({ where: { id: uid }, data });
  return NextResponse.json({ user: { id: u.id, email: u.email, name: u.name, avatarUrl: u.avatarUrl } });
}

/** DELETE: logout (cancella la sessione sul server e il cookie). */
export async function DELETE() {
  const store = await cookies();
  await deleteSession(store.get(SESSION_COOKIE)?.value);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", sessionCookieOptions());
  return res;
}
