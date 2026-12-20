import { chromium } from "playwright";

const base = process.env.BASE_URL || "http://127.0.0.1:8080";
const results = [];

function pass(name) { results.push({ name, ok: true }); console.log("OK", name); }
function fail(name, detail) { results.push({ name, ok: false, detail: String(detail) }); console.log("FAIL", name, detail); }

const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
// layout della vista attiva: si sceglie dalle impostazioni della vista (come in Notion)
const setLayout = async (t) => {
  if (!(await page.locator('[data-testid="db-settings-panel"]').count())) await page.click('[data-testid="db-settings-btn"]');
  await page.click(`[data-testid="settings-layout-${t}"]`);
  await page.click('[aria-label="Chiudi impostazioni"]');
  await page.locator('[data-testid="db-settings-panel"]').waitFor({ state: "detached" });
  await page.waitForTimeout(200);
};
page.on("pageerror", (err) => console.log("PAGEERROR", err.message));

try {
  // Accesso: setup al primo avvio, altrimenti login (credenziali da env per i test)
  const email = process.env.E2E_EMAIL || "e2e@example.com";
  const password = process.env.E2E_PASSWORD || "password-e2e";
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForURL(/\/login/, { timeout: 10000 });
  pass("senza sessione si va al login");
  if (await page.getByLabel("Nome").count()) await page.getByLabel("Nome").fill("Prova E2E");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /Crea accesso|Accedi/ }).click();
  await page.waitForURL(/\/w\//, { timeout: 60000, waitUntil: "commit" }).catch(async (e) => { await page.screenshot({ path: "/tmp/login-fail.png" }); throw e; });
  pass("accesso");
  const url = page.url();
  const ws = url.match(/\/w\/([^/?]+)/)[1];

  // Creazione pagina dalla barra → pagina vuota, salvataggio automatico, persistenza
  await page.getByRole("button", { name: "Nuova pagina" }).first().click();
  await page.waitForURL(/[?&]p=/, { timeout: 10000 });
  const docId = new URL(page.url()).searchParams.get("p");
  await page.waitForSelector(".bn-editor", { timeout: 20000 });
  const blocks = await page.evaluate(async (id) => (await fetch("/api/pages/" + id).then((r) => r.json())).content.length, docId);
  if (blocks === 0) pass("nuova pagina vuota (niente template)");
  else fail("nuova pagina vuota", blocks);
  await page.locator(".bn-editor").first().click();
  await page.keyboard.type("Testo salvato");
  await page.waitForTimeout(2500);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector(".bn-editor", { timeout: 20000 });
  await page.waitForTimeout(500);
  if ((await page.locator(".bn-editor").first().innerText()).includes("Testo salvato")) pass("salvataggio automatico");
  else fail("salvataggio automatico", await page.locator(".bn-editor").first().innerText());

  // Database dalla barra (serve per le viste più sotto)
  await page.getByRole("button", { name: "Nuovo database" }).first().click();
  await page.waitForSelector('[data-testid="db-views"]', { timeout: 15000 });
  const dbId = new URL(page.url()).searchParams.get("p");

  // Navigazione dalla barra (pushState): torna alla pagina documento
  const nav = page.locator(`aside a[href*="p=${docId}"]`).first();
  await nav.click();
  await page.waitForSelector(".bn-editor", { timeout: 10000 });
  if (new URL(page.url()).searchParams.get("p") === docId) pass("navigazione dalla barra");
  else fail("navigazione dalla barra", page.url());

  const pages = await page.evaluate(async (slug) => {
    const auth = await fetch("/api/auth").then((r) => r.json());
    const ws = auth.workspaces.find((w) => w.slug === slug);
    const list = await fetch("/api/pages?workspace_id=" + ws.id).then((r) => r.json());
    return { id: ws.id, list };
  }, ws);
  const doc = pages.list.find((p) => p.id === docId);
  void dbId;

  await page.goto(`${base}/w/${ws}?p=${doc.id}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".bn-editor", { timeout: 20000 });
  await page.waitForTimeout(400);

  const editor = page.locator(".bn-editor").first();
  await editor.click();
  await page.keyboard.type("Blocco uno");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Blocco due");
  await page.waitForTimeout(200);
  const before = await editor.innerText();
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(200);
  const after = await editor.innerText();
  if (after.length < before.length && !after.includes("Blocco due")) pass("P0.1 undo");
  else fail("P0.1 undo", JSON.stringify({ before, after }));

  await page.keyboard.press("Control+y");
  await page.waitForTimeout(150);
  const redone = await editor.innerText();
  if (redone.includes("Blocco due")) pass("P0.1 redo");
  else fail("P0.1 redo", redone);

  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  const selected = await page.locator(".ProseMirror-selectednode, .bn-block-content.ProseMirror-selectednode").count();
  if (selected > 0) pass("P0.2 escape seleziona il blocco");
  else fail("P0.2 escape seleziona il blocco", "nessuna selezione");

  await editor.click();
  await page.keyboard.press("End");
  await page.keyboard.type("/");
  await page.waitForSelector(".bn-suggestion-menu", { timeout: 4000 });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);
  const menuVisible = await page.locator(".bn-suggestion-menu").evaluateAll((els) =>
    els.some((el) => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return s.display !== "none" && s.visibility !== "hidden" && s.opacity !== "0" && r.width > 8 && r.height > 8;
    }),
  );
  if (!menuVisible) pass("P0.4 menu slash chiuso");
  else fail("P0.4 menu slash chiuso", "menu ancora visibile");

  const outline = await editor.evaluate((el) => getComputedStyle(el).outlineStyle);
  if (outline === "none" || outline === "") pass("P0.4 niente bordo rosso");
  else fail("P0.4 niente bordo rosso", outline);

  await editor.click();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("> ");
  await page.waitForTimeout(200);
  const toggle = await page.locator('[data-content-type="toggleListItem"]').count();
  const quote = await page.locator('[data-content-type="quote"]').count();
  if (toggle > 0 && quote === 0) pass("P0.5 > crea elenco espandibile");
  else fail("P0.5 > crea elenco espandibile", `toggle=${toggle} quote=${quote}`);

  await page.keyboard.press("Control+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("/");
  await page.waitForSelector(".bn-suggestion-menu");
  const badge = await page.locator(".bn-suggestion-menu").innerText();
  if (!/⌘/.test(badge) && /Ctrl\+Alt\+1|Ctrl\+Maiusc|Titolo 1/.test(badge)) pass("P0.4 scorciatoie non Mac");
  else if (!/⌘/.test(badge)) pass("P0.4 scorciatoie non Mac");
  else fail("P0.4 scorciatoie non Mac", badge.slice(0, 180));

  await page.keyboard.type("Riquadro");
  await page.waitForTimeout(200);
  const riquadro = page.locator(".bn-suggestion-menu-item", { hasText: "Riquadro" }).first();
  if (await riquadro.count()) {
    await riquadro.click();
    await page.waitForTimeout(200);
    if (await page.locator('[data-content-type="callout"], .nclone-callout').count()) pass("P0.5 callout");
    else fail("P0.5 callout", "blocco non inserito");
  } else fail("P0.5 callout", "voce assente");

  const db = pages.list.find((p) => p.isDatabase);
  if (db) {
    await page.evaluate(async ({ dbId, wsId }) => {
      // i valori delle righe sono salvati per id di colonna
      const schema = (await fetch(`/api/pages/${dbId}`).then((r) => r.json())).databaseSchema || [];
      const stato = schema.find((c) => c.name === "Stato");
      await fetch("/api/pages", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspace_id: wsId, parent_id: dbId, title: "Riga 1", properties: stato ? { [stato.id]: "In corso" } : {} }) });
    }, { dbId: db.id, wsId: pages.id });
    await page.goto(`${base}/w/${ws}?p=${db.id}`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="db-views"]', { timeout: 15000 });
    await setLayout("table");
    await setLayout("board");
    if (await page.getByTestId("db-board").count()) pass("vista Board");
    else fail("vista Board", "assente");
    await setLayout("chart");
    const board = await page.getByTestId("db-board").count();
    const chart = await page.locator(".recharts-wrapper").count();
    if (board === 0 && chart > 0) pass("P0.6 una sola vista");
    else fail("P0.6 una sola vista", `board=${board} chart=${chart}`);
    await page.getByRole("button", { name: "Cerca", exact: true }).click();
    const search = page.getByLabel("Cerca nel database");
    if (await search.count()) pass("P0.6 ricerca database");
    else fail("P0.6 ricerca database", "campo assente");
  } else {
    fail("P0.6 database", "nessun database nel workspace");
  }
} catch (err) {
  fail("setup", err?.stack || err);
} finally {
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ passed: results.filter((r) => r.ok).length, failed: bad.length, bad }, null, 2));
  process.exit(bad.length ? 1 : 0);
}
