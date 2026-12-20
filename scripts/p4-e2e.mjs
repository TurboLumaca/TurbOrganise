/**
 * Test browser del salvataggio dell'editor: unione automatica delle aggiunte concorrenti,
 * avviso di conflitto (mai sovrascrittura silenziosa), errore di rete con nuovo tentativo.
 * Richiede un database di prova vuoto.
 * Uso: BASE_URL=http://localhost:8080 node scripts/p4-e2e.mjs
 */
import { chromium } from "playwright";

const base = process.env.BASE_URL || "http://localhost:8080";
let fails = 0;
const check = (n, cond, d = "") => { console.log(cond ? "OK" : "FAIL", n, cond ? "" : d); if (!cond) fails++; };
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
const api = (path, init) =>
  page.evaluate(async ({ path, init }) => {
    const r = await fetch(path, { headers: { "Content-Type": "application/json" }, ...init });
    return r.json();
  }, { path, init });
const texts = (blocks) => blocks.map((b) => (Array.isArray(b.content) ? b.content.map((c) => c.text || "").join("") : String(b.content ?? "")));
const para = (t) => ({ type: "paragraph", content: [{ type: "text", text: t, styles: {} }] });

try {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForURL(/\/login/);
  if (await page.getByLabel("Nome").count()) await page.getByLabel("Nome").fill("Prova P4");
  await page.getByLabel("Email").fill("p4@example.com");
  await page.getByLabel("Password").fill("password-p4");
  await page.getByRole("button", { name: /Crea accesso|Accedi/ }).click();
  await page.waitForURL(/\/w\//, { timeout: 60000, waitUntil: "commit" });
  const slug = page.url().match(/\/w\/([^/?]+)/)[1];
  const wsId = (await api("/api/auth")).workspaces[0].id;

  const open = async (title, blocks) => {
    const p = await api("/api/pages", { method: "POST", body: JSON.stringify({ workspace_id: wsId, title, content: blocks }) });
    await page.goto(`${base}/w/${slug}?p=${p.id}`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".bn-editor", { timeout: 20000 });
    await page.waitForTimeout(800);
    return p.id;
  };
  const typeAtEnd = async (text) => {
    await page.locator(".bn-editor .bn-block-content").first().click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(text);
  };

  // 1) aggiunta concorrente in fondo (come Claude via MCP) → unione automatica, nessun avviso
  let id = await open("Unione", [para("uno")]);
  await api(`/api/pages/${id}`, { method: "PATCH", body: JSON.stringify({ contentAppend: [para("scritto da Claude")] }) });
  await typeAtEnd(" più io");
  await page.waitForTimeout(2500);
  let saved = texts((await api(`/api/pages/${id}`)).content);
  check("unione: la mia modifica è salvata", saved.some((t) => t.includes("più io")), JSON.stringify(saved));
  check("unione: l'aggiunta di Claude NON è sovrascritta", saved.includes("scritto da Claude"), JSON.stringify(saved));
  check("unione: nessun avviso di conflitto", (await page.locator('[data-testid="save-conflict"]').count()) === 0);
  check("unione: l'editor mostra il testo aggiunto", (await page.locator(".bn-editor").innerText()).includes("scritto da Claude"));

  // 2) modifica concorrente di un blocco esistente → avviso, niente sovrascrittura
  id = await open("Conflitto", [para("originale")]);
  await api(`/api/pages/${id}`, { method: "PATCH", body: JSON.stringify({ content: [para("riscritto altrove")] }) });
  await typeAtEnd(" mio");
  await page.waitForSelector('[data-testid="save-conflict"]', { timeout: 8000 });
  check("conflitto: avviso visibile", true);
  saved = texts((await api(`/api/pages/${id}`)).content);
  check("conflitto: il server conserva la versione altrui", saved[0] === "riscritto altrove", JSON.stringify(saved));
  await page.click('[data-testid="conflict-overwrite"]');
  await page.waitForTimeout(1500);
  saved = texts((await api(`/api/pages/${id}`)).content);
  check("conflitto: «sovrascrivi» salva la mia versione su scelta esplicita", saved[0].includes("mio"), JSON.stringify(saved));
  check("conflitto: avviso sparito", (await page.locator('[data-testid="save-conflict"]').count()) === 0);

  // 3) errore di rete → «Non salvato», poi nuovo tentativo riuscito
  id = await open("Rete", [para("base")]);
  let block = true;
  await page.route(`**/api/pages/${id}`, (route) => (block && route.request().method() === "PATCH" ? route.abort() : route.continue()));
  await typeAtEnd(" offline");
  await page.waitForSelector('[data-testid="save-error"]', { timeout: 8000 });
  check("rete: messaggio «Non salvato»", true);
  block = false;
  await page.waitForFunction(() => !document.querySelector('[data-testid="save-error"]'), null, { timeout: 15000 });
  // l'avviso sparisce quando parte il nuovo tentativo: si aspetta che il salvataggio arrivi davvero
  for (let i = 0; i < 20; i++) {
    saved = texts((await api(`/api/pages/${id}`)).content);
    if (saved.some((t) => t.includes("offline"))) break;
    await page.waitForTimeout(500);
  }
  check("rete: dopo il ritorno online il testo viene salvato", saved.some((t) => t.includes("offline")), JSON.stringify(saved));
} catch (e) {
  console.log("ERRORE", e.message);
  fails++;
}
await browser.close();
process.exit(fails ? 1 : 0);
