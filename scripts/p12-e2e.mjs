/**
 * Test browser: Home personale (Task di più workspace in una vista) e viste collegate di database
 * dentro le pagine (scritte via MCP e inserite dal menu /).
 * Richiede un database di prova vuoto.
 * Uso: BASE_URL=http://localhost:8080 node scripts/p12-e2e.mjs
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
  if (await page.getByLabel("Nome").count()) await page.getByLabel("Nome").fill("Prova P12");
  await page.getByLabel("Email").fill("p12@example.com");
  await page.getByLabel("Password").fill("password-p12");
  await page.getByRole("button", { name: /Crea accesso|Accedi/ }).click();
  await page.waitForURL(/\/w\//, { timeout: 60000, waitUntil: "commit" });
  const slug = page.url().match(/\/w\/([^/?]+)/)[1];
  const token = (await api("/api/tokens", { method: "POST", body: JSON.stringify({ name: "p12" }) })).token;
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

  const ws1 = (await tool("list_workspaces", {}))[0];
  const ws2 = await api("/api/workspaces", { method: "POST", body: JSON.stringify({ name: "Casa", withTasks: false }) });
  const schema = [
    { name: "Stato", type: "status", options: [{ label: "Da fare", group: "todo" }, { label: "In corso", group: "in_progress" }, { label: "Fatto", group: "done" }] },
    { name: "Sezione", type: "select", options: ["Lavoro", "Studio"] },
  ];
  const t1 = await tool("create_database", { workspace_id: ws1.id, title: "Task", schema });
  const t2 = await tool("create_database", { workspace_id: ws2.id, title: "Task", schema });
  await tool("create_page", { parent_id: t1.id, title: "Preparare offerta", properties: { Stato: "Da fare", Sezione: "Lavoro" } });
  await tool("create_page", { parent_id: t1.id, title: "Chiusa ieri", properties: { Stato: "Fatto" } });
  await tool("create_page", { parent_id: t2.id, title: "Comprare scarpe", properties: { Stato: "In corso", Sezione: "Studio" } });

  // ---------- Home personale ----------
  await page.goto(`${base}/w/${slug}?view=hub`, { waitUntil: "domcontentloaded" });
  const home = page.getByTestId("home-personale");
  await home.getByTestId("db-table-groups").waitFor({ timeout: 30000 });
  const text = await home.innerText();
  check("righe di entrambi i workspace", text.includes("Preparare offerta") && text.includes("Comprare scarpe"), text.slice(0, 400));
  check("gruppi per workspace", (await home.locator("[data-group]").count()) === 2, await home.locator("[data-group]").count());
  check("voce di menu Home personale", (await page.getByRole("link", { name: "Home personale" }).count()) >= 1);
  check("2 database inclusi", (await home.getByTestId("home-sources").innerText()).includes("2 database"));

  // niente modifiche allo schema dalla Home
  await home.getByRole("button", { name: "Menu colonna Stato" }).first().click();
  check("menu colonna senza Elimina", (await page.getByRole("menuitem", { name: "Elimina colonna" }).count()) === 0);
  await page.keyboard.press("Escape");

  // board raggruppata per Stato: righe di entrambi i workspace
  await home.getByTestId("db-tab-Board").click();
  await home.getByTestId("db-board").waitFor();
  const board = await home.getByTestId("db-board").innerText();
  check("board con righe dei due workspace", board.includes("Comprare scarpe") && board.includes("Preparare offerta"), board.slice(0, 300));

  // nuova riga nel gruppo del secondo workspace: nasce nel suo database
  await home.getByTestId("db-tab-Per workspace").click();
  const group2 = home.locator(`[data-group="Casa"]`);
  await group2.waitFor();
  await group2.getByRole("button", { name: "Nuova riga in Casa" }).click();
  await page.waitForTimeout(1500);
  const rows2 = await tool("query_database", { database_id: t2.id });
  check("nuova riga nel database di Casa", rows2.total === 2, JSON.stringify(rows2.rows.map((r) => r.title)));
  await page.keyboard.press("Escape");

  // la cella si modifica e finisce nel database di origine
  const q = await api("/api/home");
  const sezione = q.columns.find((c) => c.name === "Sezione");
  check("colonne unite", !!sezione && q.columns[0].name === "Workspace");
  // modifica in blocco dalla Home: il valore finisce nel database di origine (id di colonna diversi)
  const scarpe = q.rows.find((r) => r.title === "Comprare scarpe");
  await home.getByRole("checkbox", { name: "Seleziona Comprare scarpe" }).click();
  await page.getByRole("combobox", { name: "Imposta Stato" }).selectOption("Fatto");
  await page.waitForTimeout(1500);
  check("modifica dalla Home salvata nel suo database", (await tool("get_page", { page_id: scarpe.id })).properties.Stato === "Fatto");
  await page.keyboard.press("Escape");

  // ---------- Vista collegata in una pagina (scritta via MCP) ----------
  await tool("set_database_views", { database_id: t1.id, views: [
    { id: "tutti", name: "Tutti", type: "table" },
    { id: "aperti", name: "Aperti", type: "table", filters: [{ col: "Stato", op: "is_not", value: "Fatto" }] },
  ] });
  const hp = await tool("create_page", { workspace_id: ws1.id, title: "Home lavoro", markdown_content: 'Le mie cose:\n<database view="Aperti">Task</database>' });
  check("pagina con vista collegata creata senza avvisi", !hp.warnings, JSON.stringify(hp.warnings));
  await page.goto(`${base}/w/${slug}?p=${hp.id}`, { waitUntil: "domcontentloaded" });
  const blk = page.getByTestId("dbview-block").first();
  await blk.getByTestId("db-table").waitFor({ timeout: 30000 });
  const btext = await blk.innerText();
  check("vista collegata filtrata", btext.includes("Preparare offerta") && !btext.includes("Chiusa ieri"), btext.slice(0, 300));
  check("solo la vista scelta", (await blk.locator('[data-testid^="db-tab-"]').count()) === 1);
  // apertura della riga in anteprima
  await blk.getByText("Preparare offerta").click();
  await page.waitForTimeout(800);
  check("anteprima della riga", (await page.locator('[role="dialog"], aside').filter({ hasText: "Preparare offerta" }).count()) >= 1);
  await page.keyboard.press("Escape");

  // ---------- Dal menu /: vista collegata e scelta del database ----------
  const empty = await tool("create_page", { workspace_id: ws1.id, title: "Nuova home", markdown_content: "Primo blocco" });
  await page.goto(`${base}/w/${slug}?p=${empty.id}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".bn-editor", { timeout: 20000 });
  await page.locator(".bn-block-outer", { hasText: "Primo blocco" }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/Vista collegata");
  await page.waitForSelector(".bn-suggestion-menu");
  await page.keyboard.press("Enter");
  const picker = page.getByTestId("dbview-picker");
  await picker.waitFor({ timeout: 10000 });
  await picker.locator("select").selectOption(t1.id);
  await page.getByTestId("dbview-block").getByTestId("db-table").waitFor({ timeout: 20000 });
  check("vista collegata dal menu", (await page.getByTestId("dbview-block").innerText()).includes("Chiusa ieri"));
  // la scelta resta salvata
  await page.waitForTimeout(1500);
  const saved = await tool("get_page", { page_id: empty.id });
  check("blocco salvato nel Markdown", saved.markdown.includes(`<database id="${t1.id}">Task</database>`), saved.markdown);

  // database in linea
  await page.locator(".bn-block-outer", { hasText: "Primo blocco" }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/Database in linea");
  await page.waitForSelector(".bn-suggestion-menu");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(2500);
  check("database in linea creato", (await page.getByTestId("dbview-block").count()) === 2);
  const kids = await tool("get_page", { page_id: empty.id });
  check("database in linea è una sottopagina", kids.markdown.includes("Nuovo database"), kids.markdown);

  check("nessun errore", !errors.length && !(await page.getByText("Errore imprevisto").count()), errors.join(" | "));
} catch (e) {
  failed++;
  console.log("FAIL eccezione", e.message);
} finally {
  await browser.close();
}
console.log(failed ? `\n${failed} controlli falliti` : "\nTutti i controlli passati");
process.exit(failed ? 1 : 0);
