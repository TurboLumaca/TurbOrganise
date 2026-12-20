// Pannello riga: se un altro utente modifica la stessa riga, il salvataggio non sovrascrive (409 → avviso).
// Uso: BASE_URL=http://localhost:8080 CHROME_PATH=... OUT=/tmp/rc node scripts/row-conflict-e2e.mjs
import { chromium } from "playwright";
const base = process.env.BASE_URL || "http://localhost:8080";
const out = process.env.OUT || "/tmp/rc";
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
await page.goto(base, { waitUntil: "domcontentloaded" });
await page.waitForURL(/\/login/);
if (await page.getByLabel("Nome").count()) await page.getByLabel("Nome").fill("Prova");
await page.getByLabel("Email").fill("rc@example.com");
await page.getByLabel("Password").fill("password-conflict");
await page.getByRole("button", { name: /Crea accesso|Accedi/ }).click();
await page.waitForURL(/\/w\//, { timeout: 60000, waitUntil: "commit" });
const slug = page.url().match(/\/w\/([^/?]+)/)[1];
const api = (path, method = "GET", body) => page.evaluate(async ([p, m, b]) => {
  const r = await fetch(p, { method: m, headers: { "content-type": "application/json" }, body: b ? JSON.stringify(b) : undefined });
  return r.json();
}, [path, method, body]);
const wss = await api("/api/workspaces");
const ws = (wss.data || wss)[0];
const db = await api("/api/pages", "POST", { workspace_id: ws.id, title: "DB conflitto", is_database: true, database_schema: [{ id: "c1", name: "Stato", type: "text" }] });
const row = await api("/api/pages", "POST", { workspace_id: ws.id, parent_id: db.id, title: "Riga uno" });
const fails = [];
const check = (ok, msg) => { console.log(ok ? "OK" : "FAIL", msg); if (!ok) fails.push(msg); };
await page.goto(`${base}/w/${slug}?p=${db.id}`, { waitUntil: "domcontentloaded" });
await page.getByTitle("Apri la riga").first().click();
await page.locator('[data-peek]').waitFor();
await page.waitForTimeout(1500);
// un altro utente (altra sessione) cambia il contenuto della stessa riga
const other = [{ type: "paragraph", content: [{ type: "text", text: "TESTO ALTRUI", styles: {} }] }];
const cur = await api(`/api/pages/${row.id}`);
await api(`/api/pages/${row.id}`, "PATCH", { content: other, expectedVersion: cur.version });
// l'utente nel pannello scrive: salvataggio automatico → 409
await page.locator('[data-peek] .bn-editor').first().click();
await page.keyboard.type("mio testo");
await page.getByTestId("row-save-conflict").waitFor({ timeout: 10000 });
check(true, "avviso di conflitto mostrato");
let srv = await api(`/api/pages/${row.id}`);
check(JSON.stringify(srv.content).includes("TESTO ALTRUI") && !JSON.stringify(srv.content).includes("mio testo"), "il testo altrui non è stato sovrascritto");
await page.screenshot({ path: `${out}-conflict.png` });
await page.getByTestId("row-conflict-reload").click();
await page.waitForTimeout(1200);
check(await page.getByTestId("row-save-conflict").count() === 0, "ricarica toglie l'avviso");
check(await page.locator('[data-peek]').getByText("TESTO ALTRUI").count() > 0, "dopo ricarica si vede il testo altrui");
// secondo conflitto → sovrascrivi
const cur2 = await api(`/api/pages/${row.id}`);
await api(`/api/pages/${row.id}`, "PATCH", { content: [{ type: "paragraph", content: [{ type: "text", text: "ALTRO TESTO 2", styles: {} }] }], expectedVersion: cur2.version });
await page.locator('[data-peek] .bn-editor').first().click();
await page.keyboard.press("Control+End");
await page.keyboard.type(" extra");
await page.getByTestId("row-save-conflict").waitFor({ timeout: 10000 });
await page.getByTestId("row-conflict-overwrite").click();
await page.waitForTimeout(1200);
srv = await api(`/api/pages/${row.id}`);
check(JSON.stringify(srv.content).includes("extra"), "sovrascrivi salva la tua versione");
check(await page.getByTestId("row-save-conflict").count() === 0, "avviso rimosso dopo sovrascrittura");
await browser.close();
if (fails.length) { console.log(fails.length, "controlli falliti"); process.exit(1); }
