"use client";

import { getPageEditor } from "./registry";

type B = { type: string; props?: Record<string, unknown>; children?: B[] } & Record<string, unknown>;

/** Sostituisce i blocchi sincronizzati con il loro contenuto, così finisce nell'export. */
async function resolveSynced(blocks: B[]): Promise<B[]> {
  const out: B[] = [];
  for (const b of blocks) {
    if (b.type === "synced" && typeof b.props?.syncId === "string" && b.props.syncId) {
      try {
        const r = await fetch(`/api/synced/${encodeURIComponent(b.props.syncId)}`);
        const d = r.ok ? await r.json() : null;
        if (Array.isArray(d?.content)) out.push(...(await resolveSynced(d.content)));
      } catch {}
      continue;
    }
    out.push({ ...b, children: Array.isArray(b.children) ? await resolveSynced(b.children) : b.children });
  }
  return out;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function safeFileName(title: string) {
  return (title || "Senza titolo").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 80) || "pagina";
}

export async function exportPage(pageId: string, title: string, format: "md" | "html") {
  const editor = getPageEditor(pageId);
  if (!editor) throw new Error("Editor non pronto");
  const blocks = await resolveSynced(editor.document as B[]);
  let body: string;
  let mime: string;
  if (format === "md") {
    const md = await editor.blocksToMarkdownLossy(blocks);
    body = `# ${title || "Senza titolo"}\n\n${md}`;
    mime = "text/markdown;charset=utf-8";
  } else {
    const html = await editor.blocksToHTMLLossy(blocks);
    body = `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="utf-8">
<title>${esc(title || "Senza titolo")}</title>
<style>
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;max-width:720px;margin:48px auto;padding:0 20px;line-height:1.6;color:#2f3138}
blockquote{margin:0;padding:8px 14px;border-left:3px solid #ccc;background:#f7f7f5;border-radius:4px}
pre{background:#f4f4f2;padding:12px;border-radius:6px;overflow:auto}
table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:4px 8px}
img{max-width:100%}
</style>
</head>
<body>
<h1>${esc(title || "Senza titolo")}</h1>
${html}
</body>
</html>
`;
    mime = "text/html;charset=utf-8";
  }
  const blob = new Blob([body], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${safeFileName(title)}.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return body;
}
