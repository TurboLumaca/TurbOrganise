"use client";

import "@blocknote/mantine/style.css";
import { it as italianDictionary } from "@blocknote/core/locales";
import { BlockNoteView } from "@blocknote/mantine";
import { FormattingToolbarController, SuggestionMenuController, SideMenuController, useCreateBlockNote } from "@blocknote/react";
import { useEffect, useRef, useState } from "react";
import { ncloneDropCursor, toggleDropExtension } from "./editor/dragDrop";
import { usePages } from "./PagesContext";
import { api, EditorBlockT } from "./types";
import { getEditorBridge, setEditorBridge } from "./editor/bridge";
import { setBlockDrag } from "./editor/dragStore";
import { SideMenuExtension } from "@blocknote/core/extensions";
import { ncloneBehavior } from "./editor/behavior";
import { NcloneFormattingToolbar, NotionSideMenu, useMentionItems, usePageItems, useSlashItems } from "./editor/menus";
import { isMacPlatform } from "./editor/platform";
import { ncloneSchema } from "./editor/schema";
import { registerEditor } from "./editor/registry";
import { useActiveTheme } from "./theme";

// membri per le menzioni @: una richiesta al minuto per workspace, non una a ogni cambio pagina
const usersCache = new Map<string, { at: number; list: Promise<{ id: string; name: string }[]> }>();
function workspaceUsers(workspaceId: string) {
  const hit = usersCache.get(workspaceId);
  if (hit && Date.now() - hit.at < 60_000) return hit.list;
  const list = api<{ id: string; name: string }[]>(`/api/users?workspace_id=${workspaceId}`);
  list.catch(() => usersCache.delete(workspaceId));
  usersCache.set(workspaceId, { at: Date.now(), list });
  return list;
}

let dictionaryCache: ReturnType<typeof buildDictionary> | null = null;
/** Il dizionario si costruisce una volta sola per sessione, non a ogni apertura di pagina. */
function editorDictionary() {
  return (dictionaryCache ??= buildDictionary());
}

function buildDictionary() {
  const mod = isMacPlatform() ? "⌘" : "Ctrl";
  const dict = JSON.parse(JSON.stringify(italianDictionary)) as typeof italianDictionary;
  const walk = (value: unknown): unknown => {
    if (typeof value === "string") {
      return value
        .replace(/Cmd\+/g, `${mod}+`)
        .replace(/⌘/g, mod)
        .replace(/Mod\+/g, `${mod}+`)
        .replace(/Mod-/g, `${mod}+`);
    }
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v)]));
    }
    return value;
  };
  const localized = walk(dict) as typeof italianDictionary & { multi_column?: unknown };
  // Dizionario del pacchetto colonne (le voci del menu «/» per 2–5 colonne sono in menus.tsx)
  localized.multi_column = {
    slash_menu: {
      two_columns: { title: "2 colonne", subtext: "Due colonne affiancate", aliases: ["colonne", "columns"], group: "Blocchi base" },
      three_columns: { title: "3 colonne", subtext: "Tre colonne affiancate", aliases: ["colonne", "columns"], group: "Blocchi base" },
    },
  };
  localized.placeholders.default = "Premi «/» per i comandi";
  localized.placeholders.emptyDocument = "Premi «/» per i comandi";
  localized.placeholders.heading = "Titolo";
  localized.placeholders.bulletListItem = "Elenco puntato";
  localized.placeholders.numberedListItem = "Elenco numerato";
  const menu = localized.slash_menu;
  menu.heading.title = "Titolo 1";
  menu.heading.subtext = "Titolo di primo livello";
  menu.heading_2.title = "Titolo 2";
  menu.heading_2.subtext = "Titolo di sezione";
  menu.heading_3.title = "Titolo 3";
  menu.heading_3.subtext = "Titolo di sottosezione";
  menu.bullet_list.title = "Elenco puntato";
  menu.bullet_list.subtext = "Elenco con punti";
  menu.numbered_list.title = "Elenco numerato";
  menu.numbered_list.subtext = "Elenco con numeri";
  menu.toggle_list.title = "Elenco espandibile";
  menu.toggle_list.subtext = "Elenco che si apre e si chiude";
  menu.quote.title = "Citazione";
  menu.quote.subtext = "Virgolette e spazio, oppure questo comando";
  menu.paragraph.title = "Testo";
  menu.paragraph.subtext = "Paragrafo normale";
  return localized;
}

export default function BlockNoteEditor({
  initialContent,
  onChange,
  readOnly = false,
  workspaceId,
  pageId,
  authorName,
  updatedAt,
  onNavigate,
  onComment,
}: {
  initialContent: EditorBlockT[];
  onChange?: (blocks: EditorBlockT[]) => void;
  readOnly?: boolean;
  workspaceId?: string;
  pageId?: string;
  authorName?: string;
  updatedAt?: string;
  onNavigate?: (query: string) => void;
  onComment?: (target: { blockId: string; quote: string }) => void;
}) {
  const [dictionary] = useState(editorDictionary);
  const initialRef = useRef(initialContent);
  const editor = useCreateBlockNote(
    {
      schema: ncloneSchema,
      initialContent: (initialRef.current.length > 0 ? initialRef.current : [{ type: "paragraph" }]) as never,
      trailingBlock: true,
      dropCursor: ncloneDropCursor,
      dictionary: dictionary as never,
      extensions: [ncloneBehavior(), toggleDropExtension()],
    },
    [],
  );

  const bridgeRef = useRef({
    workspaceId: workspaceId || "",
    pageId: pageId || "",
    authorName: authorName || "",
    updatedAt: updatedAt || "",
    pages: [] as { id: string; title: string; icon: string | null }[],
    users: [] as { id: string; name: string }[],
  });
  bridgeRef.current.workspaceId = workspaceId || "";
  bridgeRef.current.pageId = pageId || "";
  bridgeRef.current.authorName = authorName || "";
  bridgeRef.current.updatedAt = updatedAt || "";

  useEffect(() => (pageId ? registerEditor(pageId, editor) : undefined), [editor, pageId]);

  useEffect(() => {
    setEditorBridge(editor, {
      get workspaceId() { return bridgeRef.current.workspaceId; },
      get pageId() { return bridgeRef.current.pageId; },
      get authorName() { return bridgeRef.current.authorName; },
      get updatedAt() { return bridgeRef.current.updatedAt; },
      get pages() { return bridgeRef.current.pages; },
      get users() { return bridgeRef.current.users; },
      navigate: (id) => onNavigate?.(`?p=${id}`),
      onComment: (blockId?: string) => {
        let quote = "";
        let id = blockId;
        if (!id) {
          try { quote = editor.getSelectedText().trim(); } catch {}
          id = editor.getSelection()?.blocks?.[0]?.id || editor.getTextCursorPosition().block.id;
        }
        onComment?.({ blockId: id, quote: quote.slice(0, 500) });
      },
      createSubpage: async () => {
        if (!bridgeRef.current.workspaceId || !bridgeRef.current.pageId) return null;
        const created = await api<{ id: string }>("/api/pages", {
          method: "POST",
          body: JSON.stringify({
            workspace_id: bridgeRef.current.workspaceId,
            parent_id: bridgeRef.current.pageId,
            title: "Senza titolo",
          }),
        });
        return { id: created.id, title: "Senza titolo" };
      },
      moveBlocksTo: async (blocks, targetPageId) => {
        const incoming = (blocks as EditorBlockT[]).map((block) => ({ ...block, id: undefined }));
        // aggiunta atomica lato server: nessuna lettura-modifica-scrittura sul client
        await api(`/api/pages/${targetPageId}`, {
          method: "PATCH",
          body: JSON.stringify({ contentAppend: incoming }),
        });
        editor.removeBlocks((blocks as { id: string }[]).map((block) => block.id));
      },
    });
  }, [editor, onNavigate, onComment]);

  // menzioni: l'elenco pagine arriva dall'albero condiviso, senza una nuova richiesta a ogni apertura
  const { pages: treePages } = usePages();
  useEffect(() => {
    bridgeRef.current.pages = treePages.filter((page) => page.id !== pageId);
  }, [treePages, pageId]);

  useEffect(() => {
    if (!workspaceId) return;
    let cancelled = false;
    workspaceUsers(workspaceId)
      .then((users) => {
        if (!cancelled) bridgeRef.current.users = users;
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [workspaceId]);

  // Trascinamento di blocchi verso una pagina della barra laterale
  const containerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    const onDragStart = (e: DragEvent) => {
      const t = e.target as Element | null;
      if (!t?.closest?.(".bn-side-menu, .bn-drag-handle, .bn-editor")) return;
      const sel = editor.getSelection();
      const sideBlock = (editor.getExtension(SideMenuExtension) as unknown as { store?: { state?: { block?: { id: string } } } })?.store?.state?.block;
      const ids = sel?.blocks?.length ? sel.blocks.map((b) => b.id) : sideBlock ? [sideBlock.id] : [];
      if (ids.length === 0) return;
      setBlockDrag({
        blockIds: ids,
        moveTo: async (targetPageId) => {
          const blocks = ids.map((id) => editor.getBlock(id)).filter(Boolean);
          if (blocks.length === 0 || targetPageId === bridgeRef.current.pageId) return;
          await getEditorBridge(editor)?.moveBlocksTo(blocks as unknown[], targetPageId);
        },
      });
    };
    const onDragEnd = () => setTimeout(() => setBlockDrag(null), 0);
    document.addEventListener("dragstart", onDragStart, true);
    document.addEventListener("dragend", onDragEnd, true);
    return () => {
      document.removeEventListener("dragstart", onDragStart, true);
      document.removeEventListener("dragend", onDragEnd, true);
    };
  }, [editor]);

  const activeTheme = useActiveTheme();
  const slashItems = useSlashItems(editor);
  const mentionItems = useMentionItems(editor);
  const pageItems = usePageItems(editor);

  return (
    <div ref={containerRef} data-testid="nclone-editor" className="nclone-editor">
      <BlockNoteView
        editor={editor as never}
        theme={activeTheme}
        editable={!readOnly}
        slashMenu={false}
        sideMenu={false}
        formattingToolbar={false}
        onChange={() => onChange?.(editor.document as unknown as EditorBlockT[])}
      >
        <SuggestionMenuController triggerCharacter="/" getItems={slashItems as never} />
        <SuggestionMenuController triggerCharacter="@" getItems={mentionItems as never} />
        <SuggestionMenuController triggerCharacter="[[" getItems={pageItems as never} />
        <SideMenuController sideMenu={NotionSideMenu} />
        <FormattingToolbarController formattingToolbar={NcloneFormattingToolbar} />
      </BlockNoteView>
    </div>
  );
}
