"use client";

import { createExtension, fragmentToBlocks, getBlockInfoFromNode, getNearestBlockPos } from "@blocknote/core";
import type { DropCursorOptions } from "@blocknote/core/extensions";
import { multiColumnDropCursor } from "@blocknote/xl-multi-column";
import { Plugin } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";

/** Tipi di blocco che accettano blocchi trascinati «dentro» (come il toggle di Notion). */
const NESTABLE = new Set(["toggleListItem"]);
const HIGHLIGHT = "nclone-drop-into";

/** Ritorna il blocco toggle sotto il puntatore se il puntatore è sulla sua riga di intestazione. */
function toggleUnderPointer(view: EditorView, event: DragEvent) {
  const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
  if (!coords) return null;
  const nearest = getNearestBlockPos(view.state.doc, coords.pos);
  const info = getBlockInfoFromNode(nearest.node, nearest.posBeforeNode);
  if (!NESTABLE.has(info.blockNoteType)) return null;
  const outer = view.nodeDOM(nearest.posBeforeNode) as HTMLElement | null;
  const header = outer?.querySelector?.(":scope > .bn-block > .bn-block-content, :scope > .bn-block-content") as HTMLElement | null;
  const el = header || outer;
  if (!el) return null;
  const r = el.getBoundingClientRect();
  // Fascia centrale della riga: sopra/sotto restano «prima/dopo», ai lati restano le colonne.
  const insideY = event.clientY > r.top + r.height * 0.25 && event.clientY < r.bottom - r.height * 0.25;
  const insideX = event.clientX > r.left + r.width * 0.12 && event.clientX < r.right - r.width * 0.12;
  if (!insideY || !insideX) return null;
  return { id: info.block.node.attrs.id as string, el: outer as HTMLElement };
}

function clearHighlight() {
  document.querySelectorAll(`.${HIGHLIGHT}`).forEach((el) => el.classList.remove(HIGHLIGHT));
}

/** Drop cursor: quello delle colonne, ma senza linea quando il blocco finisce dentro un toggle. */
export const ncloneDropCursor: DropCursorOptions = {
  hooks: {
    computeDropPosition(ctx) {
      const target = toggleUnderPointer(ctx.view, ctx.event);
      clearHighlight();
      if (target) {
        target.el.classList.add(HIGHLIGHT);
        return null;
      }
      return multiColumnDropCursor.hooks.computeDropPosition?.(ctx) ?? ctx.defaultPosition;
    },
  },
};

/** Trascinare un blocco sulla riga di un toggle lo sposta tra i figli del toggle (e lo apre). */
export const toggleDropExtension = createExtension(({ editor }) => ({
  key: "nclone-toggle-drop",
  prosemirrorPlugins: [
    new Plugin({
      props: {
        handleDOMEvents: {
          dragleave: () => { clearHighlight(); return false; },
          dragend: () => { clearHighlight(); return false; },
        },
        handleDrop(view, event, slice) {
          clearHighlight();
          const target = toggleUnderPointer(view, event as DragEvent);
          if (!target) return false;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const dragged = fragmentToBlocks<any, any, any>(slice.content);
          if (dragged.length === 0) return false;
          const ids = new Set<string>();
          const collect = (bs: { id: string; children: unknown[] }[]) => bs.forEach((b) => { ids.add(b.id); collect(b.children as never); });
          collect(dragged as never);
          if (ids.has(target.id)) return true; // dentro se stesso: niente
          editor.transact(() => {
            editor.removeBlocks(dragged.map((b) => b.id).filter((id) => editor.getBlock(id)));
            const toggle = editor.getBlock(target.id);
            if (!toggle) return;
            try { window.localStorage.setItem(`toggle-${toggle.id}`, "true"); } catch {}
            if (toggle.children.length > 0) editor.insertBlocks(dragged, toggle.children[toggle.children.length - 1], "after");
            else editor.updateBlock(toggle, { children: dragged } as never);
          });
          event.preventDefault();
          return true;
        },
      },
    }),
  ],
}));
