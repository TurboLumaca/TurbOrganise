/**
 * Test del convertitore Markdown <-> blocchi usato dall'MCP.
 * Uso: npx tsx scripts/markdown-tests.mts
 */
import { markdownToBlocks, blocksToMarkdown, type EditorBlock } from "../src/lib/markdown";

let bad = 0;
const check = (name: string, ok: boolean, info?: unknown) => {
  if (!ok) bad++;
  console.log(ok ? "OK " : "BAD", name, ok ? "" : JSON.stringify(info, null, 1));
};
const strip = (bs: EditorBlock[]): unknown => bs.map(({ id: _id, children, ...b }) => { void _id; return { ...b, ...(children?.length ? { children: strip(children) } : {}) }; });

const doc = `[TOC]

<callout icon="🎯" color="blue">Callout di **prova**</callout>

# Titolo 1

### > Titolo che si apre

- [ ] Da fare
- [x] Fatto

1. Primo
2. Secondo
  - annidato
    - ancora più giù

| Giorno | Allenamento | Note |
| --- | --- | --- |
| Lunedì | Da definire \\| A |  |
| Domenica | *Riposo* | <br> |

<details><summary>Toggle</summary>

  Contenuto nascosto

  - elenco nel toggle

</details>

**grassetto** *corsivo* ~~barrato~~ <u>sotto</u> <span color="red" bg="yellow">colore</span> \`codice\` [link](https://example.com)

Vai a [[Palestra]] e a [[Università|abc123]] o <mention-page id="xyz">Home</mention-page>, ciao <mention-user id="u1">Nikita</mention-user>

<page id="p1">Pagina collegata</page>

\`\`\`js
console.log("ciao")
\`\`\`

---

$$e^{i\\pi}+1=0$$

<columns>
<column width="1">
Sinistra
</column>
<column width="2">
Destra
</column>
</columns>

<embed src="https://example.com/x" height="300"/>

![foto](https://example.com/a.png)

> riga uno
> riga due

<!--nblock {"type":"nbutton","props":{"label":"Vai"}} -->

Fine.`;

const blocks = markdownToBlocks(doc);
const types = blocks.map((b) => b.type);
check("tipi dei blocchi", JSON.stringify(types) === JSON.stringify([
  "toc", "callout", "heading", "heading", "checkListItem", "checkListItem", "numberedListItem", "numberedListItem",
  "table", "toggleListItem", "paragraph", "paragraph", "pageRef", "codeBlock", "divider", "equation", "columnList",
  "embed", "image", "quote", "nbutton", "paragraph",
]), types);

const num2 = blocks[7];
check("elenco annidato", num2.children?.[0]?.type === "bulletListItem" && num2.children[0].children?.[0]?.type === "bulletListItem", num2);
const table = blocks[8].content as { rows: { cells: { content: { text?: string }[] }[] }[]; headerRows?: number };
check("tabella 3 righe x 3 colonne con intestazione", table.rows.length === 3 && table.rows.every((r) => r.cells.length === 3) && table.headerRows === 1, table);
check("pipe nella cella", table.rows[1].cells[1].content.map((n) => n.text).join("") === "Da definire | A", table.rows[1]);
check("toggle con figli", blocks[9].children?.length === 2, blocks[9]);
check("titolo apribile", blocks[3].props?.isToggleable === true, blocks[3]);
const styled = blocks[10].content as { type: string; text?: string; styles?: Record<string, unknown> }[];
const st = (txt: string) => styled.find((n) => n.text === txt)?.styles || {};
check("stili", !!st("grassetto").bold && !!st("corsivo").italic && !!st("barrato").strike && !!st("sotto").underline && st("colore").textColor === "red" && st("colore").backgroundColor === "yellow" && !!st("codice").code, styled);
const links = (blocks[11].content as { type: string; props?: Record<string, string> }[]).filter((n) => n.type !== "text");
check("collegamenti in riga", links.length === 4 && links[0].props?.title === "Palestra" && links[1].props?.pageId === "abc123" && links[2].props?.pageId === "xyz" && links[3].type === "mention" && links[3].props?.userId === "u1", links);
check("codice con linguaggio", blocks[13].props?.language === "js", blocks[13]);
check("colonne", blocks[16].children?.length === 2 && blocks[16].children[1].props?.width === 2, blocks[16]);
check("citazione su più righe", JSON.stringify(blocks[19].content).includes("\\n"), blocks[19]);

// andata e ritorno: Markdown -> blocchi -> Markdown -> blocchi deve dare gli stessi blocchi
const md2 = blocksToMarkdown(blocks);
const again = markdownToBlocks(md2);
check("andata e ritorno senza perdite", JSON.stringify(strip(again)) === JSON.stringify(strip(blocks)), { md2 });

// blocchi come li salva l'editor (celle tableCell, figli annidati, blocchi sconosciuti)
const editorBlocks: EditorBlock[] = [
  { id: "a", type: "table", props: {}, content: { type: "tableContent", columnWidths: [null, null], rows: [
    { cells: [{ type: "tableCell", props: { backgroundColor: "default" }, content: [{ type: "text", text: "A", styles: {} }] }, { type: "tableCell", content: [{ type: "text", text: "B", styles: { bold: true } }] }] },
    { cells: [{ type: "tableCell", content: [{ type: "text", text: "1", styles: {} }] }, { type: "tableCell", content: [] }] },
  ] } },
  { id: "b", type: "paragraph", content: [{ type: "text", text: "padre", styles: {} }], children: [{ id: "c", type: "paragraph", content: [{ type: "text", text: "figlio", styles: {} }] }] },
  { id: "d", type: "synced", props: { syncId: "s1" } },
  { id: "e", type: "callout", props: { icon: "⚠️", backgroundColor: "red", textColor: "default" }, content: [{ type: "text", text: "titolo", styles: {} }], children: [{ id: "f", type: "bulletListItem", content: [{ type: "text", text: "dentro", styles: {} }] }] },
];
const md3 = blocksToMarkdown(editorBlocks);
check("tabella dell'editor letta", md3.includes("| A | **B** |") && md3.includes("| 1 |  |"), md3);
const back = markdownToBlocks(md3);
check("figli di un paragrafo", back[1].children?.[0]?.type === "paragraph", back[1]);
check("blocco sconosciuto conservato", back[2].type === "synced" && back[2].props?.syncId === "s1", back[2]);
check("callout con figli", back[3].type === "callout" && back[3].children?.[0]?.type === "bulletListItem" && back[3].props?.icon === "⚠️", back[3]);

// vista collegata di un database
const dbv = markdownToBlocks('<database id="db1" view="v2">Task &amp; co</database>\n<database>Solo titolo</database>');
check("vista collegata letta", dbv[0].type === "dbView" && dbv[0].props?.databaseId === "db1" && dbv[0].props?.viewId === "v2" && dbv[0].props?.title === "Task & co" && dbv[1].props?.title === "Solo titolo", dbv);
check("vista collegata riscritta", blocksToMarkdown(dbv) === '<database id="db1" view="v2">Task &amp; co</database>\n\n<database id="">Solo titolo</database>', blocksToMarkdown(dbv));

console.log(bad ? `\n${bad} test falliti` : "\nTutti i test passati");
process.exit(bad ? 1 : 0);
