/**
 * Test browser: database in stile Notion/AFFiNE.
 * Filtri multipli con operatori, ordinamenti multipli, raggruppamento in Tabella,
 * calcoli a piè di tabella, apertura delle righe (laterale, centrata, pagina intera)
 * con le proprietà anche a pagina intera, calendario per data scelta e rinomina che segue i filtri.
 * Richiede un database di prova vuoto.
 * Uso: BASE_URL=http://localhost:8080 node scripts/p7-e2e.mjs
 */
import { chromium } from "playwright";

const base = process.env.BASE_URL || "http://localhost:8080";
let failed = 0;
const check = (n, c, d = "") => { console.log(c ? "OK" : "FAIL", n, c ? "" : d); if (!c) failed++; };
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const api = (path, init) => page.evaluate(async ({ path, init }) => {
  const r = await fetch(path, { headers: { "Content-Type": "application/json" }, ...init });
  return r.json();
}, { path, init });
const titles = async () => (await page.locator('tbody tr[data-row-id] button[title="Apri la riga"]').allInnerTexts()).map((t) => t.trim());

try {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForURL(/\/login/);
  if (await page.getByLabel("Nome").count()) await page.getByLabel("Nome").fill("Prova P7");
  await page.getByLabel("Email").fill("p7@example.com");
  await page.getByLabel("Password").fill("password-p7");
  await page.getByRole("button", { name: /Crea accesso|Accedi/ }).click();
  await page.waitForURL(/\/w\//, { timeout: 60000, waitUntil: "commit" });
  const slug = page.url().match(/\/w\/([^/?]+)/)[1];
  const wsId = (await api("/api/auth")).workspaces[0].id;
  const mk = (body) => api("/api/pages", { method: "POST", body: JSON.stringify({ workspace_id: wsId, ...body }) });
  const db = await mk({ title: "Compiti", is_database: true, database_schema: [
    { id: "cs", name: "Stato", type: "status", options: [{ label: "Da fare", color: "#c0392b" }, { label: "Fatto", color: "#2e8b57" }] },
    { id: "cp", name: "Punti", type: "number" },
    { id: "cd", name: "Inizio", type: "date" },
    { id: "ce", name: "Consegna", type: "date" },
  ] });
  const month = new Date().toISOString().slice(0, 7);
  await mk({ title: "Alfa", parent_id: db.id, properties: { cs: "Da fare", cp: 5, cd: `${month}-10`, ce: `${month}-12` } });
  await mk({ title: "Beta", parent_id: db.id, properties: { cs: "Fatto", cp: 20, cd: `${month}-11`, ce: `${month}-14` } });
  await mk({ title: "Gamma", parent_id: db.id, properties: { cs: "Da fare", cp: 12, cd: `${month}-11` } });
  await mk({ title: "Delta", parent_id: db.id, properties: { cp: 12 } });

  await page.goto(`${base}/w/${slug}?p=${db.id}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("tbody tr[data-row-id]", { timeout: 20000 });
  await page.waitForTimeout(600);

  // ---------- filtri multipli con operatori ----------
  await page.getByLabel("Filtro", { exact: true }).click();
  await page.getByTestId("filter-prop-Punti").click();
  await page.getByLabel("Operatore del filtro").selectOption("gt");
  await page.getByLabel("Valore del filtro").fill("10");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  check("filtro numerico > 10", JSON.stringify((await titles()).sort()) === JSON.stringify(["Beta", "Delta", "Gamma"]), JSON.stringify(await titles()));
  await page.getByLabel("Aggiungi un filtro").click(); // «+ Filtro» sotto la barra
  await page.getByTestId("filter-prop-Stato").click();
  await page.getByLabel("Operatore del filtro").selectOption("is_not");
  await page.getByLabel("Valore del filtro").selectOption("Fatto");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  check("due filtri in AND", JSON.stringify((await titles()).sort()) === JSON.stringify(["Delta", "Gamma"]), JSON.stringify(await titles()));
  check("etichette dei filtri sotto la barra", (await page.locator("[data-filter-chip]").count()) === 2);

  // ---------- ordinamenti multipli ----------
  await page.getByLabel("Ordina", { exact: true }).click();
  await page.getByTestId("sort-prop-Punti").click();
  await page.getByLabel("Direzione ordinamento 1").selectOption("desc");
  await page.getByRole("button", { name: "Aggiungi ordinamento" }).click();
  await page.getByRole("menuitem", { name: "Titolo" }).click();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  check("ordinamento Punti ↓ poi Titolo ↑", JSON.stringify(await titles()) === JSON.stringify(["Delta", "Gamma"]), JSON.stringify(await titles()));
  let view = (await api(`/api/pages/${db.id}`)).databaseViews?.[0];
  check("vista salvata con filtri e ordinamenti", view?.filters?.length === 2 && view?.sorts?.length === 2 && view?.sort?.name === "Punti", JSON.stringify(view));

  // rinomina: filtri e ordinamenti seguono la colonna
  await api(`/api/pages/${db.id}/schema`, { method: "PATCH", body: JSON.stringify({ columnId: "cp", name: "Score" }) });
  view = (await api(`/api/pages/${db.id}`)).databaseViews?.[0];
  check("rinomina aggiorna filtri e ordinamenti", view.filters.some((f) => f.col === "Score") && view.sorts[0].name === "Score", JSON.stringify(view));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("tbody tr[data-row-id]", { timeout: 20000 });
  await page.waitForTimeout(600);
  check("dopo la rinomina il filtro funziona", JSON.stringify(await titles()) === JSON.stringify(["Delta", "Gamma"]), JSON.stringify(await titles()));

  // togli tutto
  for (let i = 0; i < 2; i++) {
    await page.locator("[data-filter-chip]").first().click();
    await page.getByLabel("Elimina filtro").click();
    await page.waitForTimeout(200);
  }
  await page.getByLabel("Modifica ordinamenti").click();
  await page.getByRole("button", { name: "Rimuovi", exact: true }).click();
  await page.waitForTimeout(400);
  check("filtri e ordinamenti rimossi", (await titles()).length === 4 && (await page.getByTestId("db-filter-bar").count()) === 0, JSON.stringify(await titles()));

  // ---------- calcoli a piè di tabella ----------
  await page.getByLabel("Calcolo Score").click();
  await page.getByRole("menuitem", { name: "Somma" }).click();
  await page.waitForTimeout(300);
  check("somma a piè di colonna", (await page.getByLabel("Calcolo Score").innerText()).includes("49"), await page.getByLabel("Calcolo Score").innerText());

  // ---------- raggruppamento in Tabella ----------
  await page.click('[data-testid="db-settings-btn"]');
  await page.getByLabel("Raggruppa per").selectOption("Stato");
  await page.click('[aria-label="Chiudi impostazioni"]');
  await page.waitForTimeout(400);
  const groups = await page.locator("[data-testid=db-table-groups] > section").evaluateAll((els) => els.map((e) => `${e.dataset.group}:${e.querySelectorAll("tbody tr[data-row-id]").length}`));
  check("tabella raggruppata per Stato", JSON.stringify(groups) === JSON.stringify(["__none__:1", "Da fare:2", "Fatto:1"]), JSON.stringify(groups));
  await page.getByLabel("Chiudi il gruppo Da fare").click();
  await page.waitForTimeout(200);
  check("gruppo richiuso", (await page.locator('section[data-group="Da fare"] tbody').count()) === 0);
  // nuova riga in un gruppo: eredita il valore
  await page.locator('section[data-group="Fatto"] tbody').getByRole("button", { name: "Nuova" }).click();
  await page.waitForSelector('[data-peek="side"]', { timeout: 8000 });
  const rowsNow = await api(`/api/pages?workspace_id=${wsId}&parent_id=${db.id}`);
  check("nuova riga nel gruppo Fatto", rowsNow.filter((r) => r.properties?.cs === "Fatto").length === 2, JSON.stringify(rowsNow.map((r) => r.properties)));

  // ---------- apertura delle righe ----------
  check("anteprima laterale predefinita", (await page.locator('[data-peek="side"]').count()) === 1);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  await page.click('[data-testid="db-settings-btn"]');
  await page.click('[data-testid="settings-open-center"]');
  await page.click('[aria-label="Chiudi impostazioni"]');
  await page.waitForTimeout(400);
  const beta = page.locator("tbody tr[data-row-id]", { hasText: "Beta" });
  await beta.hover();
  await beta.getByLabel("Apri Beta").click();
  await page.waitForSelector('[data-peek="center"]', { timeout: 8000 });
  check("anteprima centrata", true);
  // proprietà nella scheda: cambio di stato salvato
  await page.locator('[data-peek="center"] [data-prop="Stato"] select').selectOption("Da fare");
  await page.waitForTimeout(800);
  const betaRow = (await api(`/api/pages?workspace_id=${wsId}&parent_id=${db.id}`)).find((r) => r.title === "Beta");
  check("proprietà modificata dalla scheda", betaRow.properties.cs === "Da fare", JSON.stringify(betaRow.properties));
  await page.getByLabel("Espandi").click();
  await page.waitForURL(new RegExp(`p=${betaRow.id}`), { timeout: 8000 });
  await page.waitForSelector('[data-testid="row-properties"]', { timeout: 10000 });
  check("pagina intera mostra le proprietà", (await page.locator('[data-testid="row-properties"]').innerText()).includes("Score"));
  await page.locator('[data-testid="row-properties"] [data-prop="Stato"] select').selectOption("Fatto");
  await page.waitForTimeout(800);
  check("proprietà modificata a pagina intera", (await api(`/api/pages/${betaRow.id}`)).properties.cs === "Fatto");
  // il contenuto si salva ancora (la versione segue le modifiche delle proprietà)
  await page.locator(".bn-editor").first().click();
  await page.keyboard.type("Nota della riga");
  await page.waitForTimeout(2500);
  check("contenuto salvato dopo la modifica delle proprietà", JSON.stringify((await api(`/api/pages/${betaRow.id}`)).content).includes("Nota della riga") && (await page.getByTestId("save-conflict").count()) === 0);

  // ---------- calendario per la data scelta ----------
  await page.goto(`${base}/w/${slug}?p=${db.id}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="db-views"]', { timeout: 20000 });
  await page.getByLabel("Aggiungi vista").click();
  await page.getByRole("menuitem", { name: "Calendario" }).click();
  await page.waitForSelector('[data-testid="db-calendar"]');
  check("calendario: prima data (Inizio)", (await page.locator(`[data-day="${month}-11"] [data-row-id]`).count()) === 2);
  await page.click('[data-testid="db-settings-btn"]');
  await page.getByLabel("Data del calendario").selectOption("Consegna");
  await page.click('[aria-label="Chiudi impostazioni"]');
  await page.waitForTimeout(400);
  check("calendario per Consegna", (await page.locator(`[data-day="${month}-14"] [data-row-id]`).count()) === 1 && (await page.locator(`[data-day="${month}-11"] [data-row-id]`).count()) === 0);
  await page.locator(`[data-day="${month}-12"] [data-row-id]`).first().dragTo(page.locator(`[data-day="${month}-20"]`));
  await page.waitForTimeout(1000);
  const alfa = (await api(`/api/pages?workspace_id=${wsId}&parent_id=${db.id}`)).find((r) => r.title === "Alfa");
  check("trascinare nel calendario cambia la data", alfa.properties.ce === `${month}-20`, JSON.stringify(alfa.properties));
} catch (e) {
  console.log("ERRORE", e); failed++;
}
await browser.close();
process.exit(failed ? 1 : 0);
