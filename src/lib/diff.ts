/** Righe di testo leggibili da un documento BlockNote (una per blocco, con un prefisso per il tipo). */
export function blocksToLines(json: string | null | undefined): string[] {
  let blocks: unknown;
  try { blocks = JSON.parse(json || "[]"); } catch { return []; }
  const lines: string[] = [];
  const text = (c: unknown): string => {
    if (!c) return "";
    if (typeof c === "string") return c;
    if (Array.isArray(c)) return c.map(text).join("");
    if (typeof c === "object") {
      const r = c as Record<string, unknown>;
      if (typeof r.text === "string") return r.text;
      if (r.type === "mention") return `@${(r.props as Record<string, unknown>)?.user ?? ""}`;
      if (r.type === "pageLink") return String((r.props as Record<string, unknown>)?.title ?? "");
      if (r.type === "link") return text(r.content);
      if (r.type === "tableContent") return ((r.rows as { cells: unknown[] }[]) || []).map((row) => row.cells.map(text).join(" | ")).join(" / ");
      return text(r.content);
    }
    return "";
  };
  const walk = (list: unknown, depth: number) => {
    if (!Array.isArray(list)) return;
    for (const b of list as { type: string; props?: Record<string, unknown>; content?: unknown; children?: unknown[] }[]) {
      const p = b.props || {};
      const t = text(b.content);
      const pad = "  ".repeat(depth);
      let line: string;
      switch (b.type) {
        case "heading": line = `${"#".repeat(Number(p.level) || 1)} ${t}`; break;
        case "bulletListItem": line = `• ${t}`; break;
        case "numberedListItem": line = `1. ${t}`; break;
        case "checkListItem": line = `${p.checked ? "☑" : "☐"} ${t}`; break;
        case "toggleListItem": line = `▸ ${t}`; break;
        case "quote": line = `> ${t}`; break;
        case "callout": line = `${p.icon || "💡"} ${t}`; break;
        case "codeBlock": line = `\`\`\` ${t}`; break;
        case "pageRef": line = `📄 ${p.title || ""}`; break;
        case "equation": line = `∑ ${p.latex || ""}`; break;
        case "embed": case "bookmark": line = `🔗 ${p.url || ""}`; break;
        case "image": case "file": case "video": case "audio": line = `[${b.type}] ${p.name || p.url || ""}`; break;
        case "nbutton": line = `[${p.label || "pulsante"}]`; break;
        case "toc": line = "[indice]"; break;
        case "synced": line = "[blocco sincronizzato]"; break;
        case "columnList": case "column": line = ""; break;
        default: line = t;
      }
      if (line || b.type === "paragraph") lines.push(pad + line);
      walk(b.children, b.type === "columnList" || b.type === "column" ? depth : depth + 1);
    }
  };
  walk(blocks, 0);
  // gli spazi vuoti finali non sono una modifica
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines;
}

export type DiffOp = { op: "eq" | "add" | "del"; text: string };

/** Diff per righe con LCS (documenti di pagina: qualche centinaio di righe al massimo). */
export function diffLines(a: string[], b: string[]): DiffOp[] {
  const n = a.length, m = b.length;
  if (n * m > 4_000_000) {
    return [...a.map((text) => ({ op: "del" as const, text })), ...b.map((text) => ({ op: "add" as const, text }))];
  }
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: DiffOp[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ op: "eq", text: a[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ op: "del", text: a[i++] });
    else out.push({ op: "add", text: b[j++] });
  }
  while (i < n) out.push({ op: "del", text: a[i++] });
  while (j < m) out.push({ op: "add", text: b[j++] });
  return out;
}
