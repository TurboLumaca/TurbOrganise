/**
 * Test browser: la vista Lista mostra le proprietà in colonne allineate con intestazione.
 * Richiede un database di prova vuoto.
 * Uso: BASE_URL=http://localhost:8080 node scripts/p6-e2e.mjs
 */
import { chromium } from "playwright";

const base = process.env.BASE_URL || "http://localhost:8080";
let failed = 0;
const check = (n, c, d = "") => { console.log(c ? "OK" : "FAIL", n, c ? "" : d); if (!c) failed++; };
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
// layout della vista attiva: si sceglie dalle impostazioni della vista (come in Notion)
const setLayout = async (t) => {
  if (!(await page.locator('[data-testid="db-settings-panel"]').count())) await page.click('[data-testid="db-settings-btn"]');
  await page.click(`[data-testid="settings-layout-${t}"]`);
  await page.click('[aria-label="Chiudi impostazioni"]');
  await page.locator('[data-testid="db-settings-panel"]').waitFor({ state: "detached" });
  await page.waitForTimeout(200);
};
const api = (path, init) => page.evaluate(async ({ path, init }) => {
  const r = await fetch(path, { headers: { "Content-Type": "application/json" }, ...init });
  return r.json();
}, { path, init });

try {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForURL(/\/login/);
  if (await page.getByLabel("Nome").count()) await page.getByLabel("Nome").fill("Prova P6");
  await page.getByLabel("Email").fill("p6@example.com");
  await page.getByLabel("Password").fill("password-p6");
  await page.getByRole("button", { name: /Crea accesso|Accedi/ }).click();
  await page.waitForURL(/\/w\//, { timeout: 60000, waitUntil: "commit" });
  const slug = page.url().match(/\/w\/([^/?]+)/)[1];
  const wsId = (await api("/api/auth")).workspaces[0].id;
  const mk = (body) => api("/api/pages", { method: "POST", body: JSON.stringify({ workspace_id: wsId, ...body }) });
  const db = await mk({ title: "Libreria", is_database: true, database_schema: [
    { id: "c_a", name: "Autore", type: "text" },
    { id: "c_s", name: "Stato", type: "text" },
  ] });
  const long = "Un valore molto lungo ".repeat(20);
  await mk({ title: "Libro uno", parent_id: db.id, properties: { Autore: "Rossi", Stato: "Letto" } });
  await mk({ title: "Libro due", parent_id: db.id, properties: { Autore: long } });

  await page.goto(`${base}/w/${slug}?p=${db.id}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="db-settings-btn"]', { timeout: 20000 });
  await setLayout("list");
  await page.waitForSelector('[data-testid="db-list"]', { timeout: 20000 });
  const rows = page.locator('[data-testid="db-list-row"]');
  const r1 = rows.filter({ hasText: "Libro uno" });
  const t1 = await r1.innerText();
  const head = await page.getByTestId("db-list-head").innerText();
  check("intestazione colonne fissa", head.includes("Autore") && head.includes("Stato"), head);
  check("valori visibili", t1.includes("Rossi") && t1.includes("Letto"), t1);
  const xs = await page.evaluate(() => [...document.querySelectorAll('[data-testid="db-list-head"] [data-col], [data-row-id] [data-col]')].map((e) => [e.dataset.col, Math.round(e.getBoundingClientRect().left)]));
  const byCol = {};
  xs.forEach(([c, x]) => (byCol[c] ||= new Set()).add(x));
  check("colonne allineate fra le righe", Object.values(byCol).every((s) => s.size === 1), JSON.stringify(xs));
  const r2 = rows.filter({ hasText: "Libro due" });
  const w = await r2.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
  check("valore lungo troncato (niente overflow)", w.sw <= w.cw + 1, JSON.stringify(w));
} catch (e) {
  console.log("ERRORE", e); failed++;
}
await browser.close();
process.exit(failed ? 1 : 0);
