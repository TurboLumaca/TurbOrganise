/**
 * Test browser: vista Lista con molte proprietà (100+ righe, 12 colonne).
 * Mostra tutte le proprietà attive in colonne allineate, con scroll orizzontale, titolo e intestazione sticky.
 * Richiede un database di prova vuoto.
 * Uso: BASE_URL=http://localhost:8080 OUT=/tmp/shots node scripts/p8-e2e.mjs
 */
import { chromium } from "playwright";

const base = process.env.BASE_URL || "http://localhost:8080";
const out = process.env.OUT;
let failed = 0;
const check = (n, c, d = "") => { console.log(c ? "OK" : "FAIL", n, c ? "" : d); if (!c) failed++; };
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const api = (path, init) => page.evaluate(async ({ path, init }) => {
  const r = await fetch(path, { headers: { "Content-Type": "application/json" }, ...init });
  return r.json();
}, { path, init });

try {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForURL(/\/login/);
  if (await page.getByLabel("Nome").count()) await page.getByLabel("Nome").fill("Prova P8");
  await page.getByLabel("Email").fill("p8@example.com");
  await page.getByLabel("Password").fill("password-p8");
  await page.getByRole("button", { name: /Crea accesso|Accedi/ }).click();
  await page.waitForURL(/\/w\//, { timeout: 60000, waitUntil: "commit" });
  const slug = page.url().match(/\/w\/([^/?]+)/)[1];
  const wsId = (await api("/api/auth")).workspaces[0].id;
  const mk = (body) => api("/api/pages", { method: "POST", body: JSON.stringify({ workspace_id: wsId, ...body }) });
  const db = await mk({ title: "Obiettivi e misure", is_database: true, database_schema: [
    { id: "c1", name: "Data", type: "date" },
    { id: "c2", name: "Materia", type: "select", options: [{ name: "Matematica Discreta e Probabilità", color: "green" }, { name: "Telecomunicazioni", color: "blue" }] },
    { id: "c3", name: "tempo", type: "text" },
    { id: "c4", name: "tipologia fonte", type: "select", options: [{ name: "PDF focused", color: "purple" }] },
    { id: "c5", name: "raggiunto", type: "text" },
    { id: "c6", name: "fatto", type: "number" },
    { id: "c7", name: "mantenere", type: "text" },
    { id: "c8", name: "motivo", type: "text" },
    { id: "c9", name: "Cambiare", type: "text" },
  ] });
  const long = "leggere prima e avere un focus preciso sul problema da risolvere, senza distrazioni ";
  for (let i = 0; i < 110; i++) {
    await mk({ title: `${i % 3 ? "mappare" : "leggere"} ${i + 1} pagine e chiarire le terminologie del capitolo`, parent_id: db.id, properties: {
      Data: `2026-11-${String((i % 28) + 1).padStart(2, "0")}`,
      Materia: i % 4 ? "Matematica Discreta e Probabilità" : "Telecomunicazioni",
      tempo: `${15 + (i % 3) * 5} min`,
      "tipologia fonte": i % 5 ? undefined : "PDF focused",
      raggiunto: i % 2 ? "sì" : "no, 3 pagine complete",
      fatto: i % 7 ? 20 + i : undefined,
      mantenere: long, motivo: long, Cambiare: long,
    } });
  }
  await page.goto(`${base}/w/${slug}?p=${db.id}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="db-settings-btn"]', { timeout: 20000 });
  await page.click('[data-testid="db-settings-btn"]');
  await page.click('[data-testid="settings-layout-list"]');
  await page.click('[aria-label="Chiudi impostazioni"]');
  await page.waitForSelector('[data-testid="db-list-row"]', { timeout: 20000 });

  const cols = () => page.evaluate(() => [...document.querySelectorAll('[data-testid="db-list-head"] [data-col]')].map((e) => e.dataset.col));
  let c = await cols();
  check("di default tutte le 9 proprietà", c.length === 9, c.join());
  const rows = await page.locator('[data-testid="db-list-row"]').count();
  check("100+ righe", rows >= 100, String(rows));
  const heights = await page.evaluate(() => [...new Set([...document.querySelectorAll('[data-testid="db-list-row"]')].map((e) => Math.round(e.getBoundingClientRect().height)))]);
  check("tutte le righe alte uguali (una riga)", heights.length === 1, heights.join());
  const xs = await page.evaluate(() => [...document.querySelectorAll('[data-testid="db-list-head"] [data-col], [data-row-id] [data-col]')].map((e) => [e.dataset.col, Math.round(e.getBoundingClientRect().left)]));
  const byCol = {};
  xs.forEach(([k, x]) => (byCol[k] ||= new Set()).add(x));
  check("colonne allineate", Object.values(byCol).every((s) => s.size === 1));
  const sc = await page.evaluate(() => { const l = document.querySelector('[data-testid="db-list"]'); return { w: l.scrollWidth, c: l.clientWidth }; });
  check("scroll orizzontale presente a 1440px", sc.w > sc.c + 20, JSON.stringify(sc));
  const stick = async () => page.evaluate(() => {
    const l = document.querySelector('[data-testid="db-list"]');
    const t = document.querySelector('[data-testid="db-list-row"] .db-list-title').getBoundingClientRect();
    const h = document.querySelector('[data-testid="db-list-head"]').getBoundingClientRect();
    return { tl: Math.round(t.left - l.getBoundingClientRect().left), ht: Math.round(h.top - l.getBoundingClientRect().top), sl: l.scrollLeft };
  });
  await page.evaluate(() => { document.querySelector('[data-testid="db-list"]').scrollLeft = 99999; });
  await page.waitForTimeout(200);
  let st = await stick();
  check("titolo sticky a sinistra dopo scroll orizzontale", st.sl > 0 && Math.abs(st.tl) <= 1, JSON.stringify(st));
  const lastVisible = await page.evaluate(() => { const l = document.querySelector('[data-testid="db-list"]').getBoundingClientRect(); const e = [...document.querySelectorAll('[data-testid="db-list-head"] [data-col]')].pop().getBoundingClientRect(); return e.right <= l.right + 1 && e.left >= l.left; });
  check("ultima colonna raggiungibile", lastVisible);
  if (out) {
    await page.screenshot({ path: `${out}/lista-scroll-chiaro.png` });
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${out}/lista-scroll-scuro.png` });
    await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  }
  await page.evaluate(() => { const l = document.querySelector('[data-testid="db-list"]'); l.scrollTop = 400; });
  await page.waitForTimeout(200);
  st = await stick();
  check("intestazione sticky dopo scroll verticale", Math.abs(st.ht) <= 1, JSON.stringify(st));
  await page.evaluate(() => { const l = document.querySelector('[data-testid="db-list"]'); l.scrollTop = 0; l.scrollLeft = 0; });
  const tip = await page.locator('[data-row-id] [data-col="Materia"]').first().getAttribute("title");
  check("tooltip sul valore", !!tip, String(tip));
  if (out) await page.screenshot({ path: `${out}/lista-chiaro.png` });
  if (out) {
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${out}/lista-scuro.png` });
  }

  // nascondere una proprietà dalle impostazioni la toglie dalla lista, e la scelta resta dopo il ricarico
  await page.click('[data-testid="db-settings-btn"]');
  await page.click('[aria-label="Nascondi motivo"]');
  await page.click('[aria-label="Chiudi impostazioni"]');
  c = await cols();
  check("proprietà nascosta", c.length === 8 && !c.includes("motivo"), c.join());
  await page.waitForTimeout(1200);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="db-list-head"]', { timeout: 20000 });
  c = await cols();
  check("scelta salvata dopo il ricarico", c.length === 8 && !c.includes("motivo"), c.join());
} catch (e) {
  console.error(e);
  failed++;
}
await browser.close();
process.exit(failed ? 1 : 0);
