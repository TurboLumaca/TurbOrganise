/**
 * Test browser: le nuove righe ereditano i filtri attivi della vista.
 * Filtri «è» (select/stato), «contiene» per multi-select, spuntato, numero; Board: il gruppo ha precedenza;
 * un filtro negativo («non è») non imposta nulla.
 * Richiede un database di prova vuoto.
 * Uso: BASE_URL=http://localhost:8080 node scripts/p9-e2e.mjs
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

try {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForURL(/\/login/);
  if (await page.getByLabel("Nome").count()) await page.getByLabel("Nome").fill("Prova P9");
  await page.getByLabel("Email").fill("p9@example.com");
  await page.getByLabel("Password").fill("password-p9");
  await page.getByRole("button", { name: /Crea accesso|Accedi/ }).click();
  await page.waitForURL(/\/w\//, { timeout: 60000, waitUntil: "commit" });
  const slug = page.url().match(/\/w\/([^/?]+)/)[1];
  const wsId = (await api("/api/auth")).workspaces[0].id;

  const db = await api("/api/pages", { method: "POST", body: JSON.stringify({ workspace_id: wsId, title: "Obiettivi e misure", is_database: true, database_schema: [
    { id: "cm", name: "Materia", type: "select", options: [{ label: "Matematica Discreta", color: "#2e8b57" }, { label: "Probabilità", color: "#c0392b" }] },
    { id: "cs", name: "Stato", type: "status", options: [{ label: "Da fare", color: "#c0392b" }, { label: "Fatto", color: "#2e8b57" }] },
    { id: "ca", name: "Attivo", type: "checkbox" },
  ] }) });
  const colId = { Materia: "cm", Stato: "cs", Attivo: "ca" };
  const setViews = (filters) => api(`/api/pages/${db.id}`, { method: "PATCH", body: JSON.stringify({ databaseViews: [
    { id: "vt", name: "Tabella", type: "table", filters },
    { id: "vb", name: "Board", type: "board", groupBy: "Stato", filters },
  ] }) });
  const rowsOf = async () => {
    const r = await api(`/api/pages?workspace_id=${wsId}&parent_id=${db.id}`);
    return Array.isArray(r) ? r : r.pages ?? [];
  };
  // ultima riga creata: quella che non c'era prima del clic
  let known = new Set();
  const snapshot = async () => { known = new Set((await rowsOf()).map((r) => r.id)); };
  const lastRow = async () => {
    const fresh = (await rowsOf()).filter((r) => !known.has(r.id));
    return fresh.length ? { id: fresh[0].id, p: fresh[0].properties ?? {} } : undefined;
  };
  const openView = async (vid, filters) => {
    await setViews(filters);
    await page.goto(`${base}/w/${slug}?p=${db.id}`, { waitUntil: "domcontentloaded" });
    await page.evaluate((v) => localStorage.setItem(`nclone-view-${v.db}`, v.vid), { db: db.id, vid });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(800);
  };

  // 1) Tabella: «Materia è Matematica Discreta» → Nuovo
  const f1 = [{ id: "f1", col: "Materia", op: "is", value: "Matematica Discreta" }];
  await openView("vt", f1);
  await snapshot();
  await page.getByTestId("db-new-row").click();
  await page.waitForTimeout(1200);
  let row = await lastRow();
  check("Nuovo in Tabella eredita «Materia è Matematica Discreta»", row?.p[colId.Materia] === "Matematica Discreta", JSON.stringify(row));

  // 2) Board: il gruppo (Stato = Fatto) prevale; Materia dal filtro
  await openView("vb", f1);
  await snapshot();
  await page.getByLabel("Nuova riga in Fatto").first().click();
  await page.waitForTimeout(1200);
  row = await lastRow();
  check("Board: gruppo Fatto prevale", row?.p[colId.Stato] === "Fatto", JSON.stringify(row));
  check("Board: filtro Materia applicato", row?.p[colId.Materia] === "Matematica Discreta", JSON.stringify(row));

  // 3) Più filtri in AND: Materia è Probabilità + Attivo spuntato
  const f3 = [
    { id: "f3a", col: "Materia", op: "is", value: "Probabilità" },
    { id: "f3b", col: "Attivo", op: "checked", value: "" },
  ];
  await openView("vt", f3);
  await snapshot();
  await page.getByTestId("db-new-row").click();
  await page.waitForTimeout(1200);
  row = await lastRow();
  check("Più filtri: Materia applicato", row?.p[colId.Materia] === "Probabilità", JSON.stringify(row));
  check("Più filtri: spuntato applicato", row?.p[colId.Attivo] === true, JSON.stringify(row));

  // 4) Filtro negativo («non è») non imposta nulla
  await openView("vt", [{ id: "f4", col: "Materia", op: "is_not", value: "Probabilità" }]);
  await snapshot();
  await page.getByTestId("db-new-row").click();
  await page.waitForTimeout(1200);
  row = await lastRow();
  check("«non è» non imposta valori", !row?.p[colId.Materia], JSON.stringify(row));
} catch (e) {
  failed++;
  console.log("FAIL eccezione", e.message);
} finally {
  await browser.close();
}
console.log(failed ? `\n${failed} controlli falliti` : "\nTutti i controlli OK");
process.exit(failed ? 1 : 0);
