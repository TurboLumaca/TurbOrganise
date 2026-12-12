/**
 * Test browser: rinomina di colonne e opzioni di un database (valori per id di colonna).
 * Le viste, le formule e i valori delle righe devono seguire la rinomina; un nome duplicato è rifiutato.
 * Richiede un database di prova vuoto.
 * Uso: BASE_URL=http://localhost:8080 node scripts/p5-e2e.mjs
 */
import { chromium } from "playwright";

const base = process.env.BASE_URL || "http://localhost:8080";
let fails = 0;
const check = (n, cond, d = "") => { console.log(cond ? "OK" : "FAIL", n, cond ? "" : d); if (!cond) fails++; };
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
const pick = async (name) => { const it = page.getByRole("menuitem", { name }); await it.focus(); await page.keyboard.press("Enter"); };
const api = (path, init) =>
  page.evaluate(async ({ path, init }) => {
    const r = await fetch(path, { headers: { "Content-Type": "application/json" }, ...init });
    return r.json();
  }, { path, init });

try {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForURL(/\/login/);
  if (await page.getByLabel("Nome").count()) await page.getByLabel("Nome").fill("Prova P5");
  await page.getByLabel("Email").fill("p5@example.com");
  await page.getByLabel("Password").fill("password-p5");
  await page.getByRole("button", { name: /Crea accesso|Accedi/ }).click();
  await page.waitForURL(/\/w\//, { timeout: 60000, waitUntil: "commit" });
  const main = page.locator("main");
  const slug = page.url().match(/\/w\/([^/?]+)/)[1];
  const wsId = (await api("/api/auth")).workspaces[0].id;
  const schema = [
    { id: "cs", name: "Stato", type: "select", options: [{ label: "Da fare", color: "#7a0f1a" }, { label: "Fatto", color: "#62646c" }] },
    { id: "cp", name: "Prezzo", type: "number" },
    { id: "cd", name: "Doppio", type: "formula", formula: 'prop("Prezzo") * 2' },
  ];
  const db = await api("/api/pages", { method: "POST", body: JSON.stringify({ workspace_id: wsId, title: "Prova rinomina", is_database: true, database_schema: schema }) });
  await api(`/api/pages/${db.id}`, { method: "PATCH", body: JSON.stringify({ databaseViews: [{ id: "v1", name: "Tabella", type: "table", filterCol: "Stato", filterValue: "Da fare" }] }) });
  await api("/api/pages", { method: "POST", body: JSON.stringify({ workspace_id: wsId, parent_id: db.id, title: "Riga A", properties: { cs: "Da fare", cp: 10 } }) });
  await api("/api/pages", { method: "POST", body: JSON.stringify({ workspace_id: wsId, parent_id: db.id, title: "Riga B", properties: { cs: "Fatto", cp: 3 } }) });
  await page.goto(`${base}/w/${slug}?p=${db.id}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[aria-label="Menu colonna Stato"]', { timeout: 20000 });
  await page.waitForTimeout(1500);
  check("prima: filtro su Stato mostra solo Riga A", (await main.getByText("Riga A").count()) > 0 && (await main.getByText("Riga B").count()) === 0);

  // rinomina colonna e opzione dal menu
  await page.click('[aria-label="Menu colonna Stato"]');
  await pick("Rinomina");
  await page.getByLabel("Nome").fill("Fase");
  await page.getByLabel("Opzioni").fill("Todo, Fatto");
  await page.keyboard.press("Enter");
  await page.waitForSelector('[aria-label="Menu colonna Fase"]', { timeout: 10000 });
  await page.waitForTimeout(800);
  const after = await api(`/api/pages/${db.id}`);
  check("schema: colonna rinominata, id invariato", after.databaseSchema.find((c) => c.id === "cs")?.name === "Fase");
  check("vista: il filtro ha seguito la colonna", after.databaseViews[0].filterCol === "Fase", JSON.stringify(after.databaseViews));
  check("il filtro funziona ancora (Riga A visibile, B no)", (await main.getByText("Riga A").count()) > 0 && (await main.getByText("Riga B").count()) === 0);
  const rows = await api(`/api/pages?workspace_id=${wsId}&parent_id=${db.id}`);
  const a = rows.find((r) => r.title === "Riga A");
  check("valore della riga migrato sull'opzione rinominata", a.properties.cs === "Todo", JSON.stringify(a.properties));
  check("la cella mostra il nuovo valore", (await main.getByText("Todo").count()) > 0);

  // rinomina colonna usata da una formula
  await page.click('[aria-label="Menu colonna Prezzo"]');
  await pick("Rinomina");
  await page.getByLabel("Nome").fill("Costo");
  await page.keyboard.press("Enter");
  await page.waitForSelector('[aria-label="Menu colonna Costo"]', { timeout: 10000 });
  await page.waitForTimeout(600);
  const s2 = (await api(`/api/pages/${db.id}`)).databaseSchema;
  check("formula aggiornata dopo la rinomina", s2.find((c) => c.id === "cd").formula === 'prop("Costo") * 2', JSON.stringify(s2));
  check("la formula calcola ancora (20)", (await main.getByText("20", { exact: true }).count()) > 0);

  // nome duplicato rifiutato con messaggio
  await page.click('[aria-label="Menu colonna Costo"]');
  await pick("Rinomina");
  await page.getByLabel("Nome").fill("fase");
  await page.keyboard.press("Enter");
  await page.waitForSelector('[data-testid="schema-error"]', { timeout: 8000 });
  check("nome duplicato: messaggio d'errore", true);
  check("nome duplicato: la colonna non è cambiata", (await api(`/api/pages/${db.id}`)).databaseSchema.find((c) => c.id === "cp").name === "Costo");

  // cambio tipo da menu: testo del valore, nessuna perdita
  await page.click('[aria-label="Menu colonna Fase"]');
  await pick("Tipo: Multi-select");
  await page.waitForTimeout(1000);
  const rows2 = await api(`/api/pages?workspace_id=${wsId}&parent_id=${db.id}`);
  const a2 = rows2.find((r) => r.title === "Riga A");
  check("cambio tipo select → multi-select converte il valore", JSON.stringify(a2.properties.cs) === JSON.stringify(["Todo"]), JSON.stringify(a2.properties));
} catch (e) {
  console.log("ERRORE", e.message);
  fails++;
}
await browser.close();
process.exit(fails ? 1 : 0);
