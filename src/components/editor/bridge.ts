export interface EditorPageRef {
  id: string;
  title: string;
  icon: string | null;
}

export interface EditorUserRef {
  id: string;
  name: string;
}

export interface EditorBridge {
  workspaceId: string;
  pageId: string;
  navigate: (pageId: string) => void;
  /** Apre i commenti sul blocco indicato (o su quello/la selezione corrente). */
  onComment: (blockId?: string) => void;
  pages: EditorPageRef[];
  users: EditorUserRef[];
  authorName: string;
  updatedAt: string;
  createSubpage: () => Promise<{ id: string; title: string } | null>;
  moveBlocksTo: (blocks: unknown[], targetPageId: string) => Promise<void>;
}

const bridges = new WeakMap<object, EditorBridge>();

export function setEditorBridge(editor: object, bridge: EditorBridge) {
  bridges.set(editor, bridge);
}

export function getEditorBridge(editor: object) {
  return bridges.get(editor);
}
