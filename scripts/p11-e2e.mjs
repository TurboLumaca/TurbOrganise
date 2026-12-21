/**
 * Test browser: una pagina scritta via MCP con collegamenti e blocchi speciali
 * (callout, toggle, indice, elenchi annidati, tabella, codice, link a pagine)
 * si apre nell'editor senza errori e mostra ogni blocco.
 * Richiede un database di prova vuoto.
 * Uso: BASE_URL=http://localhost:8080 node scripts/p11-e2e.mjs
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
  if (await page.getByLabel("Nome").count()) await page.getByLabel("Nome").fill("Prova P11");
  await page.getByLabel("Email").fill("p11@example.com");
  await page.getByLabel("Password").fill("password-p11");
  await page.getByRole("button", { name: /Crea accesso|Accedi/ }).click();
  await page.waitForURL(/\/w\//, { timeout: 60000, waitUntil: "commit" });
  const slug = page.url().match(/\/w\/([^/?]+)/)[1];
  const token = (await api("/api/tokens", { method: "POST", body: JSON.stringify({ name: "p11" }) })).token;
  const tool = async (name, args) => {
    const r = await page.evaluate(async ({ token, name, args }) => {
      const res = await fetch("/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      });
      return res.json();
    }, { token, name, args });
    return JSON.parse(r.result.content[0].text);
  };

  const target = await tool("create_page", { title: "Palestra" });
  const md = [
    "[TOC]",
    "## Sezione uno",
    '<callout icon="🎯" color="blue">Callout di prova</callout>',
    "<details><summary>Apri il toggle</summary>", "", "  Testo nascosto", "", "</details>",
    "- padre", "  - figlio annidato",
    "| Giorno | Note |", "| --- | --- |", "| Lunedì | pesi |", "| Domenica | riposo |",
    "```js", "console.log('ciao')", "```",
    "Vai a [[Palestra]] ~~vecchio~~",
    "<page>Palestra</page>",
    "---",
  ].join("\n");
  const src = await tool("create_page", { title: "Pagina MCP", markdown_content: md });
  check("creata senza avvisi", !src.warnings, JSON.stringify(src.warnings));

  await page.goto(`${base}/w/${slug}?p=${src.id}`, { waitUntil: "domcontentloaded" });
  const editor = page.locator(".bn-editor").first();
  await editor.waitFor({ timeout: 30000 });
  await page.waitForTimeout(1500);
  const html = await editor.innerHTML();
  check("callout", (await page.locator(".nclone-callout").count()) === 1);
  check("toggle", html.includes("Apri il toggle") && (await page.locator('[data-content-type="toggleListItem"]').count()) >= 1);
  check("indice", html.includes("Sezione uno") && (await page.locator('[data-content-type="toc"]').count()) === 1);
  check("elenco annidato", (await page.locator('.bn-block-group .bn-block-group [data-content-type="bulletListItem"]').count()) >= 1);
  const cells = await page.locator(".bn-editor table td, .bn-editor table th").allInnerTexts();
  check("tabella 3x2", cells.length === 6 && cells.includes("riposo"), JSON.stringify(cells));
  check("codice", (await page.locator('[data-content-type="codeBlock"]').count()) === 1);
  check("barrato", (await page.locator(".bn-editor s").count()) >= 1);
  check("link in riga a pagina", (await page.locator(".nclone-pagelink", { hasText: "Palestra" }).count()) === 1);
  check("blocco Pagina", (await page.locator(".nclone-pageref", { hasText: "Palestra" }).count()) === 1);
  check("divisore", (await page.locator('[data-content-type="divider"]').count()) === 1);
  check("nessun errore", !errors.length && !(await page.getByText("Errore imprevisto").count()), errors.join(" | "));

  // il link porta alla pagina giusta
  await page.locator(".nclone-pagelink").first().click();
  await page.waitForURL(new RegExp(`p=${target.id}`), { timeout: 10000 }).catch(() => {});
  check("clic sul link apre la pagina", page.url().includes(target.id), page.url());
  const back = await tool("get_backlinks", { page_id: target.id });
  check("backlink", back.some((b) => b.id === src.id));
} catch (e) {
  failed++;
  console.log("FAIL eccezione", e.message);
} finally {
  await browser.close();
}
console.log(failed ? `\n${failed} controlli falliti` : "\nTutti i controlli passati");
process.exit(failed ? 1 : 0);
