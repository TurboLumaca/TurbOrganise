/**
 * Convertitore bidirezionale Markdown <-> Blocchi JSON (BlockNote).
 * Serve all'MCP Server per convertire il Markdown generato da Claude
 * nei blocchi nativi dell'editor (specifiche §3.5).
 *
 * Sintassi supportata (oltre al Markdown classico):
 * - collegamenti a pagine: [[Titolo]] o [[ID]] (in riga) e <mention-page id="ID">Titolo</mention-page>
 * - blocco «Pagina»: <page id="ID">Titolo</page> (anche solo <page>Titolo</page>)
 * - vista collegata di un database: <database id="ID" view="ID o nome vista">Titolo</database> (anche solo <database>Titolo</database>)
 * - menzione utente: <mention-user id="ID">Nome</mention-user>
 * - callout: <callout icon="💡" color="yellow">testo</callout>
 * - toggle: <details><summary>Titolo</summary> … </details>
 * - indice: [TOC]   divisore: ---   equazione: $$latex$$
 * - colonne: <columns><column> … </column></columns>
 * - incorporamenti: <embed src="…"/>, <bookmark src="…"/>, <video src="…"/>, <audio src="…"/>, <file src="…" name="…"/>
 * - stili: **grassetto**, *corsivo*, ~~barrato~~, <u>sottolineato</u>, `codice`, <span color="red" bg="yellow">…</span>, <br> = a capo
 * - elenchi e blocchi annidati: indentazione di 2 spazi (o tab)
 * Ogni altro blocco viene riletto come <!--nblock {json} --> e riscritto identico, così update_page non perde nulla.
 */

type Styles = {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  textColor?: string;
  backgroundColor?: string;
};
type StyledText = { type: "text"; text: string; styles: Styles };
type LinkText = { type: "link"; href: string; content: StyledText[] };
type PageLinkNode = { type: "pageLink"; props: { pageId: string; title: string }; content?: undefined };
type MentionNode = { type: "mention"; props: { userId: string; user: string }; content?: undefined };
export type InlineNode = StyledText | LinkText | PageLinkNode | MentionNode;
type TableCell = { type: "tableCell"; props?: Record<string, unknown>; content: InlineNode[] };
type TableContent = { type: "tableContent"; columnWidths?: (number | null | undefined)[]; headerRows?: number; rows: { cells: (InlineNode[] | TableCell)[] }[] };
type BlockContent = InlineNode[] | TableContent;
export interface EditorBlock {
  id: string;
  type: string;
  props?: Record<string, unknown>;
  content?: BlockContent;
  children?: EditorBlock[];
}

let idCounter = 0;
const nid = () => `blk-${Date.now().toString(36)}-${(idCounter++).toString(36)}`;

const unesc = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const esc = (s: string) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Attributi di un tag HTML-like: chiave="valore". */
function attrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([\w-]+)\s*=\s*"([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) out[m[1]] = unesc(m[2]);
  return out;
}

// ---------------------------------------------------------------- inline

type InlineRule = { re: RegExp; make: (m: RegExpExecArray, styles: Styles) => InlineNode[] };

const INLINE_RULES: InlineRule[] = [
  { re: /<br\s*\/?>/, make: (_m, s) => [{ type: "text", text: "\n", styles: { ...s } }] },
  {
    re: /<mention-page\s*([^>]*)>([\s\S]*?)<\/mention-page>/,
    make: (m) => [{ type: "pageLink", props: { pageId: attrs(m[1]).id || "", title: unesc(m[2]) } }],
  },
  {
    re: /<mention-user\s*([^>]*)>([\s\S]*?)<\/mention-user>/,
    make: (m) => [{ type: "mention", props: { userId: attrs(m[1]).id || "", user: unesc(m[2]).replace(/^@/, "") } }],
  },
  {
    // [[Titolo]] oppure [[ID]] oppure [[Titolo|ID]]
    re: /\[\[([^\]|]+?)(?:\|([^\]]+))?\]\]/,
    make: (m) => [{ type: "pageLink", props: { pageId: (m[2] || "").trim(), title: m[1].trim() } }],
  },
  { re: /`([^`]+?)`/, make: (m, s) => [{ type: "text", text: m[1], styles: { ...s, code: true } }] },
  {
    re: /\[([^\]]+)\]\(((?:https?:\/\/|mailto:|\/)[^)\s]+)\)/,
    make: (m, s) => [{ type: "link", href: m[2], content: parseInline(m[1], s).filter((n): n is StyledText => n.type === "text") }],
  },
  { re: /\*\*([\s\S]+?)\*\*/, make: (m, s) => parseInline(m[1], { ...s, bold: true }) },
  { re: /~~([\s\S]+?)~~/, make: (m, s) => parseInline(m[1], { ...s, strike: true }) },
  { re: /<u>([\s\S]+?)<\/u>/, make: (m, s) => parseInline(m[1], { ...s, underline: true }) },
  {
    re: /<span\s+([^>]*)>([\s\S]+?)<\/span>/,
    make: (m, s) => {
      const a = attrs(m[1]);
      const next = { ...s };
      if (a.color) next.textColor = a.color;
      if (a.bg) next.backgroundColor = a.bg;
      return parseInline(m[2], next);
    },
  },
  { re: /(?<![\w*])\*(?!\s)([^*]+?)\*(?![\w*])/, make: (m, s) => parseInline(m[1], { ...s, italic: true }) },
  { re: /(?<![\w_])_(?!\s)([^_]+?)_(?![\w_])/, make: (m, s) => parseInline(m[1], { ...s, italic: true }) },
];

function parseInline(text: string, styles: Styles = {}): InlineNode[] {
  const out: InlineNode[] = [];
  let rest = text;
  while (rest.length) {
    let best: { m: RegExpExecArray; rule: InlineRule } | null = null;
    for (const rule of INLINE_RULES) {
      const m = rule.re.exec(rest);
      if (m && (!best || m.index < best.m.index)) best = { m, rule };
    }
    if (!best) {
      out.push({ type: "text", text: rest, styles: { ...styles } });
      break;
    }
    if (best.m.index > 0) out.push({ type: "text", text: rest.slice(0, best.m.index), styles: { ...styles } });
    out.push(...best.rule.make(best.m, styles));
    rest = rest.slice(best.m.index + best.m[0].length);
  }
  return out;
}

function inline(text: string): InlineNode[] {
  const nodes = parseInline(text);
  return nodes.length ? nodes : [{ type: "text", text: "", styles: {} }];
}

// ---------------------------------------------------------------- blocchi

const indentOf = (line: string) => {
  const m = line.match(/^[ \t]*/)![0];
  return m.replace(/\t/g, "  ").length;
};

/** Toglie `n` colonne di indentazione (tab = 2). */
function dedent(lines: string[], n: number): string[] {
  return lines.map((l) => {
    let i = 0;
    let w = 0;
    while (i < l.length && w < n && (l[i] === " " || l[i] === "\t")) {
      w += l[i] === "\t" ? 2 : 1;
      i++;
    }
    return l.slice(i);
  });
}

/** Righe indentate che seguono la riga i (figli del blocco). */
function takeChildren(lines: string[], i: number): { children: EditorBlock[]; next: number } {
  const start = i;
  let end = i;
  let j = i;
  while (j < lines.length) {
    if (!lines[j].trim()) { j++; continue; }
    if (indentOf(lines[j]) >= 2) { end = j + 1; j++; continue; }
    break;
  }
  if (end === start) return { children: [], next: i };
  const chunk = lines.slice(start, end);
  const min = Math.min(...chunk.filter((l) => l.trim()).map(indentOf));
  return { children: parseLines(dedent(chunk, min)), next: end };
}

/** Raccoglie le righe fino al tag di chiusura (gestisce l'annidamento dello stesso tag). */
function untilClose(lines: string[], i: number, open: RegExp, close: RegExp): { body: string[]; next: number } {
  let depth = 1;
  const body: string[] = [];
  while (i < lines.length) {
    const t = lines[i].trim();
    if (open.test(t)) depth++;
    if (close.test(t)) {
      depth--;
      if (depth === 0) return { body, next: i + 1 };
    }
    body.push(lines[i]);
    i++;
  }
  return { body, next: i };
}

const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_SEP = /^\s*\|[\s:|-]+\|\s*$/;

function splitRow(line: string): string[] {
  const inner = line.trim().slice(1, -1);
  const cells: string[] = [];
  let cur = "";
  for (let k = 0; k < inner.length; k++) {
    if (inner[k] === "\\" && inner[k + 1] === "|") { cur += "|"; k++; continue; }
    if (inner[k] === "|") { cells.push(cur); cur = ""; continue; }
    cur += inner[k];
  }
  cells.push(cur);
  return cells.map((c) => c.trim());
}

function parseLines(lines: string[]): EditorBlock[] {
  const blocks: EditorBlock[] = [];
  let i = 0;
  const push = (b: Omit<EditorBlock, "id">, withChildren = true) => {
    const block: EditorBlock = { id: nid(), ...b };
    if (withChildren) {
      const { children, next } = takeChildren(lines, i);
      if (children.length) block.children = [...(block.children || []), ...children];
      i = next;
    }
    blocks.push(block);
  };
  while (i < lines.length) {
    const line = lines[i];
    const t = line.trim();
    if (!t) { i++; continue; }

    // blocco speciale conservato così com'è
    const raw = t.match(/^<!--\s*nblock\s+([\s\S]*?)\s*-->$/);
    if (raw) {
      i++;
      try {
        const b = JSON.parse(raw[1]) as EditorBlock;
        if (b && typeof b === "object" && typeof b.type === "string") {
          blocks.push({ ...b, id: typeof b.id === "string" && b.id ? b.id : nid() });
          continue;
        }
      } catch { /* sotto: testo normale */ }
      blocks.push({ id: nid(), type: "paragraph", content: inline(t) });
      continue;
    }

    // blocco di codice
    const fence = t.match(/^(```+|~~~+)\s*([\w+#.-]*)\s*$/);
    if (fence) {
      const text: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) { text.push(lines[i]); i++; }
      i++;
      blocks.push({ id: nid(), type: "codeBlock", props: { language: fence[2] || "text" }, content: [{ type: "text", text: text.join("\n"), styles: {} }] });
      continue;
    }

    // equazione
    const eqLine = t.match(/^\$\$([\s\S]+)\$\$$/);
    if (eqLine) { i++; blocks.push({ id: nid(), type: "equation", props: { latex: eqLine[1].trim() } }); continue; }
    if (t === "$$") {
      const text: string[] = [];
      i++;
      while (i < lines.length && lines[i].trim() !== "$$") { text.push(lines[i]); i++; }
      i++;
      blocks.push({ id: nid(), type: "equation", props: { latex: text.join("\n").trim() } });
      continue;
    }

    // tabella
    if (TABLE_ROW.test(line)) {
      const rows: string[][] = [];
      let header = false;
      while (i < lines.length && TABLE_ROW.test(lines[i])) {
        if (TABLE_SEP.test(lines[i])) { if (rows.length === 1) header = true; }
        else rows.push(splitRow(lines[i]));
        i++;
      }
      const width = Math.max(...rows.map((r) => r.length));
      const content: TableContent = {
        type: "tableContent",
        ...(header ? { headerRows: 1 } : {}),
        rows: rows.map((r) => ({ cells: Array.from({ length: width }, (_, k) => ({ type: "tableCell" as const, content: parseInline(r[k] ?? "") })) })),
      };
      blocks.push({ id: nid(), type: "table", props: {}, content });
      continue;
    }

    // divisore, indice
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { i++; blocks.push({ id: nid(), type: "divider", props: {} }); continue; }
    if (/^(\[TOC\]|<toc\s*\/?>(<\/toc>)?)$/i.test(t)) { i++; blocks.push({ id: nid(), type: "toc", props: {} }); continue; }

    // colonne
    if (/^<columns>$/i.test(t)) {
      const { body, next } = untilClose(lines, i + 1, /^<columns>$/i, /^<\/columns>$/i);
      i = next;
      const cols: EditorBlock[] = [];
      let k = 0;
      while (k < body.length) {
        const ct = body[k].trim();
        const open = ct.match(/^<column\s*([^>]*)>$/i);
        if (open) {
          const inner = untilClose(body, k + 1, /^<column(\s[^>]*)?>$/i, /^<\/column>$/i);
          const w = Number(attrs(open[1]).width);
          cols.push({ id: nid(), type: "column", props: { width: Number.isFinite(w) && w > 0 ? w : 1 }, children: parseLines(dedentAll(inner.body)) });
          k = inner.next;
        } else k++;
      }
      if (cols.length) blocks.push({ id: nid(), type: "columnList", props: {}, children: cols });
      continue;
    }

    // toggle
    const det = t.match(/^<details>\s*(?:<summary>([\s\S]*?)<\/summary>)?\s*$/i);
    if (det) {
      let title = det[1];
      i++;
      if (title === undefined && i < lines.length) {
        const s = lines[i].trim().match(/^<summary>([\s\S]*?)<\/summary>$/i);
        if (s) { title = s[1]; i++; }
      }
      const { body, next } = untilClose(lines, i, /^<details>/i, /^<\/details>$/i);
      i = next;
      const block: EditorBlock = { id: nid(), type: "toggleListItem", props: {}, content: inline(title ?? "") };
      const children = parseLines(dedentAll(body));
      if (children.length) block.children = children;
      blocks.push(block);
      continue;
    }

    // callout (su una riga o su più righe)
    const co = t.match(/^<callout\s*([^>]*)>([\s\S]*?)(<\/callout>)?$/i);
    if (co) {
      const a = attrs(co[1]);
      const props = { icon: a.icon || "💡", backgroundColor: a.color || "yellow", textColor: "default" };
      i++;
      if (co[3]) {
        push({ type: "callout", props, content: inline(co[2]) });
        continue;
      }
      const { body, next } = untilClose(lines, i, /^<callout(\s[^>]*)?>(?![\s\S]*<\/callout>)/i, /^<\/callout>$/i);
      i = next;
      const bodyLines = [co[2], ...body].filter((l, k) => k > 0 || l.trim());
      const firstIdx = bodyLines.findIndex((l) => l.trim());
      const first = firstIdx >= 0 ? bodyLines[firstIdx].trim() : "";
      const block: EditorBlock = { id: nid(), type: "callout", props, content: inline(first) };
      const children = parseLines(dedentAll(bodyLines.slice(firstIdx + 1)));
      if (children.length) block.children = children;
      blocks.push(block);
      continue;
    }

    // blocco «Pagina»
    const pg = t.match(/^<page\s*([^>]*?)\s*(?:\/>|>([\s\S]*?)<\/page>)$/i);
    if (pg) {
      const a = attrs(pg[1]);
      i++;
      push({ type: "pageRef", props: { pageId: a.id || "", title: unesc(pg[2] ?? a.title ?? ""), icon: a.icon || "📄" } });
      continue;
    }

    // vista collegata di un database
    const dbv = t.match(/^<database\s*([^>]*?)\s*(?:\/>|>([\s\S]*?)<\/database>)$/i);
    if (dbv) {
      const a = attrs(dbv[1]);
      i++;
      push({ type: "dbView", props: { databaseId: a.id || "", viewId: a.view || "", title: unesc(dbv[2] ?? a.title ?? "") } });
      continue;
    }

    // incorporamenti e file
    const media = t.match(/^<(embed|bookmark|video|audio|file|image)\s+([^>]*?)\s*\/?>(?:<\/\1>)?$/i);
    if (media) {
      const kind = media[1].toLowerCase();
      const a = attrs(media[2]);
      i++;
      if (kind === "embed") push({ type: "embed", props: { url: a.src || "", height: Number(a.height) || 360 } });
      else if (kind === "bookmark") push({ type: "bookmark", props: { url: a.src || "", title: a.title || "", description: a.description || "", image: a.image || "", site: a.site || "" } });
      else push({ type: kind, props: { url: a.src || "", name: a.name || "", caption: a.caption || "" } });
      continue;
    }
    const img = t.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
    if (img) {
      i++;
      push({ type: "image", props: { url: img[2], caption: img[1] && img[1] !== "immagine" ? img[1] : "" } });
      continue;
    }

    // titoli (### Titolo, anche toggle: ### > Titolo)
    const h = t.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      i++;
      const level = Math.min(h[1].length, 3);
      const tog = h[2].match(/^>\s+(.*)$/);
      push({ type: "heading", props: tog ? { level, isToggleable: true } : { level }, content: inline(tog ? tog[1] : h[2]) });
      continue;
    }

    // citazione (righe > consecutive)
    if (/^>\s?/.test(t)) {
      const text: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) { text.push(lines[i].trim().replace(/^>\s?/, "")); i++; }
      blocks.push({ id: nid(), type: "quote", content: inline(text.join("<br>")) });
      continue;
    }

    // elenchi
    const chk = t.match(/^[-*+]\s+\[( |x|X)\]\s?(.*)$/);
    if (chk) { i++; push({ type: "checkListItem", props: { checked: chk[1].toLowerCase() === "x" }, content: inline(chk[2]) }); continue; }
    const ul = t.match(/^[-*+]\s+(.*)$/);
    if (ul) { i++; push({ type: "bulletListItem", content: inline(ul[1]) }); continue; }
    const ol = t.match(/^\d+[.)]\s+(.*)$/);
    if (ol) { i++; push({ type: "numberedListItem", content: inline(ol[1]) }); continue; }
    const tg = t.match(/^▶\s*(.*)$/);
    if (tg) { i++; push({ type: "toggleListItem", content: inline(tg[1]) }); continue; }

    i++;
    push({ type: "paragraph", content: inline(t) });
  }
  return blocks;
}

function dedentAll(lines: string[]): string[] {
  const used = lines.filter((l) => l.trim());
  if (!used.length) return lines;
  return dedent(lines, Math.min(...used.map(indentOf)));
}

/** Markdown -> blocchi dell'editor. */
export function markdownToBlocks(md: string): EditorBlock[] {
  const lines = String(md ?? "").replace(/\r\n?/g, "\n").split("\n");
  return parseLines(dedentAll(lines));
}

// ---------------------------------------------------------------- blocchi -> markdown

function styledToMd(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return (content as InlineNode[])
    .map((t) => {
      if (!t || typeof t !== "object") return "";
      if (t.type === "link") return `[${styledToMd(t.content)}](${t.href})`;
      if (t.type === "pageLink") return `<mention-page id="${esc(t.props?.pageId || "")}">${esc(t.props?.title || "Pagina")}</mention-page>`;
      if (t.type === "mention") return `<mention-user id="${esc(t.props?.userId || "")}">${esc(t.props?.user || "")}</mention-user>`;
      if (t.type !== "text") return "";
      const st = t.styles || {};
      if (st.code) return "`" + t.text + "`";
      const lead = t.text.match(/^\s*/)![0];
      const trail = t.text.slice(lead.length).match(/\s*$/)![0];
      let s = t.text.slice(lead.length, t.text.length - trail.length).replace(/\n/g, "<br>");
      if (!s) return t.text.replace(/\n/g, "<br>");
      if (st.italic) s = "*" + s + "*";
      if (st.bold) s = "**" + s + "**";
      if (st.strike) s = "~~" + s + "~~";
      if (st.underline) s = "<u>" + s + "</u>";
      const color = st.textColor && st.textColor !== "default" ? st.textColor : "";
      const bg = st.backgroundColor && st.backgroundColor !== "default" ? st.backgroundColor : "";
      if (color || bg) s = `<span${color ? ` color="${esc(color)}"` : ""}${bg ? ` bg="${esc(bg)}"` : ""}>${s}</span>`;
      return lead + s + trail;
    })
    .join("");
}

function cellToMd(cell: InlineNode[] | TableCell | undefined): string {
  if (!cell) return "";
  const c = Array.isArray(cell) ? cell : cell.content;
  return styledToMd(c).replace(/\|/g, "\\|").replace(/\n/g, "<br>");
}

const indentLines = (s: string, n = 2) => s.split("\n").map((l) => (l ? " ".repeat(n) + l : l)).join("\n");

function blockToMd(b: EditorBlock, numberIndex: number): { md: string; childrenDone?: boolean } {
  const txt = () => styledToMd(b.content);
  const p = b.props || {};
  switch (b.type) {
    case "heading":
      return { md: "#".repeat(Math.min(Math.max(Number(p.level || 1), 1), 6)) + " " + (p.isToggleable ? "> " : "") + txt() };
    case "paragraph":
      return { md: txt() };
    case "bulletListItem":
      return { md: "- " + txt() };
    case "numberedListItem":
      return { md: `${numberIndex}. ` + txt() };
    case "checkListItem":
      return { md: `- [${p.checked ? "x" : " "}] ` + txt() };
    case "quote":
      return { md: txt().split("<br>").map((l) => "> " + l).join("\n") };
    case "codeBlock": {
      const code = Array.isArray(b.content) ? (b.content as StyledText[]).map((t) => (t.type === "text" ? t.text : "")).join("") : "";
      const lang = p.language && p.language !== "text" ? String(p.language) : "";
      return { md: "```" + lang + "\n" + code + "\n```" };
    }
    case "table": {
      const tc = b.content as TableContent | undefined;
      if (!tc?.rows?.length) return { md: "" };
      const width = Math.max(...tc.rows.map((r) => r.cells.length));
      const rowMd = (r: { cells: (InlineNode[] | TableCell)[] }) => "| " + Array.from({ length: width }, (_, k) => cellToMd(r.cells[k])).join(" | ") + " |";
      // senza riga d'intestazione nell'editor, niente separatore: così rileggendo non diventa intestazione
      const sep = tc.headerRows ? ["|" + Array.from({ length: width }, () => " --- ").join("|") + "|"] : [];
      const lines = [rowMd(tc.rows[0]), ...sep, ...tc.rows.slice(1).map(rowMd)];
      return { md: lines.join("\n") };
    }
    case "divider":
      return { md: "---" };
    case "toc":
      return { md: "[TOC]" };
    case "equation":
      return { md: "$$" + String(p.latex || "") + "$$" };
    case "callout": {
      const open = `<callout icon="${esc(String(p.icon || "💡"))}" color="${esc(String(p.backgroundColor || "yellow"))}">`;
      if (!b.children?.length) return { md: open + txt() + "</callout>" };
      return { md: open + "\n" + indentLines([txt(), blocksToMarkdown(b.children)].filter(Boolean).join("\n\n")) + "\n</callout>", childrenDone: true };
    }
    case "toggleListItem":
      return {
        md: `<details><summary>${txt()}</summary>` + (b.children?.length ? "\n\n" + indentLines(blocksToMarkdown(b.children)) + "\n\n" : "") + "</details>",
        childrenDone: true,
      };
    case "pageRef":
      return { md: `<page id="${esc(String(p.pageId || ""))}">${esc(String(p.title || "Senza titolo"))}</page>` };
    case "dbView":
      return {
        md: `<database id="${esc(String(p.databaseId || ""))}"${p.viewId ? ` view="${esc(String(p.viewId))}"` : ""}>${esc(String(p.title || "Database"))}</database>`,
      };
    case "columnList":
      return {
        md:
          "<columns>\n" +
          (b.children || [])
            .map((c) => `<column width="${Number(c.props?.width) || 1}">\n` + indentLines(blocksToMarkdown(c.children || [])) + "\n</column>")
            .join("\n") +
          "\n</columns>",
        childrenDone: true,
      };
    case "image":
      return { md: `![${String(p.caption || "")}](${String(p.url || "")})` };
    case "embed":
      return { md: `<embed src="${esc(String(p.url || ""))}" height="${Number(p.height) || 360}"/>` };
    case "video":
    case "audio":
    case "file":
      return { md: `<${b.type} src="${esc(String(p.url || ""))}"${p.name ? ` name="${esc(String(p.name))}"` : ""}${p.caption ? ` caption="${esc(String(p.caption))}"` : ""}/>` };
    default: {
      // blocco senza sintassi Markdown: lo conservo intero, così una riscrittura non lo perde
      const { id: _id, ...rest } = b;
      void _id;
      return { md: `<!--nblock ${JSON.stringify(rest).replace(/-->/g, "--\\u003e")} -->`, childrenDone: true };
    }
  }
}

/** Blocchi dell'editor -> Markdown pulito per l'LLM (senza perdite: si può rimandare a update_page). */
export function blocksToMarkdown(blocks: EditorBlock[] | null | undefined): string {
  if (!Array.isArray(blocks)) return "";
  const out: string[] = [];
  let n = 0;
  let prevType = "";
  for (const b of blocks) {
    if (!b || typeof b !== "object") continue;
    n = b.type === "numberedListItem" ? (prevType === "numberedListItem" ? n + 1 : Number(b.props?.start) || 1) : 0;
    prevType = b.type;
    const { md, childrenDone } = blockToMd(b, n);
    let piece = md;
    if (!childrenDone && b.children?.length) piece += "\n" + indentLines(blocksToMarkdown(b.children));
    if (piece) out.push(piece);
  }
  return out.join("\n\n");
}

// ---------------------------------------------------------------- collegamenti

/** Visita tutti i nodi in riga e i blocchi (anche annidati e nelle tabelle). */
export function walkBlocks(blocks: EditorBlock[], onBlock: (b: EditorBlock) => void, onInline: (n: InlineNode) => void) {
  for (const b of blocks) {
    onBlock(b);
    const c = b.content;
    if (Array.isArray(c)) c.forEach(onInline);
    else if (c && c.type === "tableContent") for (const r of c.rows) for (const cell of r.cells) (Array.isArray(cell) ? cell : cell.content || []).forEach(onInline);
    if (b.children?.length) walkBlocks(b.children, onBlock, onInline);
  }
}
