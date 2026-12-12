/** Editor attivi per pagina: servono all'esportazione e ai commenti su blocco/selezione. */
type AnyEditor = {
  document: unknown[];
  blocksToMarkdownLossy: (blocks?: unknown[]) => Promise<string> | string;
  blocksToHTMLLossy: (blocks?: unknown[]) => Promise<string> | string;
  getSelection: () => { blocks: { id: string }[] } | undefined;
  getTextCursorPosition: () => { block: { id: string } };
  getSelectedText: () => string;
};

const editors = new Map<string, AnyEditor>();

export function registerEditor(pageId: string, editor: unknown) {
  editors.set(pageId, editor as AnyEditor);
  return () => {
    if (editors.get(pageId) === editor) editors.delete(pageId);
  };
}

export function getPageEditor(pageId: string) {
  return editors.get(pageId) || null;
}
