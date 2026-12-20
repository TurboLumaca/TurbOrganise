/**
 * Test browser delle funzioni P2. Richiede un database di prova vuoto.
 * Uso: BASE_URL=http://localhost:8080 node scripts/p2-e2e.mjs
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
    const t = await r.text();
    try { return JSON.parse(t); } catch { return t; }
  }, { path, init });
const para = (id, text) => ({ id, type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] });
const heading = (id, text, level = 1) => ({ id, type: "heading", props: { level }, content: [{ type: "text", text, styles: {} }], children: [] });
let slug;
const open = async (id, sel = ".bn-editor") => {
  await page.goto(`${base}/w/${slug}?p=${id}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(sel, { timeout: 20000 });
  await page.waitForTimeout(500);
};
const slash = async (text, item) => {
  await page.locator(".bn-block-outer", { hasText: text }).last().locator(".bn-inline-content").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type(`/${item}`);
  await page.waitForSelector(".bn-suggestion-menu");
  await page.waitForTimeout(300);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(600);
};
const saved = async (id) => { await page.waitForTimeout(2500); return (await api(`/api/pages/${id}`)).content; };

try {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForURL(/\/login/);
  if (await page.getByLabel("Nome").count()) await page.getByLabel("Nome").fill("Prova P2");
  await page.getByLabel("Email").fill("p2@example.com");
  await page.getByLabel("Password").fill("password-p2");
  await page.getByRole("button", { name: /Crea accesso|Accedi/ }).click();
  await page.waitForURL(/\/w\//, { timeout: 60000, waitUntil: "commit" });
  slug = page.url().match(/\/w\/([^/?]+)/)[1];
  const auth = await api("/api/auth");
  const wsId = auth.workspaces[0].id;
  globalThis.__ws = wsId;
  const mk = (body) => api("/api/pages", { method: "POST", body: JSON.stringify({ workspace_id: wsId, ...body }) });

  // ---------- Blocchi ----------
  const pg = await mk({ title: "Blocchi P2", content: [heading("h1", "Introduzione"), para("b1", "Inizio"), heading("h2", "Dettagli", 2)] });
  await open(pg.id);

  await slash("Inizio", "Equazione");
  await page.waitForSelector('[data-testid="equation-input"]');
  await page.fill('[data-testid="equation-input"]', "E = mc^2");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
  check("equazione renderizzata con KaTeX", (await page.locator('[data-testid="equation-block"] .katex').count()) > 0, "katex mancante");

  await slash("Inizio", "Indice");
  const tocText = await page.locator('[data-testid="toc-block"]').innerText();
  check("indice elenca i titoli", tocText.includes("Introduzione") && tocText.includes("Dettagli"), tocText);

  await slash("Inizio", "Incorpora");
  await page.fill('[data-testid="embed-url"]', "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  const src = await page.locator(".nclone-embed iframe").getAttribute("src").catch(() => "");
  check("incorpora YouTube → iframe embed", src?.includes("youtube-nocookie.com/embed/dQw4w9WgXcQ"), src);

  await slash("Inizio", "Segnalibro");
  await page.fill('[data-testid="bookmark-url"]', "https://example.com");
  await page.keyboard.press("Enter");
  await page.waitForSelector('[data-testid="bookmark-card"]', { timeout: 15000 }).catch(() => {});
  check("segnalibro crea una scheda", (await page.locator('[data-testid="bookmark-card"]').count()) === 1, "scheda assente");

  await slash("Inizio", "Pulsante");
  await page.click('[data-testid="nbutton-config"]');
  await page.fill('[data-testid="nbutton-label"]', "Aggiungi attività");
  await page.fill('[data-testid="nbutton-payload"]', "[] Comprare il latte\n- Punto elenco");
  await page.click('[data-testid="nbutton-save"]');
  await page.click('[data-testid="nbutton"]');
  await page.waitForTimeout(500);
  check("pulsante inserisce i blocchi", (await page.locator(".bn-block-outer", { hasText: "Comprare il latte" }).count()) > 0, "blocchi non inseriti");

  const content = await saved(pg.id);
  const types = new Set(JSON.stringify(content).match(/"type":"(\w+)"/g));
  check("i nuovi blocchi sono salvati", ["equation", "toc", "embed", "bookmark", "nbutton"].every((t) => types.has(`"type":"${t}"`)), [...types].join(","));

  // Blocco sincronizzato tra due pagine
  const s1 = await mk({ title: "Sync 1", content: [para("s1", "Uno")] });
  const s2 = await mk({ title: "Sync 2", content: [para("s2", "Due")] });
  await open(s1.id);
  await slash("Uno", "Blocco sincronizzato");
  await page.waitForSelector('[data-testid="synced-inner"] .bn-editor', { timeout: 10000 });
  await page.locator('[data-testid="synced-inner"] .bn-editor').click();
  await page.keyboard.type("Testo condiviso");
  await page.waitForTimeout(1200);
  await page.click('[data-testid="synced-copy"]');
  await saved(s1.id);
  await open(s2.id);
  await slash("Due", "Incolla blocco sincronizzato");
  await page.waitForSelector('[data-testid="synced-inner"] .bn-editor', { timeout: 10000 });
  await page.waitForTimeout(500);
  check("blocco sincronizzato mostra lo stesso contenuto", (await page.locator('[data-testid="synced-inner"]').innerText()).includes("Testo condiviso"), "contenuto diverso");
  await page.locator('[data-testid="synced-inner"] .bn-editor').click();
  await page.keyboard.press("End");
  await page.keyboard.type(" modificato");
  await page.waitForTimeout(1500);
  await saved(s2.id);
  await open(s1.id, '[data-testid="synced-inner"] .bn-editor');
  await page.waitForTimeout(800);
  check("modifica in una copia appare nell'altra", (await page.locator('[data-testid="synced-inner"]').innerText()).includes("modificato"), await page.locator('[data-testid="synced-inner"]').innerText());

  // ---------- Timeline ----------
  const tl = await mk({ title: "Progetti", is_database: true, database_schema: [{ id: "c_in", name: "Inizio", type: "date" }, { id: "c_fi", name: "Fine", type: "date" }] });
  const d0 = new Date(); const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const plus = (n) => ymd(new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + n));
  const row = await api("/api/pages", { method: "POST", body: JSON.stringify({ workspace_id: wsId, parent_id: tl.id, title: "Lancio", properties: { c_in: plus(0), c_fi: plus(3) } }) });
  await open(tl.id, '[data-testid="db-views"]');
  await setLayout("timeline");
  await page.waitForSelector('[data-testid="timeline-bar-Lancio"]');
  const bar = await page.locator('[data-testid="timeline-bar-Lancio"]').boundingBox();
  check("timeline: barra lunga 4 giorni", Math.abs(bar.width - 4 * 36) < 3, bar.width);
  await page.mouse.move(bar.x + 30, bar.y + bar.height / 2);
  await page.mouse.down();
  await page.mouse.move(bar.x + 30 + 36 * 2, bar.y + bar.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(1200);
  const moved = (await api(`/api/pages/${row.id}`)).properties;
  check("timeline: trascinare sposta inizio e fine", moved.c_in === plus(2) && moved.c_fi === plus(5), JSON.stringify(moved));
  const rz = await page.locator('[data-testid="timeline-resize-Lancio"]').boundingBox();
  await page.mouse.move(rz.x + 3, rz.y + 5);
  await page.mouse.down();
  await page.mouse.move(rz.x + 3 + 36, rz.y + 5, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(1200);
  const resized = (await api(`/api/pages/${row.id}`)).properties;
  check("timeline: il bordo cambia solo la fine", resized.c_in === plus(2) && resized.c_fi === plus(6), JSON.stringify(resized));

  // ---------- Ricerca con filtri ----------
  const madre = await mk({ title: "Archivio ricette", content: [] });
  await api("/api/pages", { method: "POST", body: JSON.stringify({ workspace_id: wsId, parent_id: madre.id, title: "Pasta", content: [para("r1", "Usare il basilico fresco")] }) });
  await mk({ title: "Orto", content: [para("o1", "Il basilico va annaffiato")] });
  const r1 = await api(`/api/search?q=basilico&workspace_id=${wsId}`);
  check("ricerca nel testo del corpo", r1.length === 2 && r1.every((r) => r.snippet.toLowerCase().includes("basilico")), JSON.stringify(r1.map((r) => r.title)));
  const r2 = await api(`/api/search?q=basilico&workspace_id=${wsId}&parent=${madre.id}`);
  check("filtro pagina madre", r2.length === 1 && r2[0].title === "Pasta", JSON.stringify(r2.map((r) => r.title)));
  const r3 = await api(`/api/search?q=paragraph&workspace_id=${wsId}`);
  check("niente falsi positivi dal JSON dei blocchi", r3.length === 0, JSON.stringify(r3.map((r) => r.title)));
  const r4 = await api(`/api/search?q=basilico&workspace_id=${wsId}&author=${auth.user.id}`);
  const r5 = await api(`/api/search?q=basilico&workspace_id=${wsId}&author=altro`);
  check("filtro autore", r4.length === 2 && r5.length === 0, `${r4.length}/${r5.length}`);
  const r6 = await api(`/api/search?q=basilico&workspace_id=${wsId}&from=2000-01-01&to=2000-12-31`);
  const r7 = await api(`/api/search?q=basilico&workspace_id=${wsId}&from=${plus(0)}`);
  check("filtro data", r6.length === 0 && r7.length === 2, `${r6.length}/${r7.length}`);
  await page.keyboard.press("Control+k");
  await page.waitForSelector('[data-testid="search-filters"]');
  await page.selectOption('[data-testid="search-parent"]', madre.id);
  await page.keyboard.type("basilico");
  await page.waitForTimeout(800);
  const items = await page.locator('[cmdk-group-heading]:has-text("Pagine") ~ [cmdk-group-items] [cmdk-item]').allInnerTexts();
  check("filtri nella ricerca rapida", items.length === 1 && items[0].includes("Pasta"), JSON.stringify(items));
  await page.keyboard.press("Escape");

  // ---------- Esportazione ----------
  await open(pg.id);
  await page.click('[data-testid="export-menu"]');
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click('[data-testid="export-md"]')]);
  const fs = await import("node:fs/promises");
  const md = await fs.readFile(await dl.path(), "utf8");
  check("export Markdown", dl.suggestedFilename() === "Blocchi P2.md" && md.startsWith("# Blocchi P2") && md.includes("Introduzione") && md.includes("E = mc^2"), md.slice(0, 300));
  await page.click('[data-testid="export-menu"]');
  const [dl2] = await Promise.all([page.waitForEvent("download"), page.click('[data-testid="export-html"]')]);
  const html = await fs.readFile(await dl2.path(), "utf8");
  check("export HTML", html.startsWith("<!DOCTYPE html>") && html.includes("<h1>Blocchi P2</h1>") && html.includes("Comprare il latte"), html.slice(0, 300));

  // ---------- Commenti su blocco e selezione, con thread ----------
  const cp = await mk({ title: "Commenti", content: [para("c1", "Frase da commentare qui"), para("c2", "Altro blocco")] });
  await open(cp.id);
  const target = page.locator(".bn-block-outer", { hasText: "Frase da commentare" }).locator(".bn-inline-content");
  await target.dblclick();
  await page.waitForSelector('[data-testid="toolbar-comment"]', { timeout: 5000 });
  await page.click('[data-testid="toolbar-comment"]');
  await page.waitForSelector('[data-testid="comment-target"]');
  check("commento sulla selezione: mostra la citazione", (await page.locator('[data-testid="comment-target"]').innerText()).includes("«"), await page.locator('[data-testid="comment-target"]').innerText());
  await page.fill('[data-testid="comment-input"]', "Da rivedere");
  await page.click('[data-testid="comment-submit"]');
  await page.waitForSelector('[data-testid="comment-thread"]');
  const list = await api(`/api/pages/${cp.id}/comments`);
  check("commento salvato con blocco e citazione", list.length === 1 && list[0].blockId === "c1" && list[0].quote, JSON.stringify(list));
  await page.waitForTimeout(500);
  const bg = () => page.locator('.bn-block-outer[data-id="c1"] > .bn-block > .bn-block-content').evaluate((e) => getComputedStyle(e).backgroundColor);
  check("blocco commentato evidenziato", (await bg()) !== "rgba(0, 0, 0, 0)", await bg());
  await page.fill('[data-testid="comment-reply-input"]', "Fatto");
  await page.keyboard.press("Enter");
  await page.waitForSelector('[data-testid="comment-reply"]');
  const list2 = await api(`/api/pages/${cp.id}/comments`);
  check("risposta nel thread", list2.length === 2 && list2.some((c) => c.parentId === list[0].id), JSON.stringify(list2.map((c) => c.parentId)));
  await page.click('[data-testid="comment-resolve"]');
  await page.waitForTimeout(800);
  check("thread risolto nascosto", (await page.locator('[data-testid="comment-thread"]').count()) === 0, "ancora visibile");
  check("segno rimosso dopo la risoluzione", (await bg()) === "rgba(0, 0, 0, 0)", await bg());
  await page.check('[data-testid="show-resolved"]');
  check("mostra risolti", (await page.locator('[data-testid="comment-thread"]').count()) === 1, "non mostrato");
  // Commento dal menu del blocco
  await page.locator(".bn-block-outer", { hasText: "Altro blocco" }).hover();
  await page.locator(".bn-side-menu .bn-drag-handle, .bn-side-menu [draggable='true']").first().click();
  await page.getByRole("menuitem", { name: /Commenta/ }).click();
  await page.fill('[data-testid="comment-input"]', "Sul blocco");
  await page.click('[data-testid="comment-submit"]');
  await page.waitForTimeout(800);
  const list3 = await api(`/api/pages/${cp.id}/comments`);
  check("commento sul blocco dal menu", list3.some((c) => c.body === "Sul blocco" && c.blockId === "c2" && !c.quote), JSON.stringify(list3.map((c) => [c.body, c.blockId])));

  // ---------- Confronto versioni ----------
  const vp = await mk({ title: "Versioni", content: [para("v1", "Testo originale")] });
  await api(`/api/pages/${vp.id}`, { method: "PATCH", body: JSON.stringify({ content: [para("v1", "Testo originale"), para("v2", "Riga nuova")], force: true }) });
  await api(`/api/pages/${vp.id}`, { method: "PATCH", body: JSON.stringify({ content: [para("v2", "Riga nuova")], force: true }) });
  const vlist = await api(`/api/pages/${vp.id}/versions`);
  if (!Array.isArray(vlist) || vlist.length === 0) fail("confronto versioni (UI)", "nessuno snapshot da confrontare");
  else {
    await open(vp.id);
    await page.click('button:has-text("Versioni")');
    await page.waitForSelector('[data-testid="version-compare-btn"]');
    await page.locator('[data-testid="version-compare-btn"]').last().click();
    await page.waitForSelector('[data-testid="compare-summary"]');
    const diffText = await page.locator('[data-testid="version-compare"]').innerText();
    check("confronto versioni: mostra aggiunte/rimozioni", /aggiunte/.test(diffText) && /rimosse/.test(diffText), diffText.slice(0, 200));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    check("confronto si chiude con Esc", (await page.locator('[data-testid="version-compare"]').count()) === 0, "ancora aperto");
  }

  // ---------- Tema scuro ----------
  await page.goto(`${base}/w/${slug}?view=settings`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="theme-dark"]', { timeout: 20000 });
  await page.click('[data-testid="theme-dark"]');
  const themeAttr = () => page.evaluate(() => document.documentElement.dataset.theme);
  check("tema scuro applicato", (await themeAttr()) === "dark", await themeAttr());
  const bgOf = () => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
  const darkBg = await bgOf();
  check("sfondo scuro", darkBg === "rgb(31, 33, 39)", darkBg);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(500);
  check("il tema resta dopo il ricaricamento (senza lampo)", (await themeAttr()) === "dark", await themeAttr());
  await open(pg.id);
  const scheme = await page.locator(".bn-container").first().getAttribute("data-color-scheme");
  check("l'editor segue il tema scuro", scheme === "dark", scheme);
  await page.screenshot({ path: "/tmp/p2-dark.png" });
  await page.goto(`${base}/w/${slug}?view=settings`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="theme-light"]');
  await page.click('[data-testid="theme-light"]');
  check("si torna al tema chiaro", (await themeAttr()) === "light" && (await bgOf()) === "rgb(236, 237, 241)", `${await themeAttr()} ${await bgOf()}`);

  // P2_MORE
} catch (err) {
  fail("eccezione", err?.stack || err);
} finally {
  await page.screenshot({ path: "/tmp/p2-last.png" }).catch(() => {});
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ passed: results.length - bad.length, failed: bad.length }, null, 1));
  process.exit(bad.length ? 1 : 0);
}
