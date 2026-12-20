/**
 * Test browser del pannello impostazioni dei database (a destra).
 * Richiede un database di prova vuoto.
 * Uso: BASE_URL=http://localhost:8080 node scripts/p3-e2e.mjs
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

try {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForURL(/\/login/);
  if (await page.getByLabel("Nome").count()) await page.getByLabel("Nome").fill("Prova P3");
  await page.getByLabel("Email").fill("p3@example.com");
  await page.getByLabel("Password").fill("password-p3");
  await page.getByRole("button", { name: /Crea accesso|Accedi/ }).click();
  await page.waitForURL(/\/w\//, { timeout: 60000, waitUntil: "commit" });
  const slug = page.url().match(/\/w\/([^/?]+)/)[1];
  const wsId = (await api("/api/auth")).workspaces[0].id;
  const schema = [
    { id: "c1", name: "Stato", type: "select", options: [{ label: "Aperto", color: "#7a0f1a" }, { label: "Chiuso", color: "#62646c" }] },
    { id: "c2", name: "Mail", type: "email" },
  ];
  const db = await api("/api/pages", { method: "POST", body: JSON.stringify({ workspace_id: wsId, title: "Prova DB", is_database: true, database_schema: schema }) });
  await api("/api/pages", { method: "POST", body: JSON.stringify({ workspace_id: wsId, parent_id: db.id, title: "Riga uno", properties: { c1: "Aperto" } }) });
  await page.goto(`${base}/w/${slug}?p=${db.id}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="db-settings-btn"]', { timeout: 20000 });
  await page.waitForTimeout(800);

  await page.click('[data-testid="db-settings-btn"]');
  const panel = page.locator('[data-testid="db-settings-panel"]');
  await panel.waitFor({ timeout: 5000 });
  const box = await panel.boundingBox();
  check("pannello aperto a destra", box && box.x + box.width > 1400, JSON.stringify(box));

  // layout
  await page.click('[data-testid="settings-layout-list"]');
  await page.waitForTimeout(300);
  check("layout cambia dal pannello", (await page.locator('[data-testid="db-views"] [data-active][data-view-type="list"]').count()) === 1 && (await page.getByTestId("db-list").count()) === 1);

  // nascondi proprietà
  await page.click('[data-testid="settings-layout-table"]');
  await page.getByRole("button", { name: "Nascondi Mail" }).click();
  await page.waitForTimeout(300);
  check("proprietà nascosta in tabella", (await page.locator('th [aria-label="Menu colonna Mail"]').count()) === 0);
  await page.getByRole("button", { name: "Mostra Mail" }).click();
  check("proprietà di nuovo visibile", (await page.locator('th [aria-label="Menu colonna Mail"]').count()) === 1);

  // aggiungi proprietà
  await page.click('[data-testid="settings-add-prop"]');
  await page.fill("#fld-name", "Telefono ufficio");
  await page.selectOption("#fld-type", "phone");
  await page.getByRole("button", { name: "Aggiungi" }).click();
  await page.waitForTimeout(800);
  let cols = (await api(`/api/pages/${db.id}`)).databaseSchema;
  check("proprietà aggiunta dal pannello", cols.some((c) => c.name === "Telefono ufficio" && c.type === "phone"), JSON.stringify(cols));

  // riordina (su)
  await page.getByRole("button", { name: "Sposta su Mail" }).click();
  await page.waitForTimeout(800);
  cols = (await api(`/api/pages/${db.id}`)).databaseSchema;
  check("riordino proprietà", cols[0].name === "Mail", cols.map((c) => c.name).join(","));

  // cambio tipo
  await page.selectOption('[aria-label="Tipo di Mail"]', "text");
  await page.waitForTimeout(800);
  cols = (await api(`/api/pages/${db.id}`)).databaseSchema;
  check("cambio tipo", cols.find((c) => c.name === "Mail").type === "text");

  // rinomina (dialogo esistente)
  await page.getByRole("button", { name: "Modifica Mail" }).click();
  await page.fill("#fld-name", "Email lavoro");
  await page.getByRole("button", { name: "Salva" }).click();
  await page.waitForTimeout(1000);
  cols = (await api(`/api/pages/${db.id}`)).databaseSchema;
  check("rinomina proprietà", cols.some((c) => c.name === "Email lavoro"));

  // filtro + ordinamento + nome vista
  await page.selectOption('[aria-label="Aggiungi filtro (impostazioni)"]', "Stato");
  await panel.getByLabel("Valore del filtro").selectOption("Chiuso");
  await page.waitForTimeout(300);
  check("filtro dal pannello", (await page.locator("tbody tr[data-row-id]").count()) === 0);
  check("etichetta del filtro sotto la barra", (await page.locator("[data-filter-chip]").innerText()).includes("Stato: Chiuso"));
  await panel.getByLabel("Valore del filtro").selectOption("Aperto");
  await page.waitForTimeout(300);
  check("filtro «è» Aperto", (await page.locator("tbody tr[data-row-id]").count()) === 1);
  await panel.getByLabel("Elimina filtro").click();
  await page.selectOption('[aria-label="Ordina per (impostazioni)"]', "Stato");
  const nameInput = page.getByLabel("Nome della vista");
  await nameInput.fill("Aperti");
  await nameInput.blur();
  await page.waitForTimeout(1200);
  const views = (await api(`/api/pages/${db.id}`)).databaseViews;
  check("vista salvata con nome/ordinamento", views[0].name === "Aperti" && views[0].sort?.name === "Stato", JSON.stringify(views));

  // elimina
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Elimina Telefono ufficio" }).click();
  await page.waitForTimeout(800);
  cols = (await api(`/api/pages/${db.id}`)).databaseSchema;
  check("elimina proprietà", !cols.some((c) => c.name === "Telefono ufficio"));

  await page.click('[aria-label="Chiudi impostazioni"]');
  await page.waitForTimeout(500);
  check("pannello chiuso", (await panel.count()) === 0);
} catch (e) {
  console.log("ERRORE", e.message);
  fails++;
}
await browser.close();
process.exit(fails ? 1 : 0);
