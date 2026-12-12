"use client";

/**
 * Blocchi dell'editor in corso di trascinamento, per poterli lasciare su una pagina
 * della barra laterale (che sta fuori dall'editor).
 */
type BlockDrag = { blockIds: string[]; moveTo: (pageId: string) => Promise<void> };

let current: BlockDrag | null = null;

export function setBlockDrag(drag: BlockDrag | null) {
  current = drag;
}

export function getBlockDrag() {
  return current;
}

export function isBlockDragEvent(e: { dataTransfer: DataTransfer | null }) {
  return !!current && !!e.dataTransfer && Array.from(e.dataTransfer.types).includes("blocknote/html");
}
