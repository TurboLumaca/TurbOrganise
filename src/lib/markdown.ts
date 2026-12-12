/**
 * Convertitore bidirezionale Markdown <-> Blocchi JSON (BlockNote).
 * Serve all'MCP Server per convertire il Markdown generato da Claude
 * nei blocchi nativi dell'editor (specifiche §3.5).
 */

type StyledText = { type: "text"; text: string; styles: { bold?: boolean; italic?: boolean; code?: boolean } };
type LinkText = { type: "link"; href: string; content: StyledText[] };
type InlineNode = StyledText | LinkText;
type BlockContent = InlineNode[] | { type: "tableContent"; rows: { cells: InlineNode[][] }[] };
export interface EditorBlock {
  id: string;
  type: string;
  props?: Record<string, unknown>;
  content?: BlockContent;
  children?: EditorBlock[];
}

let idCounter = 0;
const nid = () => `blk-${Date.now().toString(36)}-${(idCounter++).toString(36)}`;

function parseInline(text: string): InlineNode[] {
  // parse **bold**, *italic*, `code`, [testo](url)
  const out: InlineNode[] = [];
  const re = /(\*\*(.+?)\*\*|\*(.+?)\*|`(.+?)`|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push({ type: "text", text: text.slice(last, m.index), styles: {} });
    if (m[2] !== undefined) out.push({ type: "text", text: m[2], styles: { bold: true } });
    else if (m[3] !== undefined) out.push({ type: "text", text: m[3], styles: { italic: true } });
    else if (m[4] !== undefined) out.push({ type: "text", text: m[4], styles: { code: true } });
    else out.push({ type: "link", href: m[6], content: [{ type: "text", text: m[5], styles: {} }] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ type: "text", text: text.slice(last), styles: {} });
  return out.length ? out : [{ type: "text", text: "", styles: {} }];
}

/** Markdown -> blocchi dell'editor (heading, liste, checklist, tabelle, paragrafi). */
export function markdownToBlocks(md: string): EditorBlock[] {
  const blocks: EditorBlock[] = [];
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    // Code fence
    if (line.trim().startsWith("```")) {
      const text: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) { text.push(lines[i]); i++; }
      i++;
      blocks.push({ id: nid(), type: "paragraph", props: {}, content: [{ type: "text", text: text.join("\n"), styles: { code: true } }] });
      continue;
    }
    // Table
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows: InlineNode[][][] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        if (!/^\s*\|[\s:|-]+\|\s*$/.test(lines[i])) {
          rows.push(lines[i].trim().slice(1, -1).split("|").map((c) => parseInline(c.trim())));
        }
        i++;
      }
      if (rows.length) {
        blocks.push({
          id: nid(),
          type: "table",
          props: {},
          content: { type: "tableContent", rows: rows.map((cells) => ({ cells })) },
        });
      }
      continue;
    }
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      blocks.push({ id: nid(), type: "heading", props: { level: h[1].length }, content: parseInline(h[2]) });
      i++; continue;
    }
    const q = line.match(/^>\s?(.*)$/);
    if (q) {
      blocks.push({ id: nid(), type: "quote", content: parseInline(q[1]) });
      i++; continue;
    }
    const chk = line.match(/^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/);
    if (chk) {
      blocks.push({ id: nid(), type: "checkListItem", props: { checked: chk[1].toLowerCase() === "x" }, content: parseInline(chk[2]) });
      i++; continue;
    }
    const ul = line.match(/^\s*[-*]\s+(.*)$/);
    if (ul) {
      blocks.push({ id: nid(), type: "bulletListItem", content: parseInline(ul[1]) });
      i++; continue;
    }
    const ol = line.match(/^\s*\d+\.\s+(.*)$/);
    if (ol) {
      blocks.push({ id: nid(), type: "numberedListItem", content: parseInline(ol[1]) });
      i++; continue;
    }
    blocks.push({ id: nid(), type: "paragraph", content: parseInline(line) });
    i++;
  }
  return blocks;
}

function styledToMd(content: InlineNode[] | undefined): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((t) => {
      if (t.type === "link") return `[${styledToMd(t.content)}](${t.href})`;
      let s = t.text;
      if (t.styles?.code) s = "`" + s + "`";
      if (t.styles?.italic) s = "*" + s + "*";
      if (t.styles?.bold) s = "**" + s + "**";
      return s;
    })
    .join("");
}

/** Blocchi dell'editor -> Markdown pulito per l'LLM. */
export function blocksToMarkdown(blocks: EditorBlock[] | null | undefined): string {
  if (!blocks) return "";
  const out: string[] = [];
  for (const b of blocks) {
    switch (b.type) {
      case "heading":
        out.push("#".repeat(Number(b.props?.level || 1)) + " " + styledToMd(b.content as InlineNode[]));
        break;
      case "bulletListItem":
        out.push("- " + styledToMd(b.content as InlineNode[]));
        break;
      case "numberedListItem":
        out.push("1. " + styledToMd(b.content as InlineNode[]));
        break;
      case "checkListItem":
        out.push(`- [${b.props?.checked ? "x" : " "}] ` + styledToMd(b.content as InlineNode[]));
        break;
      case "table": {
        const tc = b.content as { type: "tableContent"; rows: { cells: InlineNode[][] }[] };
        if (tc?.rows?.length) {
          const rowMd = (r: { cells: InlineNode[][] }) => "| " + r.cells.map((c) => styledToMd(c as InlineNode[]).replace(/\n/g, " ")).join(" | ") + " |";
          out.push(rowMd(tc.rows[0]));
          out.push("|" + tc.rows[0].cells.map(() => "---").join("|") + "|");
          for (const r of tc.rows.slice(1)) out.push(rowMd(r));
        }
        break;
      }
      case "quote":
        out.push("> " + styledToMd(b.content as InlineNode[]));
        break;
      case "codeBlock":
        out.push("```" + String(b.props?.language || "") + "\n" + styledToMd(b.content as InlineNode[]) + "\n```");
        break;
      case "image":
        out.push(`![immagine](${b.props?.url || ""})`);
        break;
      default: {
        const txt = styledToMd(b.content as InlineNode[]);
        if (txt) out.push(txt);
      }
    }
    if (b.children?.length) out.push(blocksToMarkdown(b.children));
  }
  return out.join("\n\n");
}
