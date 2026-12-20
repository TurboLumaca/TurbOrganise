// Controlli mobile a 375, 390 e 768 px (overflow, tap target, barra mobile). DB vuoto.
// Uso: BASE_URL=http://localhost:8080 CHROME_PATH=... OUT=/tmp/mobile node scripts/mobile-e2e.mjs
import { chromium } from "playwright";
const base = process.env.BASE_URL || "http://localhost:8080";
const out = process.env.OUT || "/tmp/shots";
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
await page.goto(base, { waitUntil: "domcontentloaded" });
await page.waitForURL(/\/login/);
if (await page.getByLabel("Nome").count()) await page.getByLabel("Nome").fill("Prova");
await page.getByLabel("Email").fill("m@example.com");
await page.getByLabel("Password").fill("password-mobile");
await page.getByRole("button", { name: /Crea accesso|Accedi/ }).click();
await page.waitForURL(/\/w\//, { timeout: 60000, waitUntil: "commit" });
const slug = page.url().match(/\/w\/([^/?]+)/)[1];
const api = (path, method = "GET", body) => page.evaluate(async ([p, m, b]) => {
  const r = await fetch(p, { method: m, headers: { "content-type": "application/json" }, body: b ? JSON.stringify(b) : undefined });
  return r.json();
}, [path, method, body]);
const wss = await api("/api/workspaces");
const ws = wss.data ? wss.data[0] : wss[0];
if ((wss.data || wss).length < 2) await api("/api/workspaces", "POST", { name: "Secondo workspace" });
const long = "Un titolo di pagina molto lungo per verificare che non esca dal bordo destro su smartphone";
const doc = await api("/api/pages", "POST", { workspace_id: ws.id, title: long, icon: "📄" });
const sub = (await api("/api/pages", "POST", { workspace_id: ws.id, parent_id: doc.id, title: "Sottopagina uno" }));
const db = (await api("/api/pages", "POST", { workspace_id: ws.id, title: "Turbo Tracking", is_database: true, database_schema: [
  { id: "c1", name: "Stato", type: "select", options: [{ label: "Da fare", color: "#ef4444" }, { label: "Fatto", color: "#10b981" }] }, { id: "c2", name: "Scadenza", type: "date" }] }));
const today = new Date().toISOString().slice(0, 10);
await api("/api/pages", "POST", { workspace_id: ws.id, parent_id: db.id, title: "Riga con titolo lungo lungo lungo", properties: { c1: "Da fare", c2: today } });
await api("/api/pages", "POST", { workspace_id: ws.id, parent_id: db.id, title: "Seconda riga", properties: { c2: today } });
await page.evaluate((id) => localStorage.setItem("nclone-favs", JSON.stringify([id])), doc.id);
const report = [];
const fails = [];
const check = (ok, msg) => { console.log(ok ? "OK" : "FAIL", msg); if (!ok) fails.push(msg); };
for (const [w, h] of [[375, 667], [390, 844], [768, 1024]]) {
  await page.setViewportSize({ width: w, height: h });
  const shots = [
    ["home", `/w/${slug}`], ["page", `/w/${slug}?p=${doc.id}`], ["sub", `/w/${slug}?p=${sub.id}`], ["db", `/w/${slug}?p=${db.id}`],
  ];
  for (const [name, url] of shots) {
    await page.goto(base + url, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1500);
    if (name === "db") {
      const cal = page.locator('[data-testid^="db-tab-"]', { hasText: /Calendario/ });
      if (await cal.count()) { await cal.first().click(); await page.waitForTimeout(400); }
      else {
        // aggiungi vista calendario
        await page.getByLabel("Aggiungi vista").click();
        await page.getByRole("menuitem", { name: /Calendario/ }).click();
        await page.waitForTimeout(800);
      }
    }
    const m = await page.evaluate(() => {
      const de = document.documentElement;
      const small = [...document.querySelectorAll("button, a[href], select, input")].filter((e) => {
        const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
        return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && (r.height < 32 || r.width < 32) && !(e.closest('[class*="bn-"]') || e.closest(".ProseMirror"));
      }).map((e) => `${e.tagName}:${(e.getAttribute("aria-label") || e.textContent || "").trim().slice(0, 20)}:${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`);
      const over = [...document.querySelectorAll("main *, body *")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > innerWidth + 1 && !e.closest('[class*="overflow-x-auto"]'); }).slice(0, 5).map((e) => e.tagName + "." + String(e.className).slice(0, 40));
      const noLabel = [...document.querySelectorAll("button")].filter((b) => !(b.getAttribute("aria-label") || b.textContent.trim() || b.getAttribute("title"))).length;
      return { docScroll: de.scrollWidth, iw: innerWidth, small, over, noLabel };
    });
    report.push({ w, name, ...m });
    check(m.docScroll <= m.iw, `${w}px ${name}: nessuno scroll orizzontale della pagina`);
    check(m.over.length === 0, `${w}px ${name}: nessun elemento oltre il bordo destro ${m.over.join(",")}`);
    check(m.noLabel === 0, `${w}px ${name}: pulsanti senza nome accessibile`);
    if (w < 768) {
      check(await page.locator('[data-testid="mobile-ws-select"]').count() === 1, `${w}px ${name}: selettore workspace nella barra mobile`);
      check(await page.locator('[data-testid="mobile-fav"]').count() >= 1, `${w}px ${name}: preferiti nella barra mobile`);
      if (name === "page") check(await page.locator('[data-testid="mobile-child"]').count() === 1, `${w}px page: sottopagine nella barra mobile`);
      const tiny = m.small.filter((x) => /^(BUTTON|SELECT):/.test(x) && !/Altri modi|Riga|Seconda/.test(x));
      check(tiny.length === 0, `${w}px ${name}: tap target ≥ 32px ${tiny.join(",")}`);
    }
    await page.screenshot({ path: `${out}-${name}-${w}.png` });
  }
}
for (const r of report) if (process.env.VERBOSE) console.log(`${r.w} ${r.name}: scrollW=${r.docScroll}/${r.iw} overflow=${JSON.stringify(r.over)} noLabel=${r.noLabel} small=${JSON.stringify(r.small.slice(0, 12))}`);
// Menu a cassetto: azioni sulla pagina e profilo/Esci
await page.setViewportSize({ width: 375, height: 667 });
await page.goto(`${base}/w/${slug}?p=${doc.id}`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1500);
await page.getByTestId("mobile-menu-button").click();
await page.getByTestId("mobile-menu").waitFor();
await page.waitForTimeout(400);
await page.screenshot({ path: `${out}-menu-375.png` });
for (const id of ["mm-rename", "mm-duplicate", "mm-move", "mm-delete", "mm-favorite", "mm-logout"]) check(await page.getByTestId(id).isVisible(), `menu: ${id} presente`);
const mbox = await page.getByTestId("mobile-menu").boundingBox();
check(mbox.x >= 0 && mbox.x + mbox.width <= 375, "menu: dentro lo schermo");
await page.getByTestId("mm-rename").click();
await page.getByRole("textbox").fill("Rinominata da menu");
await page.getByRole("button", { name: "Salva" }).click();
await page.waitForFunction(async (id) => (await (await fetch(`/api/pages/${id}`)).json()).title === "Rinominata da menu", doc.id, { timeout: 10000 });
check(true, "menu: rinomina");
await page.getByTestId("mobile-menu-button").click();
await page.getByTestId("mm-duplicate").click();
await page.waitForFunction(async (wsId) => { const l = await (await fetch(`/api/pages?workspace_id=${wsId}`)).json(); return (l.data || l).some((p) => /\(copia\)$/.test(p.title)); }, ws.id, { timeout: 10000 });
check(true, "menu: duplica");
await page.getByTestId("mobile-menu-button").click();
await page.getByTestId("mm-delete").click();
await page.getByRole("button", { name: "Sposta nel cestino" }).click();
await page.waitForFunction(async (id) => (await fetch(`/api/pages/${id}`)).status === 404 || !!(await (await fetch(`/api/pages/${id}`)).json()).deletedAt, doc.id, { timeout: 10000 });
check(true, "menu: elimina");
await page.getByTestId("mobile-menu-button").click();
await page.getByTestId("mm-logout").click();
await page.waitForURL(/\/login/, { timeout: 10000 });
check(true, "menu: esci");
await browser.close();
if (fails.length) { console.log(fails.length, "controlli falliti"); process.exit(1); }
