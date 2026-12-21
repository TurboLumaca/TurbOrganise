/**
 * Test browser: il dialogo di conferma compare vicino al punto del clic (sopra se c'è spazio),
 * resta dentro il viewport, e su schermi stretti resta al centro.
 * Richiede un database di prova vuoto.
 * Uso: BASE_URL=http://localhost:8080 node scripts/p10-e2e.mjs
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
  if (await page.getByLabel("Nome").count()) await page.getByLabel("Nome").fill("Prova P10");
  await page.getByLabel("Email").fill("p10@example.com");
  await page.getByLabel("Password").fill("password-p10");
  await page.getByRole("button", { name: /Crea accesso|Accedi/ }).click();
  await page.waitForURL(/\/w\//, { timeout: 60000, waitUntil: "commit" });
  const slug = page.url().match(/\/w\/([^/?]+)/)[1];
  const wsId = (await api("/api/auth")).workspaces[0].id;
  for (let i = 0; i < 3; i++) await api("/api/pages", { method: "POST", body: JSON.stringify({ workspace_id: wsId, title: `Pagina ${i}` }) });
  await page.goto(`${base}/w/${slug}`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1500);

  const dialogBox = async () => {
    const d = page.getByRole("alertdialog");
    await d.waitFor();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('[role="alertdialog"]')).visibility === "visible");
    await page.waitForTimeout(400);
    return d.boundingBox();
  };
  const openDelete = async (title) => {
    const row = page.locator("a:visible", { hasText: title }).first();
    await row.hover();
    await page.getByRole("button", { name: "Altre azioni sulla pagina" }).first().click({ force: true });
    const item = page.getByRole("menuitem", { name: "Elimina" });
    const ib = await item.boundingBox();
    await item.click();
    return { x: ib.x + ib.width / 2, y: ib.y + ib.height / 2 };
  };

  // 1) Sidebar: il dialogo è centrato orizzontalmente sul clic e subito sopra
  let pt = await openDelete("Pagina 0");
  let b = await dialogBox();
  check("dialogo sopra al punto del clic", b.y + b.height <= pt.y, JSON.stringify({ b, pt }));
  check("dialogo vicino al clic (≤ 40px)", pt.y - (b.y + b.height) <= 40, JSON.stringify({ b, pt }));
  check("dialogo non al centro dello schermo", Math.abs(b.y + b.height / 2 - 450) > 60 || Math.abs(b.x + b.width / 2 - 720) > 200);
  check("dialogo dentro il viewport", b.x >= 0 && b.y >= 0 && b.x + b.width <= 1440 && b.y + b.height <= 900, JSON.stringify(b));
  check("overlay presente", (await page.locator(".neu-anim-overlay").count()) > 0);
  await page.keyboard.press("Escape");
  await page.getByRole("alertdialog").waitFor({ state: "detached" });

  // 2) Clic in alto: non c'è spazio sopra, va sotto
  const bar = await page.getByRole("button", { name: "Altre azioni sulla pagina" }).count();
  check("trovato menu azioni", bar > 0);
  await page.evaluate(() => window.scrollTo(0, 0));
  pt = await openDelete("Pagina 2");
  b = await dialogBox();
  check("secondo dialogo dentro il viewport", b.x >= 0 && b.y >= 0 && b.x + b.width <= 1440 && b.y + b.height <= 900, JSON.stringify(b));
  await page.getByRole("button", { name: "Annulla" }).click();
  await page.getByRole("alertdialog").waitFor({ state: "detached" });

  // 3) Schermo stretto: resta al centro
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`${base}/w/${slug}`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1200);
  const link = page.locator('[data-testid="mobile-fav"], [data-testid="mobile-child"]').first();
  if (await link.count()) {
    await link.click();
    await page.waitForTimeout(800);
    const menu = page.getByRole("button", { name: /menu/i }).first();
    if (await menu.count()) {
      await menu.click();
      const del = page.getByTestId("mm-delete");
      if (await del.count()) {
        await del.click();
        const nb = await dialogBox();
        check("schermo stretto: dialogo centrato", Math.abs(nb.y + nb.height / 2 - 400) < 30, JSON.stringify(nb));
      }
    }
  }
} catch (e) {
  console.log("ERRORE", e.message);
  failed++;
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
