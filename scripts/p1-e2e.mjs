/**
 * Test browser delle funzioni P1 (colonne, drag di blocchi e pagine, ecc.).
 * Richiede un database di prova vuoto: crea il proprietario al primo accesso.
 * Uso: BASE_URL=http://localhost:8080 node scripts/p1-e2e.mjs
 */
import { chromium } from "playwright";

const base = process.env.BASE_URL || "http://localhost:8080";
const results = [];
const pass = (n) => { results.push({ n, ok: true }); console.log("OK", n); };
const fail = (n, d) => { results.push({ n, ok: false, d: String(d) }); console.log("FAIL", n, d); };
const check = (n, cond, d) => (cond ? pass(n) : fail(n, d));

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

const api = (path, init) =>
  page.evaluate(async ({ path, init }) => {
    const r = await fetch(path, { headers: { "Content-Type": "application/json" }, ...init });
    return r.json();
  }, { path, init });
const para = (id, text) => ({ id, type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] });

/** Trascina il blocco (dalla maniglia del side menu) fino alle coordinate indicate. */
async function dragBlock(blockText, to) {
  const block = page.locator(".bn-block-outer", { hasText: blockText }).last();
  await block.hover();
  const handle = page.locator(".bn-side-menu [draggable='true'], .bn-side-menu .bn-drag-handle, .bn-side-menu button[draggable]").first();
  await handle.waitFor({ timeout: 5000 });
  const hb = await handle.boundingBox();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + 30, hb.y + 10, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 15 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  await page.waitForTimeout(1500);
}

try {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForURL(/\/login/);
  if (await page.getByLabel("Nome").count()) await page.getByLabel("Nome").fill("Prova P1");
  await page.getByLabel("Email").fill("p1@example.com");
  await page.getByLabel("Password").fill("password-p1");
  await page.getByRole("button", { name: /Crea accesso|Accedi/ }).click();
  await page.waitForURL(/\/w\//, { timeout: 60000, waitUntil: "commit" });
  const slug = page.url().match(/\/w\/([^/?]+)/)[1];
  const auth = await api("/api/auth");
  const wsId = auth.workspaces[0].id;
  const mk = (body) => api("/api/pages", { method: "POST", body: JSON.stringify({ workspace_id: wsId, ...body }) });

  // ---------- 1. Colonne ----------
  const pA = await mk({ title: "Pagina A", content: [para("a1", "Primo blocco"), para("a2", "Secondo blocco")] });
  const pB = await mk({ title: "Pagina B", content: [] });
  const pT = await mk({ title: "Pagina Toggle", content: [
    { id: "t1", type: "toggleListItem", props: {}, content: [{ type: "text", text: "Il mio toggle", styles: {} }], children: [] },
    para("t2", "Blocco da annidare"),
  ] });

  await page.goto(`${base}/w/${slug}?p=${pA.id}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".bn-editor", { timeout: 20000 });
  await page.locator(".bn-block-outer", { hasText: "Secondo blocco" }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/3 colonne");
  await page.waitForSelector(".bn-suggestion-menu");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
  check("slash: 3 colonne", (await page.locator(".bn-block-column").count()) === 3, await page.locator(".bn-block-column").count());

  // drag laterale: «Primo blocco» sul bordo destro di «Secondo blocco» → colonne
  const target = await page.locator(".bn-block-outer", { hasText: "Secondo blocco" }).last().boundingBox();
  await dragBlock("Primo blocco", { x: target.x + target.width - 8, y: target.y + target.height / 2 });
  await page.waitForTimeout(1500);
  const docA = await api(`/api/pages/${pA.id}`);
  const lists = docA.content.filter((b) => b.type === "columnList");
  check("drag laterale crea colonne", lists.some((l) => JSON.stringify(l).includes("Primo blocco") && JSON.stringify(l).includes("Secondo blocco")), JSON.stringify(docA.content).slice(0, 300));

  // ---------- 2. Drag dentro un toggle ----------
  await page.goto(`${base}/w/${slug}?p=${pT.id}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".bn-editor", { timeout: 20000 });
  await page.waitForTimeout(400);
  const tg = await page.locator('[data-content-type="toggleListItem"]').first().boundingBox();
  await dragBlock("Blocco da annidare", { x: tg.x + tg.width / 2, y: tg.y + tg.height / 2 });
  const docT = await api(`/api/pages/${pT.id}`);
  const toggle = docT.content.find((b) => b.type === "toggleListItem");
  check("drag dentro il toggle", toggle && JSON.stringify(toggle.children).includes("Blocco da annidare") && docT.content.length <= 2, JSON.stringify(docT.content).slice(0, 300));

  // ---------- 3. Drag di un blocco su una pagina della barra ----------
  await page.goto(`${base}/w/${slug}?p=${pA.id}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".bn-editor", { timeout: 20000 });
  await page.waitForTimeout(400);
  await page.locator(".bn-block-outer", { hasText: "Secondo blocco" }).last().click();
  const sbB = await page.locator(`aside [data-page-id="${pB.id}"]`).first().boundingBox();
  await dragBlock("Secondo blocco", { x: sbB.x + sbB.width / 2, y: sbB.y + sbB.height / 2 });
  await page.waitForTimeout(1500);
  const docB = await api(`/api/pages/${pB.id}`);
  const docA2 = await api(`/api/pages/${pA.id}`);
  check("blocco spostato su pagina della barra", JSON.stringify(docB.content).includes("Secondo blocco") && !JSON.stringify(docA2.content).includes("Secondo blocco"), JSON.stringify(docB.content).slice(0, 200));

  // ---------- 4. Drag pagine nella barra ----------
  const rowOf = (id) => page.locator(`aside [data-page-id="${id}"]`).first();
  const bT = await rowOf(pT.id).boundingBox();
  await rowOf(pB.id).dragTo(rowOf(pT.id), { targetPosition: { x: bT.width / 2, y: bT.height / 2 } });
  await page.waitForTimeout(1500);
  const list1 = await api(`/api/pages?workspace_id=${wsId}`);
  check("pagina trascinata dentro un'altra", list1.find((p) => p.id === pB.id)?.parentId === pT.id, JSON.stringify(list1.map((p) => [p.title, p.parentId])));

  const bA = await rowOf(pA.id).boundingBox();
  await rowOf(pT.id).dragTo(rowOf(pA.id), { targetPosition: { x: bA.width / 2, y: 2 } });
  await page.waitForTimeout(1500);
  const list2 = await api(`/api/pages?workspace_id=${wsId}`);
  const roots = list2.filter((p) => !p.parentId).map((p) => p.title);
  check("riordino pagine nella barra", roots.indexOf("Pagina Toggle") < roots.indexOf("Pagina A"), JSON.stringify(roots));

  // ---------- 5. Proprietà nuove ----------
  const other = await mk({ title: "Clienti", is_database: true, database_schema: [] });
  const cli = await mk({ title: "ACME", parent_id: other.id });
  const schema = [
    { id: "c_p", name: "Prezzo", type: "number" },
    { id: "c_q", name: "Quantità", type: "number" },
    { id: "c_e", name: "Email", type: "email" },
    { id: "c_t", name: "Telefono", type: "phone" },
    { id: "c_f", name: "Allegati", type: "file" },
    { id: "c_r", name: "Cliente", type: "relation", relationDbId: other.id },
    { id: "c_x", name: "Totale", type: "formula", formula: 'prop("Prezzo") * prop("Quantità")' },
    { id: "c_ct", name: "Creato il", type: "created_time" },
    { id: "c_cb", name: "Creato da", type: "created_by" },
    { id: "c_le", name: "Ultima modifica", type: "last_edited" },
    { id: "c_id", name: "ID", type: "id", prefix: "ORD" },
  ];
  const ord = await mk({ title: "Ordini", is_database: true, database_schema: schema });
  await mk({ title: "Ordine uno", parent_id: ord.id, properties: { c_p: 12.5, c_q: 4, c_e: "a@example.com", c_r: [cli.id] } });
  await mk({ title: "Ordine due", parent_id: ord.id, properties: { c_p: 3, c_q: 2 } });
  await page.goto(`${base}/w/${slug}?p=${ord.id}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("table", { timeout: 20000 });
  await page.waitForTimeout(600);
  const r1 = page.locator("tbody tr", { hasText: "Ordine uno" });
  const t1 = await r1.innerText();
  check("formula calcolata", t1.includes("50"), t1);
  check("ID con prefisso", t1.includes("ORD-1"), t1);
  check("Creato da", t1.includes("Prova P1"), t1);
  check("relazione mostra il titolo", t1.includes("ACME"), t1);
  check("email con link", (await r1.locator('a[href="mailto:a@example.com"]').count()) === 1, "nessun link");
  check("ID seconda riga", (await page.locator("tbody tr", { hasText: "Ordine due" }).innerText()).includes("ORD-2"), "");
  // telefono: modifica e salvataggio
  const tel = r1.locator('input[type="tel"]');
  await tel.fill("+39 333 1234567");
  await tel.blur();
  await page.waitForTimeout(800);
  // file: caricamento
  await r1.locator('input[type="file"]').setInputFiles({ name: "nota.txt", mimeType: "text/plain", buffer: Buffer.from("ciao") });
  await page.waitForTimeout(1500);
  const rows = await api(`/api/pages?workspace_id=${wsId}&parent_id=${ord.id}`);
  const one = rows.find((r) => r.title === "Ordine uno");
  check("telefono salvato", one.properties.c_t === "+39 333 1234567", JSON.stringify(one.properties));
  check("file caricato", Array.isArray(one.properties.c_f) && one.properties.c_f[0]?.name === "nota.txt", JSON.stringify(one.properties));
  const fileRes = await page.evaluate(async (u) => (await fetch(u)).text(), one.properties.c_f?.[0]?.url);
  check("file scaricabile", fileRes === "ciao", fileRes);
  // ordinamento per formula
  await page.getByLabel("Ordina", { exact: true }).click();
  await page.getByTestId("sort-prop-Totale").click();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  const order = await page.locator("tbody tr").allInnerTexts();
  check("ordina per formula", order[0].includes("Ordine due"), order.map((t) => t.slice(0, 12)));

  // ---------- 6. Viste con nome ----------
  await page.getByLabel("Aggiungi vista").click();
  await page.getByRole("menuitem", { name: "Galleria" }).click();
  await page.waitForTimeout(300);
  check("nuova vista Galleria attiva", (await page.getByTestId("db-gallery").count()) === 1, "galleria assente");
  await page.getByLabel("Azioni vista Galleria").click();
  await page.getByRole("menuitem", { name: "Rinomina" }).click();
  await page.getByLabel("Nome").fill("Le mie card");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  await page.getByLabel("Azioni vista Le mie card").click();
  await page.getByRole("menuitem", { name: "Duplica" }).click();
  await page.waitForTimeout(300);
  await page.getByLabel("Azioni vista Le mie card (copia)").click();
  await page.getByRole("menuitem", { name: "Sposta a sinistra" }).click();
  await page.waitForTimeout(300);
  // filtro solo nella copia
  await page.getByLabel("Filtro", { exact: true }).click();
  await page.getByTestId("filter-prop-Email").click();
  await page.getByLabel("Valore del filtro").fill("a@");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(1200);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="db-views"]', { timeout: 20000 });
  await page.waitForTimeout(500);
  const tabs = await page.locator('[data-testid="db-views"] [role="tab"]').allInnerTexts();
  check("viste salvate in ordine", JSON.stringify(tabs.map((t) => t.trim())) === JSON.stringify(["Tabella", "Le mie card (copia)", "Le mie card"]), JSON.stringify(tabs));
  check("vista attiva ricordata con il suo filtro", (await page.getByTestId("db-gallery").locator("[data-gallery-card]").count()) === 1, await page.getByTestId("db-gallery").innerText().catch(() => "?"));
  await page.getByTestId("db-tab-Tabella").click();
  await page.waitForTimeout(300);
  check("vista Tabella senza filtro", (await page.locator("tbody tr", { hasText: "Ordine" }).count()) === 2, "righe diverse");
  await page.getByTestId("db-tab-Le mie card").click();
  await page.waitForTimeout(300);
  check("ogni vista ha il suo filtro", (await page.getByTestId("db-gallery").locator("[data-gallery-card]").count()) === 2, (await page.getByTestId("db-gallery").innerText().catch(() => "no gallery")) + " / " + (await page.getByLabel("Valore del filtro").inputValue().catch(() => "nofilter")));

  // ---------- 7. Riordino righe/schede e selezione multipla ----------
  const stato = { id: "col_status", name: "Stato", type: "status", options: [{ label: "Da fare", color: "#b4b8c6" }, { label: "In corso", color: "#b4561d" }, { label: "Fatto", color: "#62646c" }] };
  const tdb = await mk({ title: "Task", is_database: true, database_schema: [stato] });
  for (const t of ["R1", "R2", "R3", "R4"]) await mk({ title: t, parent_id: tdb.id, properties: { col_status: "Da fare" } });
  const rowOrder = async () => (await api(`/api/pages?workspace_id=${wsId}&parent_id=${tdb.id}`)).map((p) => p.title);
  await page.goto(`${base}/w/${slug}?p=${tdb.id}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("tbody tr", { timeout: 20000 });
  await page.waitForTimeout(500);
  const rowEl = (t) => page.locator("tbody tr", { hasText: t }).first();
  await rowEl("R3").hover();
  await rowEl("R3").getByLabel("Trascina la riga").dragTo(rowEl("R1"), { targetPosition: { x: 40, y: 3 } });
  await page.waitForTimeout(1000);
  check("riordino righe in tabella", JSON.stringify(await rowOrder()) === JSON.stringify(["R3", "R1", "R2", "R4"]), JSON.stringify(await rowOrder()));

  await rowEl("R1").hover();
  await rowEl("R1").getByLabel("Seleziona R1").click();
  await rowEl("R4").hover();
  await rowEl("R4").getByLabel("Seleziona R4").click({ modifiers: ["Shift"] });
  const sel = await page.getByRole("toolbar", { name: "Azioni sulle righe selezionate" }).innerText();
  check("selezione multipla con Shift", sel.includes("3 selezionate"), sel);
  await page.getByLabel("Imposta Stato").selectOption("Fatto");
  await page.waitForTimeout(1200);
  const st = (await api(`/api/pages?workspace_id=${wsId}&parent_id=${tdb.id}`)).map((p) => `${p.title}:${p.properties?.col_status}`);
  check("azione sulle righe selezionate", JSON.stringify(st) === JSON.stringify(["R3:Da fare", "R1:Fatto", "R2:Fatto", "R4:Fatto"]), JSON.stringify(st));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  check("Esc deseleziona", (await page.getByRole("toolbar", { name: "Azioni sulle righe selezionate" }).count()) === 0, "barra ancora visibile");

  await page.setViewportSize({ width: 1800, height: 900 });
  await setLayout("board");
  await page.waitForSelector('[data-testid="db-board"]');
  await page.waitForTimeout(400);
  const card = (t) => page.locator(`[data-testid="db-board"] [data-card-id]`, { hasText: t }).first();
  const dragCard = async (from, to, dy) => {
    const a = await from.boundingBox();
    const b = await to.boundingBox();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10, { steps: 4 });
    await page.mouse.move(b.x + b.width / 2, b.y + dy(b), { steps: 12 });
    await page.waitForTimeout(150);
    await page.mouse.up();
    await page.waitForTimeout(1200);
  };
  // R4 sopra R1 nella colonna Fatto
  await dragCard(card("R4"), card("R1"), () => 4);
  check("riordino schede nella board", JSON.stringify(await rowOrder()) === JSON.stringify(["R3", "R4", "R1", "R2"]), JSON.stringify(await rowOrder()));
  // R2 sotto R3 nella colonna Da fare → cambia anche lo stato
  await dragCard(card("R2"), card("R3"), (b) => b.height - 4);
  const after = (await api(`/api/pages?workspace_id=${wsId}&parent_id=${tdb.id}`)).map((p) => `${p.title}:${p.properties?.col_status}`);
  check("scheda spostata su un'altra colonna nella posizione giusta", JSON.stringify(after) === JSON.stringify(["R3:Da fare", "R2:Da fare", "R4:Fatto", "R1:Fatto"]), JSON.stringify(after));

  // ---------- 8. Copertina, backlink, indietro/avanti ----------
  await page.setViewportSize({ width: 1440, height: 900 });
  const dest = await mk({ title: "Destinazione", content: [para("d1", "testo")] });
  const source = await mk({ title: "Sorgente", content: [{ id: "s1", type: "paragraph", props: {}, content: [{ type: "text", text: "vedi ", styles: {} }, { type: "pageLink", props: { pageId: dest.id, title: "Destinazione" } }], children: [] }] });
  await page.goto(`${base}/w/${slug}?p=${dest.id}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".bn-editor", { timeout: 20000 });
  await page.getByLabel("Aggiungi copertina").click();
  await page.getByLabel("Colore 2").click();
  await page.waitForTimeout(1000);
  check("copertina visibile", (await page.getByTestId("page-cover").count()) === 1, "assente");
  check("copertina salvata", (await api(`/api/pages/${dest.id}`)).coverUrl === "grad:1", "non salvata");
  const bl = page.getByTestId("backlinks");
  await bl.waitFor({ timeout: 5000 });
  check("backlink sotto il titolo", (await bl.innerText()).includes("1 backlink"), await bl.innerText());
  await bl.getByRole("button").click();
  await bl.getByRole("link", { name: /Sorgente/ }).click();
  await page.waitForTimeout(800);
  check("backlink apre la pagina", new URL(page.url()).searchParams.get("p") === source.id, page.url());
  await page.locator("main").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+BracketLeft");
  await page.waitForTimeout(800);
  check("Ctrl+[ torna indietro", new URL(page.url()).searchParams.get("p") === dest.id, page.url());
  await page.keyboard.press("Control+BracketRight");
  await page.waitForTimeout(800);
  check("Ctrl+] va avanti", new URL(page.url()).searchParams.get("p") === source.id, page.url());
  await page.locator(".bn-editor").first().click();
  await page.keyboard.press("Control+BracketLeft");
  await page.waitForTimeout(800);
  check("Ctrl+[ funziona anche dall'editor", new URL(page.url()).searchParams.get("p") === dest.id, page.url());
} catch (err) {
  fail("eccezione", err?.stack || err);
} finally {
  await page.screenshot({ path: "/tmp/p1-last.png" }).catch(() => {});
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ passed: results.length - bad.length, failed: bad.length }, null, 1));
  process.exit(bad.length ? 1 : 0);
}
