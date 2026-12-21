/**
 * Test automatici end-to-end delle API del Notion Clone.
 * Coprono: sessione, workspace, pagine CRUD, optimistic locking (409),
 * privacy a 3 livelli, permessi RESTRICTED, database + righe + proprietà,
 * commenti con @menzione, versioni, cestino, ricerca, Hub e MCP (JSON-RPC).
 *
 * Esecuzione: npm test   (server attivo su BASE_URL, DATABASE_URL = database di TEST vuoto).
 * Il primo accesso crea il proprietario; gli ospiti (per i test sui permessi) sono inseriti
 * direttamente nel database con una sessione, perché l'app non registra altri utenti.
 * Non lanciarlo sul database Neon di produzione.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";

const BASE = process.env.BASE_URL || "http://localhost:3000";
const stamp = Date.now().toString(36);

// ---------- helper ----------
function jar() {
  const cookies = new Map();
  return {
    header() {
      return [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ") || undefined;
    },
    absorb(res) {
      const set = res.headers.getSetCookie?.() || [];
      for (const c of set) {
        const [pair] = c.split(";");
        const idx = pair.indexOf("=");
        if (idx > 0) cookies.set(pair.slice(0, idx), pair.slice(idx + 1));
      }
    },
  };
}

async function call(path, opts = {}) {
  const headers = { "Content-Type": "application/json" };
  if (opts.jar?.header()) headers.Cookie = opts.jar.header();
  if (opts.bearer) headers.Authorization = `Bearer ${opts.bearer}`;
  const res = await fetch(BASE + path, {
    method: opts.method || "GET",
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  opts.jar?.absorb(res);
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function jsonrpc(bearer, method, params, id = 1) {
  const { status, data } = await call("/api/mcp", {
    method: "POST",
    bearer,
    body: { jsonrpc: "2.0", id, method, params },
  });
  return { status, data };
}

const OWNER = { email: `owner-${stamp}@example.com`, name: `Owner ${stamp}`, password: "password-di-prova" };
let ownerSession = null;

async function me(j) {
  const { data } = await call("/api/auth", { jar: j });
  return data.user;
}

/** Proprietario: setup al primo uso (DB vuoto), poi login con password. */
async function ownerLogin() {
  if (ownerSession) return ownerSession;
  const j = jar();
  let r = await call("/api/auth", { method: "POST", jar: j, body: { action: "setup", ...OWNER } });
  if (r.status === 409) r = await call("/api/auth", { method: "POST", jar: j, body: { action: "login", ...OWNER } });
  assert.equal(r.status, 200, `accesso proprietario: ${JSON.stringify(r.data)}`);
  ownerSession = { jar: j, user: await me(j) };
  return ownerSession;
}

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
/** Ospite per i test dei permessi: inserito nel DB con una sessione valida. */
async function guestLogin(email, name) {
  const id = "g" + randomBytes(10).toString("hex");
  const token = randomBytes(32).toString("base64url");
  await db.query(`INSERT INTO "User" (id, email, name) VALUES ($1, $2, $3)`, [id, email, name]);
  await db.query(`INSERT INTO sessions (id, "tokenHash", "userId", "expiresAt") VALUES ($1, $2, $3, now() + interval '1 day')`, [
    "s" + id, createHash("sha256").update(token).digest("hex"), id,
  ]);
  const j = jar();
  j.absorb({ headers: { getSetCookie: () => [`nclone_session=${token}; Path=/`] } });
  return { jar: j, user: { id, email, name } };
}


test.after(() => db.end());

// ---------- suite ----------
test("Accesso personale", async (t) => {
  await t.test("GET /api/auth senza cookie → nessun utente (niente demo)", async () => {
    const { status, data } = await call("/api/auth");
    assert.equal(status, 200);
    assert.equal(data.user, null);
    assert.equal((await call("/api/pages?workspace_id=x")).status, 401);
  });

  await t.test("setup crea il proprietario + workspace personale vuoto, cookie httpOnly", async () => {
    const j = jar();
    const res = await fetch(BASE + "/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "setup", ...OWNER }),
    });
    if (res.status === 200) {
      const set = res.headers.getSetCookie().join(";").toLowerCase();
      assert.ok(set.includes("httponly"), "cookie httpOnly");
      j.absorb(res);
      ownerSession = { jar: j, user: await me(j) };
    } else {
      assert.equal(res.status, 409, "setup già fatto");
      await ownerLogin();
    }
    const list = await call("/api/workspaces", { jar: ownerSession.jar });
    assert.equal(list.status, 200);
    assert.equal(list.data.length >= 1, true);
  });

  await t.test("secondo setup rifiutato, password errata → 401, login corretto → 200", async () => {
    const again = await call("/api/auth", { method: "POST", body: { action: "setup", name: "X", email: "x@example.com", password: "12345678" } });
    assert.equal(again.status, 409);
    const bad = await call("/api/auth", { method: "POST", body: { action: "login", email: OWNER.email, password: "sbagliata" } });
    assert.equal(bad.status, 401);
    const ok = await call("/api/auth", { method: "POST", body: { action: "login", ...OWNER } });
    assert.equal(ok.status, 200);
  });

  await t.test("cookie inventato → non autenticato", async () => {
    const j = jar();
    j.absorb({ headers: { getSetCookie: () => ["nclone_session=inventato; Path=/"] } });
    assert.equal((await me(j)), null);
  });
});

test("Pagine: CRUD, locking e privacy", async (t) => {
  const A = await ownerLogin();
  const B = await guestLogin(`guest-${stamp}@example.com`, `Guest ${stamp}`);
  const wsA = (await call("/api/workspaces", { jar: A.jar })).data[0];

  let privatePage = "";
  let sharedPage = "";

  await t.test("crea pagina → WORKSPACE di default; PRIVATE se richiesto", async () => {
    const d = await call("/api/pages", { method: "POST", jar: A.jar, body: { workspace_id: wsA.id, title: `P default ${stamp}` } });
    assert.equal(d.data.visibility, "WORKSPACE");
    const r = await call("/api/pages", { method: "POST", jar: A.jar, body: { workspace_id: wsA.id, title: `P privata ${stamp}`, visibility: "PRIVATE", content: [{ id: "b1", type: "paragraph", content: [{ type: "text", text: "segreto", styles: {} }] }] } });
    assert.equal(r.status, 200);
    privatePage = r.data.id;
    assert.equal(r.data.visibility, "PRIVATE");
    const g = await call(`/api/pages/${privatePage}`, { jar: A.jar });
    assert.equal(g.status, 200);
    assert.equal(g.data.visibility, "PRIVATE");
  });

  await t.test("ereditarietà: figlia WORKSPACE sotto una pagina privata resta nascosta all'altro utente", async () => {
    const c = await call("/api/pages", { method: "POST", jar: A.jar, body: { workspace_id: wsA.id, parent_id: privatePage, title: `Figlia ${stamp}` } });
    assert.equal(c.status, 200);
    const v = await call(`/api/pages/${c.data.id}`, { method: "PATCH", jar: A.jar, body: { visibility: "WORKSPACE" } });
    assert.equal(v.status, 200);
    const g = await call(`/api/pages/${c.data.id}`, { jar: B.jar });
    assert.ok(g.status === 403 || g.status === 404, "GET figlia negato a B");
    const list = await call(`/api/pages?workspace_id=${wsA.id}`, { jar: B.jar });
    assert.ok(list.status !== 200 || !list.data.some((p) => p.id === c.data.id), "lista di B esclude la figlia");
    const ga = await call(`/api/pages/${c.data.id}`, { jar: A.jar });
    assert.equal(ga.status, 200);
  });

  await t.test("privacy: l'altro utente NON vede la pagina privata (GET negato, lista/search senza)", async () => {
    const g = await call(`/api/pages/${privatePage}`, { jar: B.jar });
    assert.ok(g.status === 403 || g.status === 404, "GET negato a B");
    const listB = await call(`/api/pages?workspace_id=${wsA.id}`, { jar: B.jar });
    if (listB.status === 200) {
      assert.ok(!listB.data.some((p) => p.id === privatePage), "lista di B esclude la pagina");
    } else {
      assert.ok(listB.status >= 400, "B non è membro: lista negata");
    }
    const s = await call(`/api/search?q=${encodeURIComponent(`privata ${stamp}`)}`, { jar: B.jar });
    assert.ok(!JSON.stringify(s.data).includes(privatePage), "ricerca di B non la trova");
  });

  await t.test("search: il proprietario trova la pagina", async () => {
    const s = await call(`/api/search?q=${encodeURIComponent(`privata ${stamp}`)}`, { jar: A.jar });
    assert.ok(JSON.stringify(s.data).includes(privatePage), "ricerca del proprietario la trova");
  });

  await t.test("PATCH con expectedVersion errata → 409, con force → ok", async () => {
    const wrong = await call(`/api/pages/${privatePage}`, { method: "PATCH", jar: A.jar, body: { content: [], expectedVersion: 999 } });
    assert.equal(wrong.status, 409, "conflitto di versione");
    const forced = await call(`/api/pages/${privatePage}`, { method: "PATCH", jar: A.jar, body: { content: [{ id: "b2", type: "paragraph", content: [{ type: "text", text: "forzato", styles: {} }] }], force: true } });
    assert.equal(forced.status, 200);
    assert.equal(forced.data.version, 2);
  });

  await t.test("RESTRICTED: invito B come EDITOR → B legge e modifica; poi revoca → negato", async () => {
    const r = await call("/api/pages", { method: "POST", jar: A.jar, body: { workspace_id: wsA.id, title: `P condivisa ${stamp}`, visibility: "RESTRICTED" } });
    sharedPage = r.data.id;
    assert.equal(r.status, 200);
    const outsider = await call(`/api/pages/${sharedPage}/permissions`, { method: "POST", jar: A.jar, body: { email: `guest-${stamp}@example.com`, accessLevel: "EDITOR" } });
    assert.equal(outsider.status, 400, "si condivide solo con membri del workspace");
    const add = await call("/api/users", { method: "POST", jar: A.jar, body: { workspace_id: wsA.id, email: `guest-${stamp}@example.com`, role: "VIEWER" } });
    assert.equal(add.status, 200);
    const inv = await call(`/api/pages/${sharedPage}/permissions`, { method: "POST", jar: A.jar, body: { email: `guest-${stamp}@example.com`, accessLevel: "EDITOR" } });
    assert.equal(inv.status, 200);
    const g = await call(`/api/pages/${sharedPage}`, { jar: B.jar });
    assert.equal(g.status, 200, "B ora legge la pagina condivisa");
    const w = await call(`/api/pages/${sharedPage}`, { method: "PATCH", jar: B.jar, body: { content: [], force: true } });
    assert.equal(w.status, 200, "B (EDITOR) può modificare");
    const rev = await call(`/api/pages/${sharedPage}/permissions?user_id=${B.user.id}`, { method: "DELETE", jar: A.jar });
    assert.equal(rev.status, 200);
    const g2 = await call(`/api/pages/${sharedPage}`, { jar: B.jar });
    assert.ok(g2.status === 403 || g2.status === 404, "dopo la revoca B non legge più");
  });
});

test("Database: schema, righe, proprietà", async (t) => {
  const A = await ownerLogin();
  const wsA = (await call("/api/workspaces", { jar: A.jar })).data[0];
  let dbId = "";
  let rowId = "";
  const schema = [
    { id: "c1", name: "Stato", type: "select", options: [{ label: "Da fare", color: "#ef4444" }, { label: "Fatto", color: "#10b981" }] },
    { id: "c2", name: "Punti", type: "number" },
  ];

  await t.test("crea database con schema", async () => {
    const r = await call("/api/pages", { method: "POST", jar: A.jar, body: { workspace_id: wsA.id, title: `DB ${stamp}`, is_database: true, database_schema: schema } });
    assert.equal(r.status, 200);
    dbId = r.data.id;
    const g = await call(`/api/pages/${dbId}`, { jar: A.jar });
    assert.ok(Array.isArray(g.data.databaseSchema) && g.data.databaseSchema.length === 2);
    // F4: la lista dell'albero è LEGGERA (niente schema né proprietà); lo schema si legge dalla pagina
    const list = await call(`/api/pages?workspace_id=${wsA.id}`, { jar: A.jar });
    const dbInList = list.data.find((p) => p.id === dbId);
    assert.ok(dbInList, "database nella lista");
    assert.equal(dbInList.databaseSchema, undefined, "lista leggera: nessuno schema");
    assert.equal(dbInList.properties, undefined, "lista leggera: nessuna proprietà");
  });

  await t.test("crea riga → eredita WORKSPACE e parent=database", async () => {
    const r = await call("/api/pages", { method: "POST", jar: A.jar, body: { workspace_id: wsA.id, parent_id: dbId, title: "Riga uno", properties: { c1: "Da fare", c2: 3 } } });
    assert.equal(r.status, 200);
    rowId = r.data.id;
    assert.equal(r.data.visibility, "WORKSPACE");
    const g = await call(`/api/pages/${rowId}`, { jar: A.jar });
    assert.equal(g.data.parentId, dbId);
    assert.equal(g.data.properties["c1"], "Da fare");
  });

  await t.test("PATCH proprietà riga (drag kanban equivale a questo)", async () => {
    const p = await call(`/api/pages/${rowId}`, { method: "PATCH", jar: A.jar, body: { properties: { c1: "Fatto", c2: 5 }, force: true } });
    assert.equal(p.status, 200);
    const g = await call(`/api/pages/${rowId}`, { jar: A.jar });
    assert.equal(g.data.properties["c1"], "Fatto");
    assert.equal(g.data.properties["c2"], 5);
  });

  await t.test("F4: ?parent_id= restituisce le righe del database con proprietà", async () => {
    const rows = await call(`/api/pages?workspace_id=${wsA.id}&parent_id=${dbId}`, { jar: A.jar });
    assert.equal(rows.status, 200);
    assert.ok(rows.data.length >= 1);
    assert.ok(rows.data.every((r) => r.parentId === dbId && r.properties && typeof r.properties === "object"));
  });
});

test("Commenti con @menzione, versioni, cestino", async (t) => {
  const A = await ownerLogin();
  const wsA = (await call("/api/workspaces", { jar: A.jar })).data[0];
  const page = (await call("/api/pages", { method: "POST", jar: A.jar, body: { workspace_id: wsA.id, title: `P commenti ${stamp}`, visibility: "WORKSPACE", content: [{ id: "b1", type: "paragraph", content: [{ type: "text", text: "v1", styles: {} }] }] } })).data.id;

  await t.test("commento con @menzione genera notifica 🔔 (nome composto)", async () => {
    // B viene aggiunto al workspace di A, poi A lo menziona nel commento
    await guestLogin(`cmtb-${stamp}@example.com`, `Reviewer ${stamp}`);
    const inv = await call("/api/users", { method: "POST", jar: A.jar, body: { workspace_id: wsA.id, email: `cmtb-${stamp}@example.com` } });
    assert.equal(inv.status, 200, "invito B nel workspace");
    const c = await call(`/api/pages/${page}/comments`, { method: "POST", jar: A.jar, body: { body: `@Reviewer ${stamp} questo è un test di menzione` } });
    assert.equal(c.status, 200);
    const list = await call(`/api/pages/${page}/comments`, { jar: A.jar });
    assert.ok(!list.data.some((c) => c.body.startsWith("🔔")), "niente più commenti finti per le notifiche");
    const bId = (await db.query(`SELECT id FROM "User" WHERE email = $1`, [`cmtb-${stamp}@example.com`])).rows[0].id;
    const n = (await db.query(`SELECT kind, text FROM notifications WHERE "userId" = $1`, [bId])).rows;
    assert.ok(n.some((x) => x.kind === "comment_mention" && x.text.includes("menzionato")), "notifica di menzione creata");
  });

  await t.test("modifica contenuto → snapshot versione; ripristino funziona", async () => {
    await call(`/api/pages/${page}`, { method: "PATCH", jar: A.jar, body: { content: [{ id: "b2", type: "paragraph", content: [{ type: "text", text: "v2", styles: {} }] }], force: true } });
    // gli snapshot sono raggruppati ogni ~10 minuti: invecchia l'ultimo per forzarne uno nuovo
    await db.query(`UPDATE page_versions SET "createdAt" = now() - interval '11 minutes' WHERE "pageId" = $1`, [page]);
    await call(`/api/pages/${page}`, { method: "PATCH", jar: A.jar, body: { content: [{ id: "b3", type: "paragraph", content: [{ type: "text", text: "v3", styles: {} }] }], force: true } });
    const vs = await call(`/api/pages/${page}/versions`, { jar: A.jar });
    assert.equal(vs.status, 200);
    assert.ok(vs.data.length >= 2, "almeno due versioni salvate");
    // le versioni sono in ordine desc: la seconda contiene lo snapshot con v2
    const previous = vs.data[1];
    const rs = await call(`/api/pages/${page}/versions`, { method: "POST", jar: A.jar, body: { versionId: previous.id } });
    assert.equal(rs.status, 200);
    const g = await call(`/api/pages/${page}`, { jar: A.jar });
    const content = JSON.stringify(g.data.content);
    assert.ok(content.includes("v2"), "contenuto ripristinato alla versione precedente");
  });

  await t.test("confronto versioni: righe aggiunte e rimosse", async () => {
    const vs = await call(`/api/pages/${page}/versions`, { jar: A.jar });
    const old = vs.data[vs.data.length - 1];
    await call(`/api/pages/${page}`, { method: "PATCH", jar: A.jar, body: { content: [
      { id: "d1", type: "heading", props: { level: 1 }, content: [{ type: "text", text: "Titolo nuovo", styles: {} }] },
      { id: "d2", type: "paragraph", content: [{ type: "text", text: "v2", styles: {} }] },
    ], force: true } });
    const cmp = await call(`/api/pages/${page}/versions/compare?a=${old.id}&b=current`, { jar: A.jar });
    assert.equal(cmp.status, 200);
    assert.ok(cmp.data.added >= 1, "almeno una riga aggiunta");
    assert.ok(cmp.data.ops.some((o) => o.op === "add" && o.text === "# Titolo nuovo"), "titolo aggiunto");
    assert.equal((await call(`/api/pages/${page}/versions/compare?a=${old.id}&b=nope`, { jar: A.jar })).status, 404);
    assert.equal((await call(`/api/pages/${page}/versions/compare?a=${old.id}&b=current`, {})).status, 401);
  });

  await t.test("thread di commenti: risposta, risoluzione, permessi", async () => {
    const root = await call(`/api/pages/${page}/comments`, { method: "POST", jar: A.jar, body: { body: "radice", blockId: "d2", quote: "v2" } });
    assert.equal(root.status, 200);
    assert.equal(root.data.blockId, "d2");
    const rep = await call(`/api/pages/${page}/comments`, { method: "POST", jar: A.jar, body: { body: "risposta", parentId: root.data.id, blockId: "x" } });
    assert.equal(rep.data.parentId, root.data.id);
    assert.equal(rep.data.blockId, null, "le risposte non hanno blocco proprio");
    const rep2 = await call(`/api/pages/${page}/comments`, { method: "POST", jar: A.jar, body: { body: "annidata", parentId: rep.data.id } });
    assert.equal(rep2.data.parentId, root.data.id, "le risposte si appiattiscono sul thread");
    const res = await call(`/api/pages/${page}/comments`, { method: "PATCH", jar: A.jar, body: { commentId: root.data.id, resolved: true } });
    assert.equal(res.data.resolved, true);
    const bad = await call(`/api/pages/${page}/comments`, { method: "PATCH", jar: A.jar, body: { commentId: rep.data.id, resolved: true } });
    assert.equal(bad.status, 400, "non si risolve una risposta");
    const del = await call(`/api/pages/${page}/comments?commentId=${root.data.id}`, { method: "DELETE", jar: A.jar });
    assert.equal(del.status, 200);
    const left = await call(`/api/pages/${page}/comments`, { jar: A.jar });
    assert.ok(!left.data.some((c) => c.id === rep.data.id || c.id === root.data.id), "thread eliminato con le risposte");
  });

  await t.test("blocchi sincronizzati: creazione, lettura, modifica, accesso", async () => {
    const cr = await call(`/api/synced`, { method: "POST", jar: A.jar, body: { workspaceId: wsA.id, content: [{ type: "paragraph", content: "ciao" }] } });
    assert.equal(cr.status, 200);
    const up = await call(`/api/synced/${cr.data.id}`, { method: "PATCH", jar: A.jar, body: { content: [{ type: "paragraph", content: "mondo" }] } });
    assert.equal(up.data.version, 2);
    const g = await call(`/api/synced/${cr.data.id}`, { jar: A.jar });
    assert.equal(g.data.content[0].content, "mondo");
    assert.equal((await call(`/api/synced`, { method: "POST", jar: A.jar, body: { workspaceId: "nope" } })).status, 403);
    assert.equal((await call(`/api/synced/${cr.data.id}`, {})).status, 401);
  });

  await t.test("anteprima link: solo utenti autenticati e niente rete interna", async () => {
    assert.equal((await call(`/api/link-preview?url=https://example.com`, {})).status, 401);
    const loc = await call(`/api/link-preview?url=${encodeURIComponent("http://127.0.0.1:8080/")}`, { jar: A.jar });
    assert.ok(loc.status >= 400, "localhost rifiutato");
    const bad = await call(`/api/link-preview?url=${encodeURIComponent("file:///etc/passwd")}`, { jar: A.jar });
    assert.ok(bad.status >= 400, "schema non http rifiutato");
  });

  await t.test("cestino: soft delete → visible in /api/trash → restore → purge", async () => {
    const del = await call(`/api/pages/${page}`, { method: "DELETE", jar: A.jar });
    assert.equal(del.status, 200);
    const trash = await call(`/api/trash?workspace_id=${wsA.id}`, { jar: A.jar });
    assert.ok(trash.data.some((i) => i.id === page), "pagina nel cestino");
    const list = await call(`/api/pages?workspace_id=${wsA.id}`, { jar: A.jar });
    assert.ok(!list.data.some((p) => p.id === page), "fuori dalla lista pagine");
    const res = await call("/api/trash", { method: "POST", jar: A.jar, body: { id: page } });
    assert.equal(res.status, 200);
    const list2 = await call(`/api/pages?workspace_id=${wsA.id}`, { jar: A.jar });
    assert.ok(list2.data.some((p) => p.id === page), "pagina ripristinata");
    await call(`/api/pages/${page}`, { method: "DELETE", jar: A.jar });
    const purge = await call(`/api/trash?id=${page}`, { method: "DELETE", jar: A.jar });
    assert.equal(purge.status, 200);
  });
});

test("Team: inviti, ruoli, membri", async (t) => {
  const A = await ownerLogin();
  // workspace dedicato: il limite di 3 persone non dipende dagli altri test
  const wsA = (await call("/api/workspaces", { method: "POST", jar: A.jar, body: { name: `Team ${stamp}` } })).data;
  const email = `nuovo-${stamp}@example.com`;
  let token = "";
  let invId = "";
  const newbie = jar();
  let newbieId = "";

  await t.test("invito: solo owner/admin, email non valida → 400, risposta con link", async () => {
    const bad = await call(`/api/workspaces/${wsA.id}/invitations`, { method: "POST", jar: A.jar, body: { email: "nonvalida", role: "EDITOR" } });
    assert.equal(bad.status, 400);
    const r = await call(`/api/workspaces/${wsA.id}/invitations`, { method: "POST", jar: A.jar, body: { email: email.toUpperCase(), role: "VIEWER" } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.email, email);
    assert.equal(r.data.emailSent, false, "senza RESEND_API_KEY non parte nessuna email");
    assert.match(r.data.url, /\/invite\/[\w-]+$/);
    token = r.data.url.split("/invite/")[1];
    invId = r.data.id;
    const list = await call(`/api/workspaces/${wsA.id}/members`, { jar: A.jar });
    assert.equal(list.data.myRole, "OWNER");
    assert.ok(list.data.invitations.some((i) => i.id === invId), "invito in attesa visibile");
  });

  await t.test("reinvito sostituisce il precedente; token vecchio non vale più", async () => {
    const r = await call(`/api/workspaces/${wsA.id}/invitations`, { method: "POST", jar: A.jar, body: { email, role: "VIEWER" } });
    assert.equal(r.status, 200);
    assert.equal((await call(`/api/invitations/${token}`)).status, 404);
    token = r.data.url.split("/invite/")[1];
    invId = r.data.id;
  });

  await t.test("pagina invito pubblica: dati dell'invito; token inventato → 404", async () => {
    const g = await call(`/api/invitations/${token}`);
    assert.equal(g.status, 200);
    assert.equal(g.data.email, email);
    assert.equal(g.data.role, "VIEWER");
    assert.equal(g.data.hasAccount, false);
    assert.equal((await call(`/api/invitations/inventato123`)).status, 404);
  });

  await t.test("accetta: crea l'account, entra come lettore, invito consumato", async () => {
    const short = await call(`/api/invitations/${token}`, { method: "POST", jar: newbie, body: { name: "Nuovo", password: "corta" } });
    assert.equal(short.status, 400);
    const r = await call(`/api/invitations/${token}`, { method: "POST", jar: newbie, body: { name: `Nuovo ${stamp}`, password: "password-nuova" } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.slug, wsA.slug);
    const u = await me(newbie);
    assert.equal(u.email, email);
    newbieId = u.id;
    const ws = (await call("/api/workspaces", { jar: newbie })).data;
    assert.deepEqual(ws.map((w) => [w.id, w.role]), [[wsA.id, "VIEWER"]]);
    const nA = await call("/api/notifications", { jar: A.jar });
    assert.ok(nA.data.items.some((x) => x.kind === "joined" && x.text.includes(`Nuovo ${stamp}`)), "chi invita viene avvisato");
    assert.equal((await call(`/api/invitations/${token}`)).status, 404, "invito usato");
    const again = await call(`/api/workspaces/${wsA.id}/invitations`, { method: "POST", jar: A.jar, body: { email, role: "EDITOR" } });
    assert.equal(again.status, 409, "già membro");
  });

  await t.test("lettore: legge le pagine del workspace ma non modifica né crea; non gestisce membri", async () => {
    const p = (await call("/api/pages", { method: "POST", jar: A.jar, body: { workspace_id: wsA.id, title: `Team ${stamp}`, visibility: "WORKSPACE" } })).data.id;
    const g = await call(`/api/pages/${p}`, { jar: newbie });
    assert.equal(g.status, 200);
    assert.equal(g.data.canWrite, false);
    const w = await call(`/api/pages/${p}`, { method: "PATCH", jar: newbie, body: { title: "no", force: true } });
    assert.equal(w.status, 403);
    const c = await call("/api/pages", { method: "POST", jar: newbie, body: { workspace_id: wsA.id, title: "mia" } });
    assert.equal(c.status, 403, "il lettore non crea pagine");
    const sub = await call("/api/pages", { method: "POST", jar: newbie, body: { workspace_id: wsA.id, parent_id: p, title: "sotto" } });
    assert.equal(sub.status, 403);
    const list = (await call(`/api/pages?workspace_id=${wsA.id}`, { jar: newbie })).data;
    assert.equal(list.find((x) => x.id === p)?.canWrite, false);
    const inv = await call(`/api/workspaces/${wsA.id}/invitations`, { method: "POST", jar: newbie, body: { email: `x-${stamp}@example.com` } });
    assert.equal(inv.status, 403);
    const m = await call(`/api/workspaces/${wsA.id}/members`, { jar: newbie });
    assert.equal(m.status, 200);
    assert.deepEqual(m.data.invitations, [], "il lettore non vede gli inviti");
    // condivisione puntuale come EDITOR su una pagina RESTRICTED: può modificarla
    const r = (await call("/api/pages", { method: "POST", jar: A.jar, body: { workspace_id: wsA.id, title: `Solo per te ${stamp}`, visibility: "RESTRICTED" } })).data.id;
    assert.equal((await call(`/api/pages/${r}/permissions`, { method: "POST", jar: A.jar, body: { email, accessLevel: "EDITOR" } })).status, 200);
    assert.equal((await call(`/api/pages/${r}`, { method: "PATCH", jar: newbie, body: { title: "ok", force: true } })).status, 200);
    // chi non è il creatore revoca l'ultimo invitato: la pagina torna privata, mai visibile a tutto il workspace
    const r2 = (await call("/api/pages", { method: "POST", jar: A.jar, body: { workspace_id: wsA.id, title: `Revoca ${stamp}`, visibility: "RESTRICTED" } })).data.id;
    assert.equal((await call(`/api/pages/${r2}/permissions`, { method: "POST", jar: A.jar, body: { email, accessLevel: "EDITOR" } })).status, 200);
    assert.equal((await call(`/api/pages/${r2}/permissions?user_id=${newbieId}`, { method: "DELETE", jar: newbie })).status, 200);
    const vis = (await db.query(`SELECT visibility FROM pages WHERE id = $1`, [r2])).rows[0].visibility;
    assert.equal(vis, "PRIVATE", "niente escalation RESTRICTED → WORKSPACE");
  });

  await t.test("cambio ruolo a editor → può modificare; il proprietario non si tocca", async () => {
    const up = await call(`/api/workspaces/${wsA.id}/members`, { method: "PATCH", jar: A.jar, body: { userId: newbieId, role: "EDITOR" } });
    assert.equal(up.status, 200);
    const p = (await call("/api/pages", { method: "POST", jar: newbie, body: { workspace_id: wsA.id, title: `Da editor ${stamp}` } }));
    assert.equal(p.status, 200, "l'editor crea pagine");
    const own = await call(`/api/workspaces/${wsA.id}/members`, { method: "PATCH", jar: A.jar, body: { userId: A.user.id, role: "VIEWER" } });
    assert.equal(own.status, 400);
    const rm = await call(`/api/workspaces/${wsA.id}/members?user_id=${A.user.id}`, { method: "DELETE", jar: newbie });
    assert.equal(rm.status, 400, "il proprietario non può essere rimosso");
  });

  await t.test("admin: invita editor/lettori ma non nomina admin né tocca altri admin", async () => {
    await call(`/api/workspaces/${wsA.id}/members`, { method: "PATCH", jar: A.jar, body: { userId: newbieId, role: "ADMIN" } });
    const okInv = await call(`/api/workspaces/${wsA.id}/invitations`, { method: "POST", jar: newbie, body: { email: `amico-${stamp}@example.com`, role: "EDITOR" } });
    assert.equal(okInv.status, 200);
    const adm = await call(`/api/workspaces/${wsA.id}/invitations`, { method: "POST", jar: newbie, body: { email: `boss-${stamp}@example.com`, role: "ADMIN" } });
    assert.equal(adm.status, 403);
    const rev = await call(`/api/workspaces/${wsA.id}/invitations?id=${okInv.data.id}`, { method: "DELETE", jar: newbie });
    assert.equal(rev.status, 200);
    assert.equal((await call(`/api/invitations/${okInv.data.url.split("/invite/")[1]}`)).status, 404, "invito revocato");
  });

  await t.test("account esistente: deve accedere; email diversa → 403; rimozione toglie le condivisioni", async () => {
    const other = await guestLogin(`altro-${stamp}@example.com`, `Altro ${stamp}`);
    const r = await call(`/api/workspaces/${wsA.id}/invitations`, { method: "POST", jar: A.jar, body: { email: `altro-${stamp}@example.com`, role: "EDITOR" } });
    const tk = r.data.url.split("/invite/")[1];
    assert.equal((await call(`/api/invitations/${tk}`)).data.hasAccount, true);
    const anon = await call(`/api/invitations/${tk}`, { method: "POST", jar: jar(), body: { name: "x", password: "password-xx" } });
    assert.equal(anon.status, 409);
    const wrong = await call(`/api/invitations/${tk}`, { method: "POST", jar: newbie, body: {} });
    assert.equal(wrong.status, 403);
    const ok = await call(`/api/invitations/${tk}`, { method: "POST", jar: other.jar, body: {} });
    assert.equal(ok.status, 200);
    const full = await call(`/api/workspaces/${wsA.id}/invitations`, { method: "POST", jar: A.jar, body: { email: `quarto-${stamp}@example.com`, role: "VIEWER" } });
    assert.equal(full.status, 400, "massimo 3 persone per workspace");
    // rimozione del membro (dal proprietario): niente più accesso né condivisioni
    const before = Number((await db.query(`SELECT count(*) FROM page_permissions WHERE "userId" = $1`, [newbieId])).rows[0].count);
    assert.ok(before >= 1);
    const rm = await call(`/api/workspaces/${wsA.id}/members?user_id=${newbieId}`, { method: "DELETE", jar: A.jar });
    assert.equal(rm.status, 200);
    const after = Number((await db.query(`SELECT count(*) FROM page_permissions WHERE "userId" = $1`, [newbieId])).rows[0].count);
    assert.equal(after, 0);
    assert.equal((await call(`/api/pages?workspace_id=${wsA.id}`, { jar: newbie })).status, 403);
    // uscita volontaria
    const leave = await call(`/api/workspaces/${wsA.id}/members?user_id=${other.user.id}`, { method: "DELETE", jar: other.jar });
    assert.equal(leave.status, 200);
  });
});

test("Notifiche: menzioni nella pagina, risposte, lettura", async (t) => {
  const A = await ownerLogin();
  const ws = (await call("/api/workspaces", { method: "POST", jar: A.jar, body: { name: `Notifiche ${stamp}` } })).data;
  const B = await guestLogin(`notif-${stamp}@example.com`, `Notifo ${stamp}`);
  assert.equal((await call("/api/users", { method: "POST", jar: A.jar, body: { workspace_id: ws.id, email: B.user.email, role: "EDITOR" } })).status, 200);
  const page = (await call("/api/pages", { method: "POST", jar: A.jar, body: { workspace_id: ws.id, title: `Con menzione ${stamp}` } })).data.id;
  const mention = { type: "paragraph", content: [{ type: "text", text: "ciao ", styles: {} }, { type: "mention", props: { userId: B.user.id, user: B.user.name } }] };

  await t.test("menzione @persona nel testo della pagina → una notifica (non ripetuta ai salvataggi successivi)", async () => {
    await call(`/api/pages/${page}`, { method: "PATCH", jar: A.jar, body: { content: [mention], force: true } });
    await call(`/api/pages/${page}`, { method: "PATCH", jar: A.jar, body: { content: [mention, { type: "paragraph", content: "altro" }], force: true } });
    const r = await call("/api/notifications", { jar: B.jar });
    assert.equal(r.status, 200);
    const mine = r.data.items.filter((x) => x.kind === "mention" && x.pageId === page);
    assert.equal(mine.length, 1);
    assert.ok(r.data.unread >= 1);
    assert.equal(mine[0].workspaceSlug, ws.slug);
  });

  await t.test("menzione di chi non può leggere la pagina → nessuna notifica", async () => {
    const priv = (await call("/api/pages", { method: "POST", jar: A.jar, body: { workspace_id: ws.id, title: "segreta", visibility: "PRIVATE" } })).data.id;
    await call(`/api/pages/${priv}`, { method: "PATCH", jar: A.jar, body: { content: [mention], force: true } });
    const r = await call("/api/notifications", { jar: B.jar });
    assert.ok(!r.data.items.some((x) => x.pageId === priv));
  });

  await t.test("risposta in un thread → notifica a chi aveva scritto", async () => {
    const root = await call(`/api/pages/${page}/comments`, { method: "POST", jar: B.jar, body: { body: "domanda" } });
    await call(`/api/pages/${page}/comments`, { method: "POST", jar: A.jar, body: { body: "risposta", parentId: root.data.id } });
    const r = await call("/api/notifications", { jar: B.jar });
    assert.ok(r.data.items.some((x) => x.kind === "reply"));
    const ra = await call("/api/notifications", { jar: A.jar });
    assert.ok(!ra.data.items.some((x) => x.kind === "reply" && x.pageId === page), "nessuna notifica a se stessi");
  });

  await t.test("segna come letta una / tutte; non si toccano quelle altrui", async () => {
    const r = await call("/api/notifications", { jar: B.jar });
    const first = r.data.items[0].id;
    await call("/api/notifications", { method: "PATCH", jar: A.jar, body: { ids: [first] } });
    assert.equal((await call("/api/notifications", { jar: B.jar })).data.items[0].read, false, "A non legge le notifiche di B");
    await call("/api/notifications", { method: "PATCH", jar: B.jar, body: { ids: [first] } });
    assert.equal((await call("/api/notifications", { jar: B.jar })).data.items.find((x) => x.id === first).read, true);
    await call("/api/notifications", { method: "PATCH", jar: B.jar, body: {} });
    assert.equal((await call("/api/notifications", { jar: B.jar })).data.unread, 0);
    assert.equal((await call("/api/notifications")).status, 401);
  });
});

test("Hub e utenti", async (t) => {
  const A = await ownerLogin();
  const wsA = (await call("/api/workspaces", { jar: A.jar })).data[0];
  const db = (await call("/api/pages", { method: "POST", jar: A.jar, body: { workspace_id: wsA.id, title: `HubDB ${stamp}`, is_database: true, database_schema: [{ id: "c1", name: "Assegnatario", type: "user" }] } })).data.id;
  const row = await call("/api/pages", { method: "POST", jar: A.jar, body: { workspace_id: wsA.id, parent_id: db, title: "task per me", properties: { c1: `Hubber ${stamp}` } } });
  await call(`/api/pages/${row.data.id}`, { method: "PATCH", jar: A.jar, body: { assigneeId: A.user.id, force: true } });
  await t.test("GET /api/hub include le righe assegnate", async () => {
    const h = await call("/api/hub", { jar: A.jar });
    assert.equal(h.status, 200);
    assert.ok(h.data.assigned.some((i) => i.title === "task per me"), "task assegnata nell'Hub");
  });
  await t.test("GET /api/users elenca i membri del workspace", async () => {
    const u = await call(`/api/users?workspace_id=${wsA.id}`, { jar: A.jar });
    assert.equal(u.status, 200);
    assert.ok(u.data.length >= 1);
  });
});

test("MCP Server (JSON-RPC)", async (t) => {
  const A = await ownerLogin();
  const wsA = (await call("/api/workspaces", { jar: A.jar })).data[0];
  const tok = await call("/api/tokens", { method: "POST", jar: A.jar, body: { name: "test" } });
  const bearer = tok.data.token;
  let pageId = "";

  await t.test("401 senza Bearer", async () => {
    const { status } = await jsonrpc("invalid", "tools/list");
    assert.equal(status, 401);
  });

  await t.test("initialize + tools/list → 48 tools", async () => {
    const init = await jsonrpc(bearer, "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "0" } });
    assert.equal(init.status, 200);
    assert.equal(init.data.result.protocolVersion, "2025-03-26");
    const tools = await jsonrpc(bearer, "tools/list");
    assert.equal(tools.data.result.tools.length, 48);
  });

  await t.test("create_page con markdown + children ricorsivi", async () => {
    const r = await jsonrpc(bearer, "tools/call", {
      name: "create_page",
      arguments: {
        workspace_id: wsA.id,
        title: `MCP pagina ${stamp}`,
        markdown_content: "# Titolo\n- punto uno\n- [x] fatto",
        children: [{ title: "Figlia MCP", markdown_content: "contenuto figlia" }],
      },
    });
    assert.equal(r.status, 200);
    const text = r.data.result.content[0].text;
    pageId = JSON.parse(text).id;
    assert.ok(pageId, "pagina creata via MCP");
    const g = await call(`/api/pages/${pageId}`, { jar: A.jar });
    assert.ok(JSON.stringify(g.data.content).includes("Titolo"), "markdown convertito in blocchi");
    const list = await call(`/api/pages?workspace_id=${wsA.id}`, { jar: A.jar });
    assert.ok(list.data.some((p) => p.title === "Figlia MCP"), "figlia creata");
  });

  await t.test("search_pages / get_page / update_page / list_workspaces", async () => {
    const s = await jsonrpc(bearer, "tools/call", { name: "search_pages", arguments: { workspace_id: wsA.id, query: `MCP pagina ${stamp}` } });
    assert.ok(JSON.stringify(s.data.result).includes(pageId), "search trova la pagina");
    const gp = await jsonrpc(bearer, "tools/call", { name: "get_page", arguments: { page_id: pageId } });
    assert.ok(JSON.stringify(gp.data.result).includes("# Titolo"), "get_page restituisce markdown");
    const v = await call(`/api/pages/${pageId}`, { jar: A.jar });
    const up = await jsonrpc(bearer, "tools/call", { name: "update_page", arguments: { page_id: pageId, markdown_content: "# Aggiornata", expected_version: v.data.version } });
    assert.ok(!up.data.result.isError, "update riuscito");
    const conflict = await jsonrpc(bearer, "tools/call", { name: "update_page", arguments: { page_id: pageId, markdown_content: "# x", expected_version: 1 } });
    assert.ok(JSON.stringify(conflict.data.result).includes("Conflitto") || conflict.data.result.isError === true, "409/errore su versione non attuale");
    const lw = await jsonrpc(bearer, "tools/call", { name: "list_workspaces", arguments: {} });
    assert.ok(JSON.stringify(lw.data.result).includes(wsA.id), "list_workspaces ok");
  });

  await t.test("create_database via MCP", async () => {
    const r = await jsonrpc(bearer, "tools/call", {
      name: "create_database",
      arguments: {
        workspace_id: wsA.id,
        title: `MCP DB ${stamp}`,
        schema: [{ name: "Stato", type: "select", options: ["Da fare", "Fatto"] }],
      },
    });
    assert.equal(r.status, 200);
    assert.ok(JSON.stringify(r.data.result).includes("id"), "database creato");
  });

  await t.test("token nell'URL, notifiche 202, righe di database, append_content", async () => {
    const r = await fetch(`${BASE}/api/mcp?token=${bearer}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) });
    assert.equal(r.status, 200, "token in query accettato");
    const n = await fetch(`${BASE}/api/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}` }, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) });
    assert.equal(n.status, 202);
    const bad = await fetch(`${BASE}/api/mcp?token=ncl_sbagliato`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(bad.status, 401);
    const call2 = async (name, args) => (await jsonrpc(bearer, "tools/call", { name, arguments: args })).data.result;
    const db = JSON.parse((await call2("create_database", { workspace_id: wsA.id, title: `Tasks ${stamp}`, schema: [{ name: "Stato", type: "select", options: ["Da fare", "Fatto"] }, { name: "Punti", type: "number" }] })).content[0].text);
    const row = JSON.parse((await call2("create_page", { parent_id: db.id, title: "Riga uno", properties: { Stato: "Da fare", Punti: 3 } })).content[0].text);
    const wrong = await call2("create_page", { parent_id: db.id, title: "x", properties: { Stato: "Boh" } });
    assert.equal(wrong.isError, true, "opzione select non valida rifiutata");
    await call2("update_page", { page_id: row.id, properties: { Stato: "Fatto" } });
    const g = JSON.parse((await call2("get_page", { page_id: db.id })).content[0].text);
    assert.equal(g.rows[0].properties.Stato, "Fatto");
    assert.equal(g.rows[0].properties.Punti, 3, "proprietà unite, non sostituite");
    const ld = JSON.parse((await call2("list_databases", { workspace_id: wsA.id })).content[0].text);
    assert.ok(ld.some((d) => d.id === db.id));
    await call2("append_content", { page_id: pageId, markdown_content: "Coda aggiunta" });
    const gp = JSON.parse((await call2("get_page", { page_id: pageId })).content[0].text);
    assert.ok(gp.markdown.includes("# Aggiornata") && gp.markdown.includes("Coda aggiunta"));
    const s = JSON.parse((await call2("search_pages", { query: "Coda aggiunta" })).content[0].text);
    assert.ok(s.some((p) => p.id === pageId), "ricerca nel contenuto");
  });

  await t.test("privacy via MCP: pagina privata di A è invisibile... per B, visibile per A", async () => {
    const B = await guestLogin(`mcpb-${stamp}@example.com`, `McpB ${stamp}`);
    const tokB = await call("/api/tokens", { method: "POST", jar: B.jar, body: { name: "b" } });
    const rB = await jsonrpc(tokB.data.token, "tools/call", { name: "get_page", arguments: { page_id: pageId } });
    assert.ok(
      rB.data.result.isError === true && JSON.stringify(rB.data.result).toLowerCase().includes("accesso negato"),
      "B non accede alla pagina privata di A"
    );
    const rA = await jsonrpc(bearer, "tools/call", { name: "get_page", arguments: { page_id: pageId } });
    assert.ok(!rA.data.result.isError, "A accede alla propria pagina");
  });
});

test("MCP: schema, cestino, spostamenti, viste, commenti, versioni, condivisione, file", async (t) => {
  const A = await ownerLogin();
  const wsA = (await call("/api/workspaces", { jar: A.jar })).data[0];
  const bearer = (await call("/api/tokens", { method: "POST", jar: A.jar, body: { name: "ext" } })).data.token;
  const tool = async (name, args) => {
    const r = (await jsonrpc(bearer, "tools/call", { name, arguments: args })).data.result;
    const text = r.content[0].text;
    return r.isError ? { error: text } : JSON.parse(text);
  };
  let dbId = "", rowId = "";

  await t.test("colonne: aggiungi, rinomina, converti tipo, rinomina opzione, elimina", async () => {
    dbId = (await tool("create_database", { workspace_id: wsA.id, title: `Ext DB ${stamp}`, schema: [{ name: "Stato", type: "select", options: ["Da fare", "Fatto"] }] })).id;
    rowId = (await tool("create_page", { parent_id: dbId, title: "R1", properties: { Stato: "Da fare" } })).id;
    const add = await tool("add_column", { database_id: dbId, name: "Punti", type: "number" });
    assert.equal(add.column.name, "Punti");
    assert.ok((await tool("add_column", { database_id: dbId, name: "punti", type: "text" })).error, "nome duplicato rifiutato");
    await tool("update_column", { database_id: dbId, column: "Stato", option_renames: { "Da fare": "Todo" }, options: ["Todo", "Fatto"] });
    let g = await tool("get_page", { page_id: dbId });
    assert.equal(g.rows[0].properties.Stato, "Todo", "il valore segue la rinomina dell'opzione");
    await tool("update_column", { database_id: dbId, column: "Punti", name: "Voto" });
    await tool("update_page", { page_id: rowId, properties: { Voto: 7 } });
    await tool("update_column", { database_id: dbId, column: "Voto", type: "text" });
    g = await tool("get_page", { page_id: dbId });
    assert.equal(g.rows[0].properties.Voto, "7", "conversione number → text");
    assert.ok(g.columns.some((c) => c.name === "Voto" && c.type === "text"));
    const del = await tool("delete_column", { database_id: dbId, column: "Voto" });
    assert.equal(del.removed, "Voto");
    g = await tool("get_page", { page_id: dbId });
    assert.ok(!g.columns.some((c) => c.name === "Voto") && !("Voto" in g.rows[0].properties));
  });

  await t.test("viste: leggi e sostituisci; valori non validi rifiutati", async () => {
    const ok = await tool("set_database_views", { database_id: dbId, views: [{ id: "v1", name: "Tabella", type: "table" }, { id: "v2", name: "Board", type: "board", groupBy: "Stato" }] });
    assert.ok(ok.ok);
    assert.equal((await tool("get_database_views", { database_id: dbId })).views.length, 2);
    assert.ok((await tool("set_database_views", { database_id: dbId, views: [{ id: "v1", name: "x", type: "boh" }] })).error);
    assert.ok((await tool("set_database_views", { database_id: dbId, views: [{ id: "v1", name: "a", type: "table" }, { id: "v1", name: "b", type: "table" }] })).error, "id duplicati");
    // rinominare la colonna segue nelle viste
    await tool("update_column", { database_id: dbId, column: "Stato", name: "Fase" });
    assert.equal((await tool("get_database_views", { database_id: dbId })).views[0].groupBy, undefined);
    assert.equal((await tool("get_database_views", { database_id: dbId })).views[1].groupBy, "Fase");
  });

  let a = "", b = "", c = "";
  await t.test("sposta e riordina pagine", async () => {
    const root = (await tool("create_page", { workspace_id: wsA.id, title: `Radice ${stamp}` })).id;
    a = (await tool("create_page", { workspace_id: wsA.id, parent_id: root, title: "A" })).id;
    b = (await tool("create_page", { workspace_id: wsA.id, parent_id: root, title: "B" })).id;
    c = (await tool("create_page", { workspace_id: wsA.id, title: "C fuori" })).id;
    await tool("reorder_pages", { parent_id: root, ordered_ids: [b, a] });
    let g = await tool("get_page", { page_id: root });
    assert.deepEqual(g.subpages.map((x) => x.title), ["B", "A"]);
    await tool("move_page", { page_id: c, parent_id: root, before_id: b });
    g = await tool("get_page", { page_id: root });
    assert.deepEqual(g.subpages.map((x) => x.title), ["C fuori", "B", "A"]);
    await tool("move_page", { page_id: c });
    g = await tool("get_page", { page_id: root });
    assert.deepEqual(g.subpages.map((x) => x.title), ["B", "A", "C fuori"], "senza before_id va in fondo");
    assert.ok((await tool("move_page", { page_id: root, parent_id: a })).error, "niente cicli");
    await tool("move_page", { page_id: c, parent_id: null });
    assert.equal((await tool("get_page", { page_id: c })).parent_id, null);
  });

  await t.test("cestino: elimina, elenca, ripristina, elimina definitivamente", async () => {
    const d = await tool("delete_page", { page_id: a });
    assert.ok(d.ok);
    assert.ok((await tool("get_page", { page_id: a })).error, "pagina nel cestino non leggibile");
    assert.ok((await tool("list_trash", { workspace_id: wsA.id })).some((p) => p.id === a));
    assert.ok((await tool("purge_page", { page_id: b })).error, "non si elimina definitivamente una pagina fuori dal cestino");
    await tool("restore_page", { page_id: a });
    assert.equal((await tool("get_page", { page_id: a })).title, "A");
    await tool("delete_page", { page_id: a });
    assert.ok((await tool("purge_page", { page_id: a })).ok);
    assert.ok(!(await tool("list_trash", { workspace_id: wsA.id })).some((p) => p.id === a));
  });

  await t.test("commenti: thread, risolvi, elimina", async () => {
    const cm = await tool("add_comment", { page_id: b, body: "primo" });
    const rep = await tool("add_comment", { page_id: b, body: "risposta", parent_id: cm.id });
    assert.equal(rep.parent_id, cm.id);
    await tool("resolve_comment", { page_id: b, comment_id: cm.id });
    const list = await tool("list_comments", { page_id: b });
    assert.equal(list.length, 2);
    assert.equal(list.find((x) => x.id === cm.id).resolved, true);
    assert.ok((await tool("resolve_comment", { page_id: b, comment_id: rep.id })).error, "si risolve solo il thread");
    await tool("delete_comment", { page_id: b, comment_id: cm.id });
    assert.equal((await tool("list_comments", { page_id: b })).length, 0);
  });

  await t.test("versioni: elenca, leggi, ripristina", async () => {
    await tool("update_page", { page_id: b, markdown_content: "versione uno" });
    await tool("update_page", { page_id: b, markdown_content: "versione due" });
    const vs = await tool("list_versions", { page_id: b });
    assert.ok(vs.length >= 2);
    const old = vs[vs.length - 1];
    assert.ok((await tool("get_version", { page_id: b, version_id: old.id })).markdown.includes("versione uno"));
    await tool("restore_version", { page_id: b, version_id: old.id });
    assert.ok((await tool("get_page", { page_id: b })).markdown.includes("versione uno"));
  });

  await t.test("condivisione: share, permessi, unshare, visibilità, link pubblico", async () => {
    const email = `ext-${stamp}@example.com`;
    const G = await guestLogin(email, `Ext ${stamp}`);
    assert.ok((await tool("share_page", { page_id: b, email })).error, "fuori dal workspace: rifiutato");
    await db.query(`INSERT INTO workspace_members ("workspaceId", "userId", role) VALUES ($1, $2, 'EDITOR')`, [wsA.id, G.user.id]);
    const sh = await tool("share_page", { page_id: b, email, access_level: "VIEWER" });
    assert.equal(sh.visibility, "RESTRICTED", JSON.stringify(sh));
    const p = await tool("get_permissions", { page_id: b });
    assert.equal(p.visibility, "RESTRICTED");
    assert.ok(p.shared_with.some((x) => x.email === email && x.access_level === "VIEWER"));
    assert.equal((await call(`/api/pages/${b}`, { jar: G.jar })).status, 200, "l'invitato legge");
    const un = await tool("unshare_page", { page_id: b, email });
    assert.equal(un.visibility, "PRIVATE");
    assert.equal((await call(`/api/pages/${b}`, { jar: G.jar })).status, 403);
    await tool("set_visibility", { page_id: b, visibility: "WORKSPACE" });
    assert.equal((await call(`/api/pages/${b}`, { jar: G.jar })).status, 200);
    assert.ok((await tool("set_visibility", { page_id: b, visibility: "BOH" })).error);
    const pub = await tool("set_public_link", { page_id: b });
    assert.match(pub.public_url, /\/p\/[a-f0-9]{32}$/);
    assert.equal((await fetch(`${BASE}/p/${pub.public_url.split("/p/")[1]}`)).status, 200);
    await tool("set_public_link", { page_id: b, enabled: false });
    assert.equal((await fetch(`${BASE}/p/${pub.public_url.split("/p/")[1]}`)).status, 404);
  });

  await t.test("backlink, blocco sincronizzato, file", async () => {
    const linker = (await tool("create_page", { workspace_id: wsA.id, title: "Con link" })).id;
    await call(`/api/pages/${linker}`, { method: "PATCH", jar: A.jar, body: { contentAppend: [{ id: "l1", type: "paragraph", content: [{ type: "pageLink", props: { pageId: b } }] }] } });
    const bl = await tool("get_backlinks", { page_id: b });
    assert.ok(bl.some((x) => x.id === linker));
    const sb = await tool("create_synced_block", { workspace_id: wsA.id, markdown_content: "# Condiviso" });
    assert.ok((await tool("get_synced_block", { synced_block_id: sb.id })).markdown.includes("Condiviso"));
    const up = await tool("update_synced_block", { synced_block_id: sb.id, markdown_content: "Nuovo testo" });
    assert.equal(up.version, 2);
    const f = await tool("upload_file", { page_id: b, name: "nota.txt", mime: "text/plain", data_base64: Buffer.from("ciao").toString("base64"), append_to_page: true });
    assert.equal(f.size, 4);
    const dl = await fetch(BASE + f.url, { headers: { Cookie: A.jar.header() } });
    assert.equal(await dl.text(), "ciao");
    assert.ok((await tool("get_page", { page_id: b })).markdown.includes(f.url), "link al file in pagina");
    assert.ok((await tool("upload_file", { page_id: b, name: "x", data_base64: Buffer.alloc(4 * 1024 * 1024 + 1).toString("base64") })).error, "oltre 4 MB rifiutato");
  });

  await t.test("Database come Notion: colori, gruppi, relazioni bidirezionali, formule, utenti, query", async () => {
    const db = await tool("create_database", {
      workspace_id: wsA.id, title: `Task ${stamp}`,
      schema: [
        { name: "Stato", type: "status", options: [{ label: "To do", color: "red", group: "todo" }, { label: "In progress", color: "blue", group: "in_progress" }, { label: "Done", color: "#00aa00", group: "done" }] },
        { name: "Priorità", type: "select", options: ["Alta", "Bassa"] },
        { name: "Carico", type: "number" }, { name: "Serie", type: "number" },
        { name: "Volume", type: "formula", formula: 'prop("Carico") * prop("Serie")' },
        { name: "Chi", type: "user" },
      ],
    });
    assert.ok(!db.error, db.error);
    const stato = db.columns.find((c) => c.name === "Stato");
    assert.deepEqual(stato.options.map((o) => [o.label, o.color, o.group]), [["To do", "#d44c47", "todo"], ["In progress", "#337ea9", "in_progress"], ["Done", "#00aa00", "done"]]);
    assert.ok((await tool("create_database", { workspace_id: wsA.id, title: "x", schema: [{ name: "S", type: "select", options: [{ label: "A", color: "verdolino" }] }] })).error, "colore non valido rifiutato");

    // relazione bidirezionale sullo stesso database: Sotto-task ↔ Task padre
    const add = await tool("add_column", { database_id: db.id, name: "Sotto-task", type: "relation", relation_database_id: db.id, two_way: true, reverse_name: "Task padre" });
    assert.equal(add.column.two_way, true);
    assert.equal(add.reverse_column.name, "Task padre");
    const padre = (await tool("create_page", { parent_id: db.id, title: "Padre", properties: { Stato: "In progress", Carico: 40, Serie: 3, Chi: "me", "Priorità": "Alta" } })).id;
    const figlio = (await tool("create_page", { parent_id: db.id, title: "Figlio", properties: { Stato: "To do", "Priorità": "Bassa" } })).id;
    await tool("update_page", { page_id: padre, properties: { "Sotto-task": ["Figlio"] } }); // anche per titolo
    let f = await tool("get_page", { page_id: figlio });
    assert.deepEqual(f.properties["Task padre"], [{ id: padre, title: "Padre" }], "la colonna inversa si aggiorna da sola");
    // dall'altra parte, via REST (come fa l'interfaccia)
    const altro = (await tool("create_page", { parent_id: db.id, title: "Altro" })).id;
    const cols = (await call(`/api/pages/${db.id}`, { jar: A.jar })).data.databaseSchema;
    const padreCol = cols.find((c) => c.name === "Task padre").id;
    await call(`/api/pages/${altro}`, { method: "PATCH", jar: A.jar, body: { propertiesPatch: { [padreCol]: [padre] } } });
    let p = await tool("get_page", { page_id: padre });
    assert.deepEqual(p.properties["Sotto-task"].map((x) => x.title).sort(), ["Altro", "Figlio"]);
    await tool("update_page", { page_id: padre, properties: { "Sotto-task": [altro] } });
    f = await tool("get_page", { page_id: figlio });
    assert.ok(!f.properties["Task padre"], "togliendo il collegamento sparisce anche dall'altra parte");

    // formula calcolata, utente risolto, ID
    assert.equal(p.properties.Volume, 120, "valore della formula");
    assert.equal(p.properties.Chi, (await me(A.jar)).name, "«me» diventa il nome del membro");
    assert.ok((await tool("update_page", { page_id: padre, properties: { Chi: "sconosciuto@example.com" } })).error, "utente fuori dal workspace rifiutato");
    assert.ok((await tool("update_page", { page_id: padre, properties: { Volume: 3 } })).error, "formula non impostabile");

    // query con filtri, ordinamenti e viste
    let q = await tool("query_database", { database_id: db.id, filters: [{ column: "Stato", op: "is_not", value: "Done" }], sorts: [{ column: "Titolo", dir: "desc" }] });
    assert.deepEqual(q.rows.map((r) => r.title), ["Padre", "Figlio", "Altro"]);
    q = await tool("query_database", { database_id: db.id, filters: [{ column: "Carico", op: "gt", value: 10 }] });
    assert.deepEqual(q.rows.map((r) => r.title), ["Padre"]);
    assert.equal(q.rows[0].properties.Volume, 120);
    q = await tool("query_database", { database_id: db.id, limit: 2 });
    assert.equal(q.total, 3);
    assert.equal(q.has_more, true);
    assert.ok((await tool("query_database", { database_id: db.id, filters: [{ column: "Nope", op: "is", value: "x" }] })).error, "colonna sconosciuta");
    assert.ok((await tool("query_database", { database_id: db.id, filters: [{ column: "Carico", op: "contains", value: "x" }] })).error, "operatore non valido per il tipo");
    await tool("set_database_views", { database_id: db.id, views: [{ id: "v1", name: "Alta", type: "board", groupBy: "Stato", filters: [{ col: "Priorità", op: "is", value: "Alta" }] }] });
    q = await tool("query_database", { database_id: db.id, view: "Alta" });
    assert.deepEqual(q.rows.map((r) => r.title), ["Padre"]);
    assert.ok((await tool("set_database_views", { database_id: db.id, views: [{ id: "v1", name: "X", type: "table", filters: [{ col: "Nope", op: "is", value: "x" }] }] })).error, "vista con colonna sconosciuta rifiutata");

    // relazione tra due database resa bidirezionale dopo: i collegamenti esistenti si copiano
    const es = await tool("create_database", { workspace_id: wsA.id, title: `Esercizi ${stamp}`, schema: [] });
    const reg = await tool("create_database", { workspace_id: wsA.id, title: `Registro ${stamp}`, schema: [{ name: "Esercizio", type: "relation", relation_database_id: es.id }] });
    const panca = (await tool("create_page", { parent_id: es.id, title: "Panca" })).id;
    const s1 = (await tool("create_page", { parent_id: reg.id, title: "S1", properties: { Esercizio: [panca] } })).id;
    const up = await tool("update_column", { database_id: reg.id, column: "Esercizio", two_way: true, reverse_name: "Registro" });
    assert.equal(up.reverse_column.database_id, es.id);
    assert.deepEqual((await tool("get_page", { page_id: panca })).properties.Registro, [{ id: s1, title: "S1" }]);
    // dall'interfaccia: POST /api/pages/:id/schema rende bidirezionale una relazione
    const libri = await tool("create_database", { workspace_id: wsA.id, title: `Libri ${stamp}`, schema: [] });
    const note = await tool("create_database", { workspace_id: wsA.id, title: `Note ${stamp}`, schema: [{ name: "Libro", type: "relation", relation_database_id: libri.id }] });
    const libroCol = (await call(`/api/pages/${note.id}`, { jar: A.jar })).data.databaseSchema.find((c) => c.name === "Libro").id;
    const tw = await call(`/api/pages/${note.id}/schema`, { method: "POST", jar: A.jar, body: { columnId: libroCol, reverseName: "Note" } });
    assert.equal(tw.status, 200);
    assert.equal(tw.data.twin.name, "Note");
    assert.equal((await call(`/api/pages/${note.id}/schema`, { method: "POST", jar: A.jar, body: { columnId: libroCol, reverseName: "Ancora" } })).status, 409, "già bidirezionale");
    // eliminando una colonna, la gemella resta a senso unico
    await tool("delete_column", { database_id: reg.id, column: "Esercizio" });
    const esCols = (await tool("get_page", { page_id: es.id })).columns;
    assert.ok(esCols.some((c) => c.name === "Registro" && !c.two_way));
  });

  await t.test("Home personale: Task di più workspace in una vista, viste collegate nelle pagine", async () => {
    const wsB = (await call("/api/workspaces", { method: "POST", jar: A.jar, body: { name: `Casa ${stamp}`, withTasks: false } })).data;
    const taskA = await tool("create_database", {
      workspace_id: wsA.id, title: "Task",
      schema: [
        { name: "Stato", type: "status", options: [{ label: "Da fare", group: "todo" }, { label: "Fatto", group: "done" }] },
        { name: "Sezione", type: "select", options: ["Sviluppo", "Vendite"] },
      ],
    });
    const taskB = await tool("create_database", {
      workspace_id: wsB.id, title: "Task",
      schema: [
        { name: "Stato", type: "status", options: [{ label: "Da fare", group: "todo" }, { label: "Bloccato", group: "in_progress" }, { label: "Fatto", group: "done" }] },
        { name: "Scadenza", type: "date" },
      ],
    });
    assert.ok(!taskA.error && !taskB.error, taskA.error || taskB.error);
    await tool("create_page", { parent_id: taskA.id, title: `A1 ${stamp}`, properties: { Stato: "Da fare", Sezione: "Sviluppo" } });
    await tool("create_page", { parent_id: taskA.id, title: `A2 ${stamp}`, properties: { Stato: "Fatto" } });
    const b1 = (await tool("create_page", { parent_id: taskB.id, title: `B1 ${stamp}`, properties: { Stato: "Bloccato", Scadenza: "2027-01-10" } })).id;

    // automatico: tutti i database «Task» dei workspace di cui sono membro
    const home = await tool("get_home", {});
    assert.equal(home.automatic, true);
    const ids = home.sources.map((x) => x.database_id);
    assert.ok(ids.includes(taskA.id) && ids.includes(taskB.id), JSON.stringify(home.sources));
    const ws = home.columns.find((c) => c.name === "Workspace");
    assert.ok(ws && ws.read_only, "colonna Workspace calcolata");
    assert.deepEqual(home.columns.find((c) => c.name === "Stato").options.map((o) => o.label).filter((l) => ["Da fare", "Fatto", "Bloccato"].includes(l)).sort(), ["Bloccato", "Da fare", "Fatto"], "opzioni unite");
    assert.ok(home.columns.some((c) => c.name === "Sezione") && home.columns.some((c) => c.name === "Scadenza"));

    let q = await tool("query_home", { filters: [{ column: "Workspace", op: "is", value: wsB.name }] });
    assert.deepEqual(q.rows.map((r) => r.title), [`B1 ${stamp}`]);
    assert.equal(q.rows[0].database_id, taskB.id);
    assert.equal(q.rows[0].properties.Scadenza, "2027-01-10");
    q = await tool("query_home", { query: stamp, filters: [{ column: "Stato", op: "is_not", value: "Fatto" }], sorts: [{ column: "Titolo", dir: "desc" }] });
    assert.deepEqual(q.rows.map((r) => r.title), [`B1 ${stamp}`, `A1 ${stamp}`]);

    // viste della Home (colonne per nome, anche Workspace)
    const sv = await tool("set_home", { views: [{ id: "h1", name: "Per workspace", type: "board", groupBy: "Workspace", filters: [{ col: "Stato", op: "is_not", value: "Fatto" }] }] });
    assert.ok(!sv.error, sv.error);
    q = await tool("query_home", { view: "Per workspace", query: stamp });
    assert.equal(q.total, 2);
    assert.ok((await tool("set_home", { views: [{ id: "h1", name: "X", type: "table", groupBy: "Nope" }] })).error, "colonna sconosciuta");
    assert.ok((await tool("set_home", { sources: ["inesistente"] })).error, "database non accessibile");

    // REST per l'interfaccia: righe per id di colonna unita, parentId = database di origine
    let r = await call("/api/home", { jar: A.jar });
    assert.equal(r.status, 200);
    const wsCol = r.data.columns.find((c) => c.name === "Workspace");
    const row = r.data.rows.find((x) => x.id === b1);
    assert.equal(row.parentId, taskB.id);
    assert.equal(row.properties[wsCol.id], wsB.name);
    assert.equal(r.data.views[0].name, "Per workspace");
    // la riga si modifica nel suo database (come fa l'interfaccia della Home)
    const statoB = r.data.sources.find((x) => x.id === taskB.id).columns.find((c) => c.name === "Stato").id;
    await call(`/api/pages/${b1}`, { method: "PATCH", jar: A.jar, body: { propertiesPatch: { [statoB]: "Fatto" } } });
    assert.equal((await tool("get_page", { page_id: b1 })).properties.Stato, "Fatto");
    // scelta manuale dei database e ritorno all'automatico
    assert.equal((await call("/api/home", { method: "PUT", jar: A.jar, body: { sources: [taskA.id] } })).status, 200);
    r = await call("/api/home", { jar: A.jar });
    assert.deepEqual(r.data.sources.map((x) => x.id), [taskA.id]);
    assert.equal(r.data.configured, true);
    const cand = await call("/api/home?candidates=1", { jar: A.jar });
    assert.ok(cand.data.some((c) => c.id === taskB.id));
    await call("/api/home", { method: "PUT", jar: A.jar, body: { sources: null } });
    assert.equal((await tool("get_home", {})).automatic, true);
    // un altro utente non vede i Task di A
    const G = await guestLogin(`home-${stamp}@example.com`, `Home ${stamp}`);
    const other = await call("/api/home", { jar: G.jar });
    assert.ok(!other.data.sources.some((x) => x.id === taskA.id || x.id === taskB.id));

    // vista collegata in una pagina: per id o per titolo, vista per nome
    await tool("set_database_views", { database_id: taskA.id, views: [{ id: "va", name: "Aperti", type: "table", filters: [{ col: "Stato", op: "is_not", value: "Fatto" }] }] });
    const reg = await tool("create_database", { workspace_id: wsA.id, title: `Registro collegato ${stamp}`, schema: [] });
    const pg = await tool("create_page", {
      workspace_id: wsA.id, title: `Home ws ${stamp}`,
      markdown_content: [`<database id="${taskA.id}" view="Aperti">Task</database>`, `<database>Registro collegato ${stamp}</database>`, `<database>Nessuno ${stamp}</database>`].join("\n"),
    });
    assert.ok(pg.warnings?.some((w) => w.includes(`Nessuno ${stamp}`)), JSON.stringify(pg.warnings));
    const read = await tool("get_page", { page_id: pg.id });
    assert.ok(read.markdown.includes(`<database id="${taskA.id}" view="va">Task</database>`), read.markdown);
    assert.ok(read.markdown.includes(`<database id="${reg.id}">Registro collegato ${stamp}</database>`), read.markdown);
    const raw = (await call(`/api/pages/${pg.id}`, { jar: A.jar })).data.content;
    assert.equal(raw[0].type, "dbView");
    assert.equal(raw[2].type, "paragraph", "database inesistente lasciato come testo");
  });

  await t.test("Workspace, membri, inviti, copertine e spostamenti tra workspace via MCP", async () => {
    // nuovo workspace con il database Task già pronto
    const ws = await tool("create_workspace", { name: `Holding ${stamp}` });
    assert.ok(ws.id && ws.task_database_id, JSON.stringify(ws));
    const task = await tool("get_page", { page_id: ws.task_database_id });
    assert.equal(task.title, "Task");
    assert.deepEqual(task.columns.map((c) => c.name), ["Stato", "Priorità", "Scadenza", "Sezione", "Assignee", "Pianificato", "Questa settimana?", "Sotto-task", "Task padre"]);
    assert.ok(task.columns.find((c) => c.name === "Sotto-task").two_way);
    assert.deepEqual(task.columns.find((c) => c.name === "Stato").options.map((o) => o.group), ["todo", "todo", "in_progress", "in_progress", "done"]);
    const views = await tool("get_database_views", { database_id: ws.task_database_id });
    assert.deepEqual((views.views || views).map((v) => v.name), ["Tabella", "Board", "Calendario"]);
    // la relazione bidirezionale funziona da subito
    const p1 = (await tool("create_page", { parent_id: ws.task_database_id, title: "Padre", properties: { Stato: "To do", Assignee: "me" } })).id;
    const p2 = (await tool("create_page", { parent_id: ws.task_database_id, title: "Figlio", properties: { "Task padre": [p1] } })).id;
    assert.deepEqual((await tool("get_page", { page_id: p1 })).properties["Sotto-task"], [{ id: p2, title: "Figlio" }]);
    // anche dall'interfaccia (REST) nasce con il Task; con withTasks:false resta vuoto
    const viaRest = (await call("/api/workspaces", { method: "POST", jar: A.jar, body: { name: `Rest ${stamp}` } })).data;
    assert.ok(viaRest.taskDatabaseId);
    assert.equal((await tool("create_workspace", { name: `Vuoto ${stamp}`, with_tasks: false })).task_database_id, null);
    assert.ok((await tool("create_workspace", { name: "  " })).error, "nome richiesto");

    const ren = await tool("update_workspace", { workspace_id: ws.id, name: `Turb-Holding ${stamp}` });
    assert.equal(ren.name, `Turb-Holding ${stamp}`);

    // membri e inviti
    let m = await tool("list_members", { workspace_id: ws.id });
    assert.equal(m.my_role, "OWNER");
    assert.equal(m.members.length, 1);
    const inv = await tool("invite_member", { workspace_id: ws.id, email: `socio-${stamp}@example.com`, role: "VIEWER" });
    assert.ok(inv.url && inv.url.includes("/invite/"), JSON.stringify(inv));
    assert.ok((await tool("invite_member", { workspace_id: ws.id, email: "non-una-mail" })).error);
    m = await tool("list_members", { workspace_id: ws.id });
    assert.deepEqual(m.invitations.map((i) => [i.email, i.role]), [[`socio-${stamp}@example.com`, "VIEWER"]]);
    // accetta l'invito e cambia ruolo
    const S = await guestLogin(`socio-${stamp}@example.com`, `Socio ${stamp}`);
    const token = inv.url.split("/invite/")[1];
    const acc = await call(`/api/invitations/${token}`, { method: "POST", jar: S.jar });
    assert.equal(acc.status, 200, JSON.stringify(acc.data));
    m = await tool("list_members", { workspace_id: ws.id });
    const socio = m.members.find((x) => x.email === `socio-${stamp}@example.com`);
    assert.equal(socio.role, "VIEWER");
    assert.ok(!(await tool("update_member_role", { workspace_id: ws.id, user_id: socio.id, role: "EDITOR" })).error);
    assert.equal((await tool("list_members", { workspace_id: ws.id })).members.find((x) => x.id === socio.id).role, "EDITOR");
    assert.ok((await tool("update_member_role", { workspace_id: ws.id, user_id: socio.id, role: "OWNER" })).error, "un solo proprietario");
    const inv2 = await tool("invite_member", { workspace_id: ws.id, email: `altro-${stamp}@example.com` });
    assert.ok(!(await tool("revoke_invitation", { workspace_id: ws.id, invitation_id: inv2.id })).error);
    assert.ok((await tool("revoke_invitation", { workspace_id: ws.id, invitation_id: inv2.id })).error, "già revocato");

    // spostamento di una pagina con sottopagine e database in un altro workspace
    const root = await tool("create_page", { workspace_id: wsA.id, title: `Università ${stamp}`, markdown_content: "Esami", children: [{ title: "Fisica" }] });
    const voti = await tool("create_database", { workspace_id: wsA.id, parent_id: root.id, title: `Voti ${stamp}`, schema: [{ name: "Voto", type: "number" }] });
    const esame = (await tool("create_page", { parent_id: voti.id, title: "Analisi", properties: { Voto: 28 } })).id;
    const mv = await tool("move_page", { page_id: root.id, workspace_id: ws.id });
    assert.ok(!mv.error, mv.error);
    assert.equal(mv.pages_moved, 4);
    const moved = await tool("get_page", { page_id: esame });
    assert.equal(moved.workspace_id, ws.id);
    assert.equal(moved.properties.Voto, 28);
    assert.equal((await tool("get_page", { page_id: root.id })).parent_id, null);
    const found = await tool("search_pages", { workspace_id: ws.id, query: `Università ${stamp}` });
    assert.ok(found.some((p) => p.id === root.id));
    // dentro una pagina del nuovo workspace e ritorno
    const casa = await tool("create_page", { workspace_id: wsA.id, title: `Casa ${stamp}` });
    const back = await tool("move_page", { page_id: root.id, workspace_id: wsA.id, parent_id: casa.id });
    assert.equal(back.parent_id, casa.id);
    assert.ok((await tool("move_page", { page_id: casa.id, workspace_id: ws.id, parent_id: root.id })).error, "non dentro una sua sottopagina");
    // relazione che resta verso il vecchio workspace: avviso
    const es = await tool("create_database", { workspace_id: wsA.id, title: `Esercizi ${stamp}b`, schema: [] });
    const reg = await tool("create_database", { workspace_id: wsA.id, title: `Registro ${stamp}b`, schema: [{ name: "Esercizio", type: "relation", relation_database_id: es.id }] });
    const mv2 = await tool("move_page", { page_id: reg.id, workspace_id: ws.id });
    assert.ok(mv2.warnings?.some((w) => w.includes("Esercizio")), JSON.stringify(mv2));

    // copertina e modifica commento
    const cov = await tool("create_page", { workspace_id: wsA.id, title: `Copertina ${stamp}`, cover: "grad:2" });
    assert.equal((await tool("get_page", { page_id: cov.id })).cover, "grad:2");
    await tool("update_page", { page_id: cov.id, cover: "https://example.com/a.jpg" });
    assert.equal((await tool("get_page", { page_id: cov.id })).cover, "https://example.com/a.jpg");
    assert.ok((await tool("update_page", { page_id: cov.id, cover: "javascript:alert(1)" })).error, "copertina non valida");
    await tool("update_page", { page_id: cov.id, cover: null });
    assert.equal((await tool("get_page", { page_id: cov.id })).cover, undefined);
    const com = await tool("add_comment", { page_id: cov.id, body: "Prima" });
    const ed = await tool("update_comment", { page_id: cov.id, comment_id: com.id, body: "Dopo" });
    assert.equal(ed.body, "Dopo");
    assert.equal((await tool("list_comments", { page_id: cov.id }))[0].body, "Dopo");

    // il socio esce dal workspace
    assert.ok(!(await tool("remove_member", { workspace_id: ws.id, user_id: socio.id })).error);
    assert.equal((await tool("list_members", { workspace_id: ws.id })).members.length, 1);
  });

  await t.test("Markdown: collegamenti tra pagine, blocchi speciali, riscrittura senza perdite", async () => {
    const target = await tool("create_page", { workspace_id: wsA.id, title: `Meta ${stamp}` });
    const md = [
      `Vai a [[Meta ${stamp}]] e a [[Inesistente ${stamp}]]`,
      `<page>Meta ${stamp}</page>`,
      `<callout icon="🎯" color="blue">Attenzione</callout>`,
      "<details><summary>Apri</summary>", "", "  dentro", "", "</details>",
      "[TOC]", "", "- padre", "  - figlio", "", "| A | B |", "| --- | --- |", "| 1 | 2 |", "| 3 | 4 |",
      "```js", "x()", "```",
    ].join("\n");
    const src = await tool("create_page", { workspace_id: wsA.id, title: "Con collegamenti", markdown_content: md });
    assert.ok(src.warnings?.some((w) => w.includes("Inesistente")), "avviso per il link non trovato");
    const bl = await tool("get_backlinks", { page_id: target.id });
    assert.ok(bl.some((x) => x.id === src.id), "[[Titolo]] crea un backlink");
    const g = await tool("get_page", { page_id: src.id });
    assert.ok(g.markdown.includes(`<mention-page id="${target.id}">Meta ${stamp}</mention-page>`), "link in riga riletto");
    assert.ok(g.markdown.includes(`<page id="${target.id}">`), "blocco Pagina riletto");
    for (const piece of ["<callout", "<details><summary>Apri</summary>", "[TOC]", "  - figlio", "| 3 | 4 |", "```js"]) assert.ok(g.markdown.includes(piece), `riletto: ${piece}`);
    // riscrivere il Markdown letto non cambia nulla
    await tool("update_page", { page_id: src.id, markdown_content: g.markdown });
    const g2 = await tool("get_page", { page_id: src.id });
    assert.equal(g2.markdown, g.markdown, "update_page con il Markdown di get_page è senza perdite");
  });

  await t.test("permessi: un altro utente non tocca ciò che non vede", async () => {
    const X = await guestLogin(`ext2-${stamp}@example.com`, `Ext2 ${stamp}`);
    const tokX = (await call("/api/tokens", { method: "POST", jar: X.jar, body: { name: "x" } })).data.token;
    for (const [name, args] of [["delete_page", { page_id: c }], ["move_page", { page_id: c, parent_id: null }], ["list_comments", { page_id: c }], ["add_column", { database_id: dbId, name: "Z", type: "text" }], ["list_versions", { page_id: c }]]) {
      const r = (await jsonrpc(tokX, "tools/call", { name, arguments: args })).data.result;
      assert.equal(r.isError, true, `${name} negato a chi non è nel workspace`);
    }
  });
});

test("Workspace vuoto, pagina vuota e link pubblico", async (t) => {
  const A = await ownerLogin();
  const ws = (await call("/api/workspaces", { jar: A.jar })).data[0];
  let id = "";
  await t.test("nuova pagina senza contenuto → contenuto vuoto (niente template)", async () => {
    const r = await call("/api/pages", { method: "POST", jar: A.jar, body: { workspace_id: ws.id } });
    assert.equal(r.status, 200);
    id = r.data.id;
    const g = await call(`/api/pages/${id}`, { jar: A.jar });
    assert.deepEqual(g.data.content, []);
    assert.equal(g.data.title, "Senza titolo");
  });
  await t.test("link pubblico: attiva → /p/<token> 200; disattiva → 404", async () => {
    await call(`/api/pages/${id}`, { method: "PATCH", jar: A.jar, body: { title: "Pubblica", force: true } });
    const on = await call(`/api/pages/${id}`, { method: "PATCH", jar: A.jar, body: { publicShare: true, force: true } });
    assert.match(on.data.publicToken, /^[a-f0-9]{32}$/);
    const page = await fetch(`${BASE}/p/${on.data.publicToken}`);
    assert.equal(page.status, 200);
    assert.ok((await page.text()).includes("Pubblica"));
    const off = await call(`/api/pages/${id}`, { method: "PATCH", jar: A.jar, body: { publicShare: false, force: true } });
    assert.equal(off.data.publicToken, null);
    assert.equal((await fetch(`${BASE}/p/${on.data.publicToken}`)).status, 404);
  });
});

test("Front-end", async (t) => {
  await t.test("GET / senza sessione → /login; con sessione → workspace", async () => {
    const anon = await fetch(BASE + "/", { redirect: "manual" });
    assert.equal(anon.status, 307);
    assert.ok(anon.headers.get("location").endsWith("/login"));
    const A = await ownerLogin();
    const res = await fetch(BASE + "/", { headers: { Cookie: A.jar.header() } });
    assert.equal(res.status, 200);
    assert.ok(res.url.includes("/w/"));
  });
});

// ---------- Correzioni dalla revisione del codice (dic 2026) ----------
test("Revisione: cestino ricorsivo, blocco ottimistico, SSRF", async (t) => {
  const A = await ownerLogin();
  const ws = (await call("/api/workspaces", { jar: A.jar })).data[0];
  const mk = async (title, parent_id, extra = {}) =>
    (await call("/api/pages", { method: "POST", jar: A.jar, body: { workspace_id: ws.id, title, parent_id, ...extra } })).data.id;
  const alive = async () => new Set((await call(`/api/pages?workspace_id=${ws.id}`, { jar: A.jar })).data.map((p) => p.id));

  await t.test("F1: eliminare A>B>C archivia anche il nipote; il cestino mostra solo A; il ripristino riporta tutti", async () => {
    const a = await mk("Nonno", undefined), b = await mk("Padre", a), c = await mk("Nipote", b);
    assert.equal((await call(`/api/pages/${a}`, { method: "DELETE", jar: A.jar })).status, 200);
    const live = await alive();
    assert.ok(!live.has(a) && !live.has(b) && !live.has(c), "nessuno resta vivo");
    const trash = (await call(`/api/trash?workspace_id=${ws.id}`, { jar: A.jar })).data;
    assert.ok(trash.some((p) => p.id === a), "A nel cestino");
    assert.ok(!trash.some((p) => p.id === b || p.id === c), "B e C non compaiono da soli");
    assert.equal((await call("/api/trash", { method: "POST", jar: A.jar, body: { id: a } })).status, 200);
    const live2 = await alive();
    assert.ok(live2.has(a) && live2.has(b) && live2.has(c), "tutto ripristinato");
  });

  await t.test("F1: un figlio cestinato prima e a parte NON torna con il padre; ripristinare un figlio col padre nel cestino lo porta alla radice", async () => {
    const a = await mk("Padre2", undefined), b = await mk("Figlio2", a), c = await mk("Figlio2b", a);
    await call(`/api/pages/${b}`, { method: "DELETE", jar: A.jar });
    await new Promise((r) => setTimeout(r, 1200));
    await call(`/api/pages/${a}`, { method: "DELETE", jar: A.jar });
    await call("/api/trash", { method: "POST", jar: A.jar, body: { id: a } });
    const live = await alive();
    assert.ok(live.has(a) && live.has(c), "padre e figlio c tornano");
    assert.ok(!live.has(b), "b era già nel cestino: resta lì");
    // ripristino di b con padre vivo → torna sotto a; poi cestino padre, ripristino solo il figlio → radice
    await call("/api/trash", { method: "POST", jar: A.jar, body: { id: b } });
    await call(`/api/pages/${b}`, { method: "DELETE", jar: A.jar });
    await new Promise((r) => setTimeout(r, 1200));
    await call(`/api/pages/${a}`, { method: "DELETE", jar: A.jar });
    await call("/api/trash", { method: "POST", jar: A.jar, body: { id: b } });
    const pb = (await call(`/api/pages/${b}`, { jar: A.jar })).data;
    assert.equal(pb.parentId, null, "figlio ripristinato con padre nel cestino → radice");
  });

  await t.test("F1: eliminazione definitiva dell'albero rimuove tutti i discendenti", async () => {
    const a = await mk("Da purgare", undefined), b = await mk("f", a), c = await mk("n", b);
    await call(`/api/pages/${a}`, { method: "DELETE", jar: A.jar });
    assert.equal((await call(`/api/trash?id=${a}`, { method: "DELETE", jar: A.jar })).status, 200);
    const r = await db.query(`SELECT count(*)::int AS n FROM pages WHERE id = ANY($1)`, [[a, b, c]]);
    assert.equal(r.rows[0].n, 0);
  });

  await t.test("F13: DELETE /api/trash su una pagina viva è rifiutato", async () => {
    const p = await mk("Viva", undefined);
    const r = await call(`/api/trash?id=${p}`, { method: "DELETE", jar: A.jar });
    assert.ok(r.status >= 400);
    assert.ok((await alive()).has(p));
  });

  await t.test("F5: 4 PATCH concorrenti con la stessa expectedVersion → esattamente 1 vince", async () => {
    const p = await mk("Concorrenza", undefined);
    const v = (await call(`/api/pages/${p}`, { jar: A.jar })).data.version;
    const res = await Promise.all([1, 2, 3, 4].map((i) =>
      call(`/api/pages/${p}`, { method: "PATCH", jar: A.jar, body: { content: [{ type: "paragraph", content: `v${i}` }], expectedVersion: v } })));
    const codes = res.map((r) => r.status).sort();
    assert.deepEqual(codes, [200, 409, 409, 409]);
  });

  await t.test("F2: il 409 restituisce il contenuto corrente; titolo/icona non confliggono mai", async () => {
    const p = await mk("Conflitto", undefined);
    const v = (await call(`/api/pages/${p}`, { jar: A.jar })).data.version;
    await call(`/api/pages/${p}`, { method: "PATCH", jar: A.jar, body: { content: [{ type: "paragraph", content: "dal server" }], expectedVersion: v } });
    const late = await call(`/api/pages/${p}`, { method: "PATCH", jar: A.jar, body: { content: [{ type: "paragraph", content: "tardivo" }], expectedVersion: v } });
    assert.equal(late.status, 409);
    assert.equal(late.data.current.content[0].content, "dal server");
    assert.ok(late.data.currentVersion > v);
    const title = await call(`/api/pages/${p}`, { method: "PATCH", jar: A.jar, body: { title: "Nuovo titolo", expectedVersion: v } });
    assert.equal(title.status, 200, "il titolo non è protetto dalla versione");
    // aggiunta atomica di blocchi
    const app = await call(`/api/pages/${p}`, { method: "PATCH", jar: A.jar, body: { contentAppend: [{ type: "paragraph", content: "aggiunto" }] } });
    assert.equal(app.status, 200);
    const g = (await call(`/api/pages/${p}`, { jar: A.jar })).data;
    assert.equal(g.content.length, 2);
    assert.equal(g.content[1].content, "aggiunto");
  });

  await t.test("F2/MCP: append_content concorrenti non perdono blocchi; update con versione vecchia → errore", async () => {
    const tok = (await call("/api/tokens", { method: "POST", jar: A.jar, body: { name: "rev" } })).data.token;
    const p = await mk("Append", undefined);
    const rpc = (name, args) => jsonrpc(tok, "tools/call", { name, arguments: args });
    const out = await Promise.all([1, 2, 3].map((i) => rpc("append_content", { page_id: p, markdown_content: `riga ${i}` })));
    const ok = out.filter((o) => !o.data.result?.isError).length;
    const g = (await call(`/api/pages/${p}`, { jar: A.jar })).data;
    assert.equal(g.content.length, ok, "ogni append riuscito è presente, nessuno sovrascritto");
    const stale = await rpc("update_page", { page_id: p, title: "x", expected_version: 1 });
    assert.ok(stale.data.result?.isError, "versione vecchia rifiutata");
  });

  await t.test("propertiesPatch: modifica una colonna senza toccare le altre", async () => {
    const db1 = (await call("/api/pages", { method: "POST", jar: A.jar, body: { workspace_id: ws.id, title: "DBpatch", is_database: true,
      database_schema: [{ id: "c1", name: "A", type: "text" }, { id: "c2", name: "B", type: "text" }] } })).data.id;
    const row = await mk("riga", db1, { properties: { c1: "1", c2: "2" } });
    await call(`/api/pages/${row}`, { method: "PATCH", jar: A.jar, body: { propertiesPatch: { c1: "uno" } } });
    await call(`/api/pages/${row}`, { method: "PATCH", jar: A.jar, body: { propertiesPatch: { c2: null } } });
    const g = (await call(`/api/pages/${row}`, { jar: A.jar })).data;
    assert.equal(g.properties.c1, "uno");
    assert.ok(!("c2" in g.properties));
  });

  await t.test("F14: IPv6 mappato su IPv4 privato rifiutato nell'anteprima link", async () => {
    for (const u of ["http://[::ffff:127.0.0.1]:8080/", "http://[::ffff:7f00:1]/", "http://[::1]/", "http://169.254.169.254/"]) {
      const r = await call(`/api/link-preview?url=${encodeURIComponent(u)}`, { jar: A.jar });
      assert.equal(r.status, 400, u);
    }
  });

  await t.test("F12: corpi non validi → 400 (mai 500)", async () => {
    const raw = (path, method, body) => fetch(BASE + path, { method, headers: { "Content-Type": "application/json", Cookie: A.jar.header() }, body });
    assert.equal((await raw("/api/tokens", "POST", "{")).status, 400);
    assert.equal((await raw("/api/workspaces", "POST", "[]")).status, 400);
    assert.equal((await raw("/api/users", "POST", JSON.stringify({ workspace_id: ws.id }))).status, 400);
    const p = await mk("Validazione", undefined);
    assert.equal((await call(`/api/pages/${p}`, { method: "PATCH", jar: A.jar, body: { title: 123 } })).status, 400);
    assert.equal((await call(`/api/pages/${p}/permissions`, { method: "POST", jar: A.jar, body: {} })).status, 400);
    assert.equal((await call("/api/pages", { method: "POST", jar: A.jar, body: { title: "senza workspace" } })).status, 400);
    assert.equal((await call("/api/trash", { method: "POST", jar: A.jar, body: {} })).status, 400);
  });

  await t.test("F18: righe create in parallelo (REST e MCP) hanno ID distinti e progressivi", async () => {
    const d = (await call("/api/pages", { method: "POST", jar: A.jar, body: { workspace_id: ws.id, title: "DBid", is_database: true, database_schema: [{ id: "c1", name: "T", type: "text" }] } })).data.id;
    await Promise.all(Array.from({ length: 8 }, (_, i) => mk(`r${i}`, d)));
    const tok = (await call("/api/tokens", { method: "POST", jar: A.jar, body: { name: "ids" } })).data.token;
    await jsonrpc(tok, "tools/call", { name: "create_page", arguments: { workspace_id: ws.id, parent_id: d, title: "m1" } });
    const rows = (await db.query(`SELECT properties FROM pages WHERE "parentId" = $1`, [d])).rows.map((r) => JSON.parse(r.properties).__id);
    assert.equal(rows.length, 9);
    assert.equal(new Set(rows).size, 9, `ID duplicati: ${rows}`);
    assert.equal(Math.max(...rows), 9);
  });

  await t.test("F3/F8: rinomina colonna transazionale; valori per id; viste e formule aggiornate; nome duplicato → 409", async () => {
    const schema = [
      { id: "cs", name: "Stato", type: "select", options: [{ label: "Da fare", color: "#111" }, { label: "Fatto", color: "#222" }] },
      { id: "cn", name: "Costo", type: "number" },
      { id: "cf", name: "Doppio", type: "formula", formula: 'prop("Costo") * 2' },
    ];
    const d = (await call("/api/pages", { method: "POST", jar: A.jar, body: { workspace_id: ws.id, title: "DBschema", is_database: true, database_schema: schema } })).data.id;
    await call(`/api/pages/${d}`, { method: "PATCH", jar: A.jar, body: { databaseViews: [{ id: "v1", name: "Tab", type: "table", filterCol: "Costo", sort: { name: "Costo", dir: "asc" }, groupBy: "Stato" }] } });
    const r1 = await mk("r1", d, { properties: { cs: "Da fare", cn: "7" } });
    const ren = await call(`/api/pages/${d}/schema`, { method: "PATCH", jar: A.jar, body: { columnId: "cn", name: "Prezzo" } });
    assert.equal(ren.status, 200);
    const g = (await call(`/api/pages/${d}`, { jar: A.jar })).data;
    assert.equal(g.databaseSchema.find((c) => c.id === "cn").name, "Prezzo");
    assert.equal(g.databaseSchema.find((c) => c.id === "cf").formula, 'prop("Prezzo") * 2', "formula aggiornata");
    assert.equal(g.databaseViews[0].filterCol, "Prezzo");
    assert.equal(g.databaseViews[0].sort.name, "Prezzo");
    assert.equal(g.databaseViews[0].groupBy, "Stato", "riferimenti ad altre colonne invariati");
    const row = (await call(`/api/pages/${r1}`, { jar: A.jar })).data;
    assert.equal(row.properties.cn, "7", "il valore della riga non si è mosso: è salvato per id");
    const dup = await call(`/api/pages/${d}/schema`, { method: "PATCH", jar: A.jar, body: { columnId: "cs", name: "prezzo" } });
    assert.equal(dup.status, 409);
    const g2 = (await call(`/api/pages/${d}`, { jar: A.jar })).data;
    assert.equal(g2.databaseSchema.find((c) => c.id === "cs").name, "Stato", "rinomina rifiutata: nulla è cambiato");
    const dup2 = await call(`/api/pages/${d}`, { method: "PATCH", jar: A.jar, body: { databaseSchema: [...schema, { id: "x", name: "STATO", type: "text" }] } });
    assert.equal(dup2.status, 409, "schema con nomi duplicati rifiutato");
  });

  await t.test("F8: cambio tipo converte i valori; opzioni rinominate migrano i valori", async () => {
    const schema = [
      { id: "cs", name: "Stato", type: "select", options: [{ label: "Da fare", color: "#111" }, { label: "Fatto", color: "#222" }] },
      { id: "cn", name: "Num", type: "text" },
    ];
    const d = (await call("/api/pages", { method: "POST", jar: A.jar, body: { workspace_id: ws.id, title: "DBtipi", is_database: true, database_schema: schema } })).data.id;
    const r1 = await mk("a", d, { properties: { cs: "Da fare", cn: "12,5" } });
    const r2 = await mk("b", d, { properties: { cs: "Fatto", cn: "abc" } });
    // opzione rinominata: i valori seguono
    let r = await call(`/api/pages/${d}/schema`, { method: "PATCH", jar: A.jar, body: { columnId: "cs", options: [{ label: "Todo", color: "#111" }, { label: "Fatto", color: "#222" }], optionRenames: { "Da fare": "Todo" } } });
    assert.equal(r.status, 200);
    assert.equal((await call(`/api/pages/${r1}`, { jar: A.jar })).data.properties.cs, "Todo");
    // select → multiselect: il valore diventa un array
    r = await call(`/api/pages/${d}/schema`, { method: "PATCH", jar: A.jar, body: { columnId: "cs", type: "multiselect" } });
    assert.equal(r.status, 200);
    assert.deepEqual((await call(`/api/pages/${r1}`, { jar: A.jar })).data.properties.cs, ["Todo"]);
    // testo → numero: "12,5" → 12.5, "abc" → vuoto
    r = await call(`/api/pages/${d}/schema`, { method: "PATCH", jar: A.jar, body: { columnId: "cn", type: "number" } });
    assert.equal(r.status, 200);
    assert.equal((await call(`/api/pages/${r1}`, { jar: A.jar })).data.properties.cn, 12.5);
    assert.ok(!("cn" in (await call(`/api/pages/${r2}`, { jar: A.jar })).data.properties));
    // testo → select: i valori diventano opzioni
    const r3 = await mk("c", d, { properties: { cn: 5 } });
    void r3;
    r = await call(`/api/pages/${d}/schema`, { method: "PATCH", jar: A.jar, body: { columnId: "cn", type: "select" } });
    const cols = (await call(`/api/pages/${d}`, { jar: A.jar })).data.databaseSchema;
    assert.ok(cols.find((c) => c.id === "cn").options.some((o) => o.label === "12.5"), "opzione creata dal valore");
  });

  await t.test("F3/MCP: i valori via MCP usano i nomi, ma sono salvati per id", async () => {
    const tok = (await call("/api/tokens", { method: "POST", jar: A.jar, body: { name: "ids2" } })).data.token;
    const rpc = async (name, args) => JSON.parse((await jsonrpc(tok, "tools/call", { name, arguments: args })).data.result.content[0].text);
    const d = await rpc("create_database", { workspace_id: ws.id, title: "MCPcols", schema: [{ name: "Priorità", type: "select", options: ["Alta", "Bassa"] }] });
    const row = await rpc("create_page", { workspace_id: ws.id, parent_id: d.id, title: "x", properties: { Priorità: "Alta" } });
    const raw = (await db.query(`SELECT properties FROM pages WHERE id = $1`, [row.id])).rows[0].properties;
    const stored = JSON.parse(raw);
    assert.ok(!("Priorità" in stored), "non salvato per nome");
    assert.ok(Object.values(stored).includes("Alta"));
    await call(`/api/pages/${d.id}/schema`, { method: "PATCH", jar: A.jar, body: { columnId: Object.keys(stored).find((k) => k !== "__id"), name: "Urgenza" } });
    const back = await rpc("get_page", { page_id: row.id });
    assert.equal(back.properties.Urgenza, "Alta", "dopo la rinomina i valori seguono la colonna");
  });

  await t.test("F9: la ricerca cerca nel testo (plainText), non nel JSON, e non perde i risultati più vecchi", async () => {
    const block = (txt) => [{ id: `b${Math.random().toString(36).slice(2, 8)}`, type: "paragraph", props: {}, content: [{ type: "text", text: txt, styles: {} }], children: [] }];
    const old = await mk("Archivio antico", undefined, { content: block("la parola type compare davvero qui") });
    await new Promise((r) => setTimeout(r, 30));
    for (let b = 0; b < 8; b++) await Promise.all(Array.from({ length: 40 }, (_, i) => mk(`Rumore ${b}-${i}`, undefined, { content: block("testo qualsiasi") })));
    const r = await call(`/api/search?q=type&workspace_id=${ws.id}`, { jar: A.jar });
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.map((x) => x.id), [old], "solo la pagina con il testo vero, anche se ci sono 320 pagine più nuove con la chiave JSON 'type'");
    assert.match(r.data[0].snippet, /type/);
    assert.equal((await call(`/api/search?q=styles&workspace_id=${ws.id}`, { jar: A.jar })).data.length, 0, "le chiavi JSON non producono risultati");
    // dopo una modifica il testo nuovo è cercabile e il vecchio no
    const v = (await call(`/api/pages/${old}`, { jar: A.jar })).data.version;
    await call(`/api/pages/${old}`, { method: "PATCH", jar: A.jar, body: { content: block("ora parla di basilico"), expectedVersion: v } });
    assert.equal((await call(`/api/search?q=basilico&workspace_id=${ws.id}`, { jar: A.jar })).data.length, 1);
    assert.equal((await call(`/api/search?q=type&workspace_id=${ws.id}`, { jar: A.jar })).data.length, 0);
    // MCP usa la stessa ricerca
    const tok = (await call("/api/tokens", { method: "POST", jar: A.jar, body: { name: "srch" } })).data.token;
    const out = JSON.parse((await jsonrpc(tok, "tools/call", { name: "search_pages", arguments: { workspace_id: ws.id, query: "basilico" } })).data.result.content[0].text);
    assert.equal(out.length, 1);
    assert.equal(out[0].id, old);
  });

  await t.test("F10: riordino frazionario: uno spostamento = 1 solo UPDATE, l'ordine è quello richiesto", async () => {
    const par = await mk("Padre ordine", undefined);
    const kids = [];
    for (let i = 0; i < 6; i++) kids.push(await mk(`k${i}`, par));
    const first = await call("/api/pages/reorder", { method: "POST", jar: A.jar, body: { parentId: par, orderedIds: kids } });
    assert.equal(first.status, 200);
    const order = async () => (await call(`/api/pages/${par}`, { jar: A.jar })).data.subpages.map((c) => c.title);
    assert.deepEqual(await order(), ["k0", "k1", "k2", "k3", "k4", "k5"]);
    const moved = [kids[0], kids[1], kids[5], kids[2], kids[3], kids[4]];
    const r = await call("/api/pages/reorder", { method: "POST", jar: A.jar, body: { parentId: par, orderedIds: moved } });
    assert.equal(r.status, 200);
    assert.equal(r.data.updated, 1, "una sola riga aggiornata");
    assert.deepEqual(await order(), ["k0", "k1", "k5", "k2", "k3", "k4"]);
    // spostamento di una pagina da un altro genitore
    const outsider = await mk("esterna", undefined);
    const withOut = [kids[0], outsider, ...kids.slice(1)];
    assert.equal((await call("/api/pages/reorder", { method: "POST", jar: A.jar, body: { parentId: par, orderedIds: withOut } })).status, 200);
    assert.equal((await call(`/api/pages/${outsider}`, { jar: A.jar })).data.parentId, par);
  });

  await t.test("F11: cronologia limitata a 50 versioni, numeri progressivi unici", async () => {
    const p = await mk("Tante versioni", undefined);
    const ver = () => 1;
    void ver;
    for (let i = 0; i < 60; i++) {
      const cur = (await call(`/api/pages/${p}`, { jar: A.jar })).data.version;
      // content diverso a ogni giro; 10 minuti di coalescenza: si forza con righe dirette sul DB
      await db.query(`UPDATE page_versions SET "createdAt" = now() - interval '20 minutes' WHERE "pageId" = $1`, [p]);
      await call(`/api/pages/${p}`, { method: "PATCH", jar: A.jar, body: { content: [{ type: "paragraph", content: `v${i}` }], expectedVersion: cur } });
    }
    const rows = (await db.query(`SELECT "versionNumber" FROM page_versions WHERE "pageId" = $1 ORDER BY "versionNumber"`, [p])).rows.map((r) => r.versionNumber);
    assert.ok(rows.length <= 51 && rows.length >= 40, `versioni: ${rows.length}`);
    assert.equal(new Set(rows).size, rows.length, "numeri unici");
    assert.ok(Math.max(...rows) >= 60, "il contatore continua a salire");
  });

  await t.test("F11: i file non più citati vengono eliminati, quelli in uso restano", async () => {
    const p = await mk("Con file", undefined);
    const mkFile = async () => (await db.query(`INSERT INTO files (id, "pageId", name, mime, size, data, "createdBy", "createdAt") VALUES ($1,$2,'a.txt','text/plain',1,'\\x61',$3, now() - interval '3 days') RETURNING id`,
      ["f" + Math.random().toString(36).slice(2, 12), p, A.user.id])).rows[0].id;
    const used = await mkFile(), orphan = await mkFile();
    const v = (await call(`/api/pages/${p}`, { jar: A.jar })).data.version;
    await call(`/api/pages/${p}`, { method: "PATCH", jar: A.jar, body: { coverUrl: `/api/files/${used}`, expectedVersion: v } });
    const left = (await db.query(`SELECT id FROM files WHERE "pageId" = $1`, [p])).rows.map((r) => r.id);
    assert.ok(left.includes(used), "file citato dalla copertina: resta");
    assert.ok(!left.includes(orphan), "file orfano: eliminato");
  });

  await t.test("F22: batch MCP oltre il limite → 400", async () => {
    const tok = (await call("/api/tokens", { method: "POST", jar: A.jar, body: { name: "batch" } })).data.token;
    const big = await fetch(BASE + "/api/mcp", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` }, body: JSON.stringify(Array.from({ length: 21 }, (_, i) => ({ jsonrpc: "2.0", id: i, method: "ping" }))) });
    assert.equal(big.status, 400);
    const ok = await fetch(BASE + "/api/mcp", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` }, body: JSON.stringify(Array.from({ length: 3 }, (_, i) => ({ jsonrpc: "2.0", id: i, method: "ping" }))) });
    assert.equal(ok.status, 200);
  });

  await t.test("F19: pagina pubblica con liste annidate, numerazione, solo righe WORKSPACE, noindex", async () => {
    const txt = (t2) => [{ type: "text", text: t2, styles: {} }];
    const content = [
      { id: "n1", type: "numberedListItem", content: txt("primo"), children: [{ id: "n1a", type: "bulletListItem", content: txt("figlio annidato"), children: [] }] },
      { id: "n2", type: "numberedListItem", content: txt("secondo"), children: [] },
      { id: "t1", type: "toggleListItem", content: txt("titolo toggle"), children: [{ id: "t1a", type: "paragraph", content: txt("dentro il toggle"), children: [] }] },
    ];
    const d = (await call("/api/pages", { method: "POST", jar: A.jar, body: { workspace_id: ws.id, title: "Pubblico2", is_database: true, content, database_schema: [{ id: "c1", name: "T", type: "text" }] } })).data.id;
    await mk("riga pubblica", d, { visibility: "WORKSPACE" });
    await mk("riga ristretta", d, { visibility: "RESTRICTED" });
    await mk("riga privata", d, { visibility: "PRIVATE" });
    const on = await call(`/api/pages/${d}`, { method: "PATCH", jar: A.jar, body: { publicShare: true } });
    const html = await (await fetch(`${BASE}/p/${on.data.publicToken}`)).text();
    for (const w of ["figlio annidato", "dentro il toggle", "2. ", "riga pubblica"]) assert.ok(html.includes(w), `manca: ${w}`);
    assert.ok(!html.includes("riga ristretta") && !html.includes("riga privata"), "righe non WORKSPACE nascoste");
    assert.match(html, /<meta name="robots" content="noindex/);
  });

  await t.test("F15: il freno ai tentativi di accesso è nel database; email sconosciuta si comporta come password errata", async () => {
    const email = `ignoto-${stamp}@example.com`;
    const codes = [];
    for (let i = 0; i < 7; i++) codes.push((await call("/api/auth", { method: "POST", body: { action: "login", email, password: "sbagliata123" } })).status);
    assert.deepEqual(codes.slice(0, 5), [401, 401, 401, 401, 401]);
    assert.equal(codes[5], 429);
    const rows = (await db.query(`SELECT count FROM login_attempts WHERE key = $1`, [`login|${email}`])).rows;
    assert.equal(rows.length, 1);
    // il proprietario non è bloccato dai tentativi su un'altra email
    assert.equal((await call("/api/auth", { method: "POST", body: { action: "login", ...OWNER } })).status, 200);
  });

  await t.test("F21: header anti-iframe", async () => {
    const r = await fetch(BASE + "/login");
    assert.equal(r.headers.get("x-frame-options"), "DENY");
    assert.match(r.headers.get("content-security-policy") || "", /frame-ancestors 'none'/);
  });
});
