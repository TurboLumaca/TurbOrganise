/**
 * Test browser: nuove opzioni dal menu di una cella select / multi-select (come «Crea» di Notion).
 * Richiede un database di prova vuoto.
 * Uso: BASE_URL=http://localhost:8080 node scripts/p13-e2e.mjs
 */
import { chromium } from "playwright";

const base = process.env.BASE_URL || "http://localhost:8080";
let failed = 0;
const check = (n, c, d = "") => { console.log(c ? "OK" : "FAIL", n, c ? "" : d); if (!c) failed++; };
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const api = (path, init) => page.evaluate(async ({ path, init }) => {
  const r = await fetch(path, { headers: { "Content-Type": "application/json" }, ...init });
  return r.json();
}, { path, init });

try {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForURL(/\/login/);
  if (await page.getByLabel("Nome").count()) await page.getByLabel("Nome").fill("Prova P13");
  await page.getByLabel("Email").fill("p13@example.com");
  await page.getByLabel("Password").fill("password-p13");
  await page.getByRole("button", { name: /Crea accesso|Accedi/ }).click();
  await page.waitForURL(/\/w\//, { timeout: 60000, waitUntil: "commit" });
  const slug = page.url().match(/\/w\/([^/?]+)/)[1];
  const token = (await api("/api/tokens", { method: "POST", body: JSON.stringify({ name: "p13" }) })).token;
  const tool = async (name, args) => {
    const r = await page.evaluate(async ({ token, name, args }) => {
      const res = await fetch("/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      });
      return res.json();
    }, { token, name, args });
    const text = r.result.content[0].text;
    return r.result.isError ? { error: text } : JSON.parse(text);
  };

  const ws = (await tool("list_workspaces", {}))[0];
  const db = await tool("create_database", {
    workspace_id: ws.id,
    title: "Prova opzioni",
    schema: [
      { name: "Sezione", type: "select", options: [{ label: "Lavoro", color: "#7a0f1a" }] },
      { name: "Tag", type: "multiselect", options: [{ label: "Urgente", color: "#a4525a" }] },
    ],
  });
  if (db.error) throw new Error("create_database: " + db.error);
  const row = await tool("create_page", { parent_id: db.id, title: "Riga di prova" });
  if (row.error) throw new Error("create_page: " + row.error);

  await page.goto(`${base}/w/${slug}?p=${row.id}`, { waitUntil: "domcontentloaded" });
  const sez = page.locator('[data-prop="Sezione"] select');
  await sez.waitFor({ timeout: 30000 });

  // select singola: «Nuova opzione…» apre il riquadro, «Crea» aggiunge l'opzione e la assegna
  await sez.selectOption("__new_option__").catch(async () => {
    await sez.evaluate((el) => {
      const opt = [...el.options].find((o) => o.textContent.includes("Nuova opzione"));
      el.value = opt.value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
  });
  const input = page.getByLabel("Nuova opzione di Sezione");
  await input.waitFor({ timeout: 5000 });
  await input.fill("Studio");
  await page.getByTestId("create-option").click();
  await page.waitForTimeout(800);

  const after = await api(`/api/pages/${db.id}`);
  const labels = (after.databaseSchema || []).find((c) => c.name === "Sezione")?.options?.map((o) => o.label) || [];
  check("nuova opzione salvata nello schema", labels.includes("Studio"), JSON.stringify(labels));
  const rowNow = await api(`/api/pages/${row.id}`);
  const val = Object.values(rowNow.properties || {}).includes("Studio");
  check("opzione assegnata alla riga", val, JSON.stringify(rowNow.properties));

  // multi-select: stessa cosa, la nuova opzione si aggiunge ai tag
  const tag = page.locator('[data-prop="Tag"] select[aria-label="Aggiungi Tag"]');
  await tag.evaluate((el) => {
    const opt = [...el.options].find((o) => o.textContent.includes("Nuova opzione"));
    el.value = opt.value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.getByLabel("Nuova opzione di Tag").fill("Casa");
  await page.getByTestId("create-option").click();
  await page.waitForTimeout(800);
  const after2 = await api(`/api/pages/${db.id}`);
  const tags = (after2.databaseSchema || []).find((c) => c.name === "Tag")?.options?.map((o) => o.label) || [];
  check("nuovo tag salvato nello schema", tags.includes("Casa"), JSON.stringify(tags));

  // opzione già esistente: non viene duplicata
  await sez.evaluate((el) => {
    const opt = [...el.options].find((o) => o.textContent.includes("Nuova opzione"));
    el.value = opt.value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.getByLabel("Nuova opzione di Sezione").fill("lavoro");
  await page.getByTestId("create-option").click();
  await page.waitForTimeout(800);
  const after3 = await api(`/api/pages/${db.id}`);
  const n = (after3.databaseSchema || []).find((c) => c.name === "Sezione")?.options?.length;
  check("nessun duplicato per opzione esistente", n === 2, String(n));

  check("nessun errore di pagina", errors.length === 0, errors.join(" | "));
} catch (e) {
  await page.screenshot({ path: "/tmp/p13-fail.png" }).catch(() => {});
  check("esecuzione", false, e.stack || String(e));
} finally {
  await browser.close();
  console.log(failed ? `${failed} controlli falliti` : "Tutti i controlli superati");
  process.exit(failed ? 1 : 0);
}
