/* eslint-disable @typescript-eslint/no-explicit-any -- i tipi generici di BlockNote sono dinamici (blocchi custom) */
import { createExtension, type BlockNoteEditor } from "@blocknote/core";
import { SuggestionMenu } from "@blocknote/core/extensions";
import { NodeSelection } from "@tiptap/pm/state";
import { getEditorBridge } from "./bridge";

function cloneBlock(block: { id?: string; children?: unknown[]; [key: string]: unknown }): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...block, id: undefined };
  if (Array.isArray(block.children)) copy.children = block.children.map((child) => cloneBlock(child as { id?: string; children?: unknown[] }));
  return copy;
}

function targets(editor: BlockNoteEditor<any, any, any>) {
  const sel = editor.getSelection()?.blocks;
  const current = editor.getTextCursorPosition().block;
  if (sel && sel.length && sel.some((b) => b.id === current.id)) return sel;
  const blocks = editor.getSelection()?.blocks;
  if (blocks && blocks.length > 1) return blocks;
  return current ? [current] : [];
}

/**
 * Selezione di blocchi interi. Non si usa constructor.name: con la minificazione di `next build`
 * i nomi delle classi cambiano. Il tipo JSON ("node", "multiple-node") è registrato e resta stabile.
 */
function blockSelectionActive(editor: BlockNoteEditor<any, any, any>) {
  const selection = editor.prosemirrorState.selection;
  if (selection instanceof NodeSelection) return true;
  try {
    const type = (selection.toJSON() as { type?: string }).type;
    return type === "node" || type === "multiple-node";
  } catch {
    return false;
  }
}

function selectWholeBlock(editor: BlockNoteEditor<any, any, any>, blockId: string) {
  const view = editor.prosemirrorView;
  if (!view) return false;
  const el = view.dom.querySelector(`[data-id="${CSS.escape(blockId)}"]`);
  if (!el) return false;
  const pos = view.posAtDOM(el, 0);
  const $pos = view.state.doc.resolve(Math.max(0, pos));
  try {
    for (let depth = $pos.depth; depth > 0; depth--) {
      const node = $pos.node(depth);
      if (node.attrs?.id === blockId) {
        const before = $pos.before(depth);
        const selection = NodeSelection.create(view.state.doc, before);
        view.dispatch(view.state.tr.setSelection(selection).scrollIntoView());
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

function extendSelection(editor: BlockNoteEditor<any, any, any>, dir: 1 | -1) {
  const all = editor.document;
  if (!all.length) return false;
  const ids = all.map((b) => b.id);
  const selected = editor.getSelection()?.blocks || [];
  const inDoc = selected.map((b) => ids.indexOf(b.id)).filter((i) => i >= 0);
  const cursorIndex = ids.indexOf(editor.getTextCursorPosition().block.id);
  const indexes = inDoc.length ? inDoc : cursorIndex >= 0 ? [cursorIndex] : [0];
  const start = Math.min(...indexes);
  const end = Math.max(...indexes);
  const next = dir === 1 ? Math.min(all.length - 1, end + 1) : Math.max(0, start - 1);
  const from = dir === 1 ? start : next;
  const to = dir === 1 ? next : end;
  if (all[from].id === all[to].id) return selectWholeBlock(editor, all[from].id);
  editor.setSelection(all[from].id, all[to].id);
  return true;
}

function copyBlockLink(editor: BlockNoteEditor<any, any, any>) {
  const block = editor.getTextCursorPosition().block;
  const url = `${location.pathname}${location.search}#${block.id}`;
  const absolute = `${location.origin}${url}`;
  void navigator.clipboard?.writeText(absolute);
  return true;
}

export const ncloneBehavior = createExtension(({ editor }) => {
  const topBlocks = (dom: HTMLElement) => {
    const group = dom.querySelector(".bn-block-group");
    if (!group) return [] as { id: string; el: Element }[];
    return [...group.children].flatMap((el) => {
      const id = el.querySelector(":scope > .bn-block")?.getAttribute("data-id") || el.getAttribute("data-id");
      return id ? [{ id, el }] : [];
    });
  };

  return {
    key: "nclone-behavior",
    keyboardShortcuts: {
      Escape: ({ editor }) => {
        const menu = editor.getExtension(SuggestionMenu);
        if (menu?.shown()) return false;
        if (blockSelectionActive(editor)) return false;
        const block = editor.getTextCursorPosition().block;
        return selectWholeBlock(editor, block.id);
      },
      "Shift-ArrowUp": ({ editor }) => extendSelection(editor, -1),
      "Shift-ArrowDown": ({ editor }) => extendSelection(editor, 1),
      "Mod-d": ({ editor }) => {
        const blocks = targets(editor);
        if (!blocks.length) return false;
        editor.insertBlocks(blocks.map((b) => cloneBlock(b)), blocks[blocks.length - 1].id, "after");
        return true;
      },
      "Mod-Alt-l": ({ editor }) => copyBlockLink(editor),
      "Mod-Shift-m": ({ editor }) => {
        getEditorBridge(editor)?.onComment();
        return true;
      },
      Backspace: ({ editor }) => {
        if (!blockSelectionActive(editor)) return false;
        const blocks = editor.getSelection()?.blocks || [];
        if (!blocks.length) return false;
        editor.removeBlocks(blocks.map((b) => b.id));
        return true;
      },
      Delete: ({ editor }) => {
        if (!blockSelectionActive(editor)) return false;
        const blocks = editor.getSelection()?.blocks || [];
        if (!blocks.length) return false;
        editor.removeBlocks(blocks.map((b) => b.id));
        return true;
      },
    },
    mount({ dom }) {
      const onShiftClick = (event: MouseEvent) => {
        if (!event.shiftKey || event.button !== 0) return;
        const id = (event.target as HTMLElement).closest?.("[data-id]")?.getAttribute("data-id");
        if (!id) return;
        event.preventDefault();
        const selected = editor.getSelection()?.blocks;
        const anchor = selected?.[0]?.id || editor.getTextCursorPosition().block.id;
        editor.setSelection(anchor, id);
      };
      dom.addEventListener("mousedown", onShiftClick, true);

      let marquee: HTMLDivElement | null = null;
      let startX = 0;
      let startY = 0;
      // posizioni dei blocchi lette una volta all'inizio del trascinamento (niente layout forzato a ogni movimento)
      let boxes: { id: string; top: number; bottom: number; left: number; right: number }[] = [];
      let origin0 = { x: 0, y: 0 };
      let frame = 0;
      let lastEvent: MouseEvent | null = null;
      let lastRange = "";
      const paint = () => {
        frame = 0;
        const event = lastEvent;
        if (!marquee || !event) return;
        const x = Math.min(startX, event.clientX);
        const y = Math.min(startY, event.clientY);
        const w = Math.abs(event.clientX - startX);
        const h = Math.abs(event.clientY - startY);
        marquee.style.left = `${x}px`;
        marquee.style.top = `${y}px`;
        marquee.style.width = `${w}px`;
        marquee.style.height = `${h}px`;
        // se la pagina è scorsa durante il trascinamento, si correggono le posizioni salvate (una sola lettura per frame)
        const origin = dom.getBoundingClientRect();
        const dx = origin0.x - origin.left;
        const dy = origin0.y - origin.top;
        const hits = boxes.filter((r) => r.bottom - dy >= y && r.top - dy <= y + h && r.right - dx >= x && r.left - dx <= x + w);
        if (!hits.length) return;
        const range = `${hits[0].id}:${hits[hits.length - 1].id}`;
        if (range === lastRange) return;
        lastRange = range;
        editor.setSelection(hits[0].id, hits[hits.length - 1].id);
      };
      const onMove = (event: MouseEvent) => {
        if (!marquee) return;
        lastEvent = event;
        if (!frame) frame = requestAnimationFrame(paint);
      };
      const onUp = () => {
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        lastEvent = null;
        boxes = [];
        marquee?.remove();
        marquee = null;
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };
      const onDown = (event: MouseEvent) => {
        if (event.button !== 0 || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return;
        const target = event.target as HTMLElement;
        if (target.closest(".bn-inline-content, .bn-block-content, button, a, input, .bn-side-menu")) return;
        const rect = dom.getBoundingClientRect();
        const inGutter = event.clientX <= rect.left + 72;
        const onChrome = target.classList.contains("bn-editor") || target.classList.contains("bn-block-group") || target.classList.contains("bn-block-outer");
        if (!inGutter && !onChrome) return;
        event.preventDefault();
        startX = event.clientX;
        startY = event.clientY;
        origin0 = { x: rect.left, y: rect.top };
        lastRange = "";
        boxes = topBlocks(dom).map(({ id, el }) => {
          const r = el.getBoundingClientRect();
          return { id, top: r.top, bottom: r.bottom, left: r.left, right: r.right };
        });
        marquee = document.createElement("div");
        marquee.className = "nclone-marquee";
        document.body.appendChild(marquee);
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      };
      dom.addEventListener("mousedown", onDown);

      return () => {
        dom.removeEventListener("mousedown", onShiftClick, true);
        dom.removeEventListener("mousedown", onDown);
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        if (frame) cancelAnimationFrame(frame);
        marquee?.remove();
      };
    },
  };
});

export function plainText(value: unknown): string {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(plainText).join("");
  if (typeof value === "object") {
    const node = value as { text?: string; content?: unknown; children?: unknown };
    return `${node.text || ""}${plainText(node.content)}${plainText(node.children)}`;
  }
  return "";
}
