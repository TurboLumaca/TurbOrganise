/** Testo semplice di una pagina (per ricerca e anteprime), ricavato dal JSON dei blocchi: niente chiavi né id. */
export function plainText(content: string | null | undefined): string {
  if (!content) return "";
  try {
    const bits: string[] = [];
    const walk = (node: unknown) => {
      if (!node) return;
      if (typeof node === "string") { bits.push(node); return; }
      if (Array.isArray(node)) { node.forEach(walk); return; }
      if (typeof node === "object") {
        const rec = node as Record<string, unknown>;
        if (typeof rec.text === "string") bits.push(rec.text);
        walk(rec.content);
        walk(rec.children);
      }
    };
    walk(JSON.parse(content));
    return bits.join(" ");
  } catch {
    return content;
  }
}
