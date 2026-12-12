import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "crypto";
import { promisify } from "util";
import { cookies } from "next/headers";
import { prisma } from "./db";

const scrypt = promisify(scryptCb) as (pw: string, salt: string, len: number) => Promise<Buffer>;

/** Cookie di sessione: contiene solo un token casuale; l'id utente si ricava sul server. */
export const SESSION_COOKIE = "nclone_session";
const SESSION_DAYS = 30;

export function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

// ---------- Password ----------
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const key = await scrypt(password, salt, 64);
  return `${salt}:${key.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string | null | undefined) {
  if (!stored) return false;
  const [salt, hex] = stored.split(":");
  if (!salt || !hex) return false;
  const key = await scrypt(password, salt, 64);
  const expected = Buffer.from(hex, "hex");
  return expected.length === key.length && timingSafeEqual(expected, key);
}

// ---------- Sessioni ----------
export async function createSession(userId: string) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 3600 * 1000);
  await prisma.session.create({ data: { tokenHash: hashToken(token), userId, expiresAt } });
  return { token, expiresAt };
}

export function sessionCookieOptions(expiresAt?: Date) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    ...(expiresAt ? { expires: expiresAt } : { maxAge: 0 }),
  };
}

export async function deleteSession(token: string | undefined) {
  if (!token) return;
  await prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } });
}

/** Utente della sessione corrente, solo dal cookie httpOnly. Nessun fallback demo. */
export async function getSessionUserId(): Promise<string | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const s = await prisma.session.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!s) return null;
  if (s.expiresAt.getTime() < Date.now()) {
    await prisma.session.delete({ where: { id: s.id } }).catch(() => {});
    return null;
  }
  return s.userId;
}

/** Mantenuto per compatibilità con le pagine esistenti: ora coincide con la sessione. */
export const getEffectiveUserId = getSessionUserId;

export async function getCurrentUser() {
  const uid = await getSessionUserId();
  if (!uid) return null;
  return prisma.user.findUnique({ where: { id: uid } });
}

/** True finché non esiste il proprietario: la prima visita mostra «Crea il tuo accesso». */
export async function needsSetup() {
  return (await prisma.user.count()) === 0;
}

// ---------- API Token (MCP) ----------
export function generateToken() {
  return "ncl_" + randomBytes(24).toString("base64url");
}

/** Utente proprietario di un token personale (in chiaro). Aggiorna "ultimo uso" al massimo una volta al minuto. */
export async function getUserFromToken(raw: string | null | undefined) {
  if (!raw || !raw.startsWith("ncl_")) return null;
  const rec = await prisma.apiToken.findUnique({
    where: { tokenHash: hashToken(raw.trim()) },
    include: { user: true },
  });
  if (!rec) return null;
  if (!rec.lastUsedAt || Date.now() - rec.lastUsedAt.getTime() > 60_000) {
    await prisma.apiToken.update({ where: { id: rec.id }, data: { lastUsedAt: new Date() } }).catch(() => {});
  }
  return rec.user;
}

/** Autenticazione da Bearer Token (MCP): ritorna l'utente proprietario del token. */
export async function getUserFromBearer(header: string | null) {
  if (!header?.startsWith("Bearer ")) return null;
  return getUserFromToken(header.slice(7));
}
