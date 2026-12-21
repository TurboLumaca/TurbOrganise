"use client";

/* eslint-disable @typescript-eslint/no-explicit-any -- i tipi generici di BlockNote sono dinamici (blocchi custom) */

import { filterSuggestionItems, insertOrUpdateBlockForSlashMenu, SideMenuExtension, SuggestionMenu } from "@blocknote/core/extensions";
import {
  AddBlockButton,
  BlockColorsItem,
  DragHandleButton,
  FormattingToolbar,
  getFormattingToolbarItems,
  SideMenu,
  getDefaultReactSlashMenuItems,
  useBlockNoteEditor,
  useComponentsContext,
  useExtensionState,
} from "@blocknote/react";
import { useMemo, useState } from "react";
import { insertColumnList } from "@blocknote/xl-multi-column";
import { getEditorBridge } from "./bridge";
import { plainText } from "./behavior";
import { formatShortcut } from "./platform";
import { SYNC_CLIPBOARD_KEY } from "./blocks";
import { createInlineDatabase } from "./DbViewBlock";

const TURN = [
  { type: "paragraph", label: "Testo", props: {} },
  { type: "heading", label: "Titolo 1", props: { level: 1 } },
  { type: "heading", label: "Titolo 2", props: { level: 2 } },
  { type: "heading", label: "Titolo 3", props: { level: 3 } },
  { type: "bulletListItem", label: "Elenco puntato", props: {} },
  { type: "numberedListItem", label: "Elenco numerato", props: {} },
  { type: "checkListItem", label: "Elenco di controllo", props: {} },
  { type: "toggleListItem", label: "Elenco espandibile", props: {} },
  { type: "quote", label: "Citazione", props: {} },
  { type: "callout", label: "Riquadro", props: { icon: "💡" } },
  { type: "codeBlock", label: "Blocco di codice", props: {} },
] as const;

function cloneBlock(block: { id?: string; children?: unknown[] }) {
  const copy: Record<string, unknown> = { ...block, id: undefined };
  if (Array.isArray(block.children)) {
    copy.children = block.children.map((child) => cloneBlock(child as { id?: string; children?: unknown[] }));
  }
  return copy;
}

export function NotionSideMenu() {
  return (
    <SideMenu>
      <AddBlockButton />
      <DragHandleButton>
        <BlockActions />
      </DragHandleButton>
    </SideMenu>
  );
}

function BlockActions() {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();
  const block = useExtensionState(SideMenuExtension, {
    editor,
    selector: (state) => state?.block,
  });
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);
  const q = query.trim().toLowerCase();
  const show = (label: string) => !q || label.toLowerCase().includes(q);

  const selected = () => {
    if (!block) return [];
    const sel = editor.getSelection()?.blocks;
    if (sel && sel.some((b) => b.id === block.id)) return sel;
    return [block];
  };

  const words = useMemo(() => {
    const text = plainText(block);
    const chars = text.length;
    const count = text.trim() ? text.trim().split(/\s+/).length : 0;
    return { chars, count };
  }, [block]);

  if (!block) return null;
  const bridge = getEditorBridge(editor);
  const when = bridge?.updatedAt
    ? new Date(bridge.updatedAt).toLocaleString("it-IT", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })
    : "";

  return (
    <>
      <div className="nclone-block-menu-search-wrap">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cerca azioni..."
          aria-label="Cerca azioni"
          className="nclone-block-menu-search"
          onKeyDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
        />
      </div>
      {show("Trasforma") && (
        <Components.Generic.Menu.Root position="right" sub portalElement={null}>
          <Components.Generic.Menu.Trigger sub>
            <Components.Generic.Menu.Item className="bn-menu-item" subTrigger>
              Trasforma in
            </Components.Generic.Menu.Item>
          </Components.Generic.Menu.Trigger>
          <Components.Generic.Menu.Dropdown sub className="bn-menu-dropdown">
            {TURN.map((item) => (
              <Components.Generic.Menu.Item
                key={item.label}
                className="bn-menu-item"
                onClick={() => {
                  for (const target of selected()) {
                    editor.updateBlock(target.id, { type: item.type as never, props: item.props as never });
                  }
                }}
              >
                {item.label}
              </Components.Generic.Menu.Item>
            ))}
          </Components.Generic.Menu.Dropdown>
        </Components.Generic.Menu.Root>
      )}
      {show("Colore") && <BlockColorsItem>Colore</BlockColorsItem>}
      {show("Copia link") && (
        <Components.Generic.Menu.Item
          className="bn-menu-item"
          onClick={() => {
            const url = `${location.origin}${location.pathname}${location.search}#${block.id}`;
            void navigator.clipboard?.writeText(url);
            setCopied(true);
          }}
        >
          {copied ? "Link copiato" : "Copia link al blocco"}
          <span className="nclone-kbd">{formatShortcut("Mod-Alt-L")}</span>
        </Components.Generic.Menu.Item>
      )}
      {show("Duplica") && (
        <Components.Generic.Menu.Item
          className="bn-menu-item"
          onClick={() => {
            const blocks = selected();
            editor.insertBlocks(blocks.map((b) => cloneBlock(b)), blocks[blocks.length - 1].id, "after");
          }}
        >
          Duplica
          <span className="nclone-kbd">{formatShortcut("Mod-D")}</span>
        </Components.Generic.Menu.Item>
      )}
      {show("Sposta") && bridge && bridge.pages.length > 0 && (
        <Components.Generic.Menu.Root position="right" sub portalElement={null}>
          <Components.Generic.Menu.Trigger sub>
            <Components.Generic.Menu.Item className="bn-menu-item" subTrigger>
              Sposta in
            </Components.Generic.Menu.Item>
          </Components.Generic.Menu.Trigger>
          <Components.Generic.Menu.Dropdown sub className="bn-menu-dropdown">
            {bridge.pages.slice(0, 12).map((page) => (
              <Components.Generic.Menu.Item
                key={page.id}
                className="bn-menu-item"
                onClick={() => {
                  void bridge.moveBlocksTo(selected(), page.id);
                }}
              >
                {page.icon || "📄"} {page.title || "Senza titolo"}
              </Components.Generic.Menu.Item>
            ))}
          </Components.Generic.Menu.Dropdown>
        </Components.Generic.Menu.Root>
      )}
      {show("Elimina") && (
        <Components.Generic.Menu.Item
          className="bn-menu-item"
          onClick={() => editor.removeBlocks(selected().map((b) => b.id))}
        >
          Elimina
        </Components.Generic.Menu.Item>
      )}
      {show("Commenta") && (
        <Components.Generic.Menu.Item
          className="bn-menu-item"
          onClick={() => bridge?.onComment(block.id)}
        >
          Commenta
          <span className="nclone-kbd">{formatShortcut("Mod-Shift-M")}</span>
        </Components.Generic.Menu.Item>
      )}
      <Components.Generic.Menu.Divider />
      <p className="nclone-block-menu-foot">
        Ultima modifica: {bridge?.authorName || "tu"}{when ? `, ${when}` : ""} · {words.count} parole, {words.chars} caratteri
      </p>
    </>
  );
}

export function useSlashItems(editor: ReturnType<typeof useBlockNoteEditor<any, any, any>>) {
  return async (query: string) => {
    const defaults = getDefaultReactSlashMenuItems(editor).map((item) => ({
      ...item,
      badge: formatShortcut(item.badge),
    }));
    const extras = [
      {
        title: "Riquadro",
        subtext: "Testo con icona e sfondo",
        aliases: ["callout", "riquadro", "nota", "avviso"],
        group: "Blocchi base",
        onItemClick: () => {
          insertOrUpdateBlockForSlashMenu(editor, { type: "callout", props: { icon: "💡", backgroundColor: "yellow" } } as never);
        },
      },
      {
        title: "Pagina",
        subtext: "Crea una sottopagina",
        aliases: ["pagina", "page", "subpage", "sottopagina"],
        group: "Blocchi base",
        onItemClick: () => {
          const bridge = getEditorBridge(editor);
          void bridge?.createSubpage().then((created) => {
            if (!created) return;
            insertOrUpdateBlockForSlashMenu(editor, {
              type: "pageRef",
              props: { pageId: created.id, title: created.title, icon: "📄" },
            } as never);
          });
        },
      },
      {
        title: "Vista collegata di database",
        subtext: "Mostra qui un database che esiste già, con una sua vista",
        aliases: ["vista collegata", "linked view", "database collegato", "linked database", "vista database"],
        group: "Avanzati",
        onItemClick: () => {
          insertOrUpdateBlockForSlashMenu(editor, { type: "dbView", props: { databaseId: "", viewId: "", title: "" } } as never);
        },
      },
      {
        title: "Database in linea",
        subtext: "Crea un nuovo database dentro questa pagina",
        aliases: ["database", "tabella database", "inline database", "database in linea"],
        group: "Avanzati",
        onItemClick: () => {
          const bridge = getEditorBridge(editor);
          if (!bridge?.workspaceId || !bridge.pageId) return;
          void createInlineDatabase(bridge.workspaceId, bridge.pageId).then((created) => {
            insertOrUpdateBlockForSlashMenu(editor, { type: "dbView", props: { databaseId: created.id, viewId: "", title: "Nuovo database" } } as never);
          });
        },
      },
      {
        title: "Link a pagina",
        subtext: "Collegamento a una pagina esistente",
        aliases: ["link", "collegamento", "pagina esistente"],
        group: "Blocchi base",
        onItemClick: () => {
          editor.getExtension(SuggestionMenu)?.openSuggestionMenu("[[", { deleteTriggerCharacter: true });
        },
      },
      {
        title: "Incorpora",
        subtext: "Video, mappe, Figma e altri siti",
        aliases: ["embed", "incorpora", "iframe", "youtube", "video", "mappa"],
        group: "Media",
        onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "embed", props: { url: "" } } as never),
      },
      {
        title: "Segnalibro",
        subtext: "Link con anteprima",
        aliases: ["bookmark", "segnalibro", "link anteprima"],
        group: "Media",
        onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "bookmark", props: { url: "" } } as never),
      },
      {
        title: "Equazione",
        subtext: "Formula matematica in LaTeX",
        aliases: ["equazione", "equation", "latex", "math", "formula"],
        group: "Avanzati",
        onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "equation", props: { latex: "" } } as never),
      },
      {
        title: "Indice",
        subtext: "Sommario dei titoli della pagina",
        aliases: ["indice", "sommario", "toc", "table of contents"],
        group: "Avanzati",
        onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "toc", props: {} } as never),
      },
      {
        title: "Pulsante",
        subtext: "Inserisce blocchi, apre un link o crea una pagina",
        aliases: ["pulsante", "button", "bottone"],
        group: "Avanzati",
        onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "nbutton", props: { label: "Nuovo pulsante", action: "insert", payload: "[] Da fare" } } as never),
      },
      {
        title: "Blocco sincronizzato",
        subtext: "Contenuto identico in più pagine",
        aliases: ["sincronizzato", "synced", "sync"],
        group: "Avanzati",
        onItemClick: () => {
          const bridge = getEditorBridge(editor);
          if (!bridge) return;
          const current = editor.getTextCursorPosition().block;
          void fetch("/api/synced", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ workspaceId: bridge.workspaceId, content: [] }),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (!d?.id) return;
              editor.updateBlock(current, { type: "synced", props: { syncId: d.id } } as never);
            });
        },
      },
      ...(typeof localStorage !== "undefined" && localStorage.getItem(SYNC_CLIPBOARD_KEY)
        ? [{
            title: "Incolla blocco sincronizzato",
            subtext: "L'ultimo blocco sincronizzato copiato",
            aliases: ["incolla sincronizzato", "sincronizzato", "synced", "paste"],
            group: "Avanzati",
            onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "synced", props: { syncId: localStorage.getItem(SYNC_CLIPBOARD_KEY) || "" } } as never),
          }]
        : []),
      ...[2, 3, 4, 5].map((n) => ({
        title: `${n} colonne`,
        subtext: `${n} colonne affiancate`,
        aliases: ["colonne", "columns", `${n} colonne`, `${n}col`],
        group: "Blocchi base",
        onItemClick: () => insertColumnList(editor, n),
      })),
    ];
    return filterSuggestionItems([...defaults, ...extras] as never, query);
  };
}

export function useMentionItems(editor: ReturnType<typeof useBlockNoteEditor<any, any, any>>) {
  return async (query: string) => {
    const users = getEditorBridge(editor)?.users || [];
    const items = users.map((user) => ({
      title: user.name,
      subtext: "Menzione",
      aliases: [user.name, "persona", "utente"],
      group: "Persone",
      onItemClick: () => {
        editor.insertInlineContent([
          { type: "mention", props: { userId: user.id, user: user.name } } as never,
          " ",
        ]);
      },
    }));
    return filterSuggestionItems(items as never, query);
  };
}

export function usePageItems(editor: ReturnType<typeof useBlockNoteEditor<any, any, any>>) {
  return async (query: string) => {
    const pages = getEditorBridge(editor)?.pages || [];
    const items = pages.map((page) => ({
      title: page.title || "Senza titolo",
      subtext: "Pagina",
      aliases: [page.title, "pagina"],
      group: "Pagine",
      onItemClick: () => {
        editor.insertInlineContent([
          { type: "pageLink", props: { pageId: page.id, title: page.title || "Senza titolo" } } as never,
          " ",
        ]);
      },
    }));
    return filterSuggestionItems(items as never, query);
  };
}

/** Barra di formattazione con il pulsante «Commenta» sulla selezione. */
export function NcloneFormattingToolbar() {
  const editor = useBlockNoteEditor<any, any, any>();
  const Components = useComponentsContext()!;
  return (
    <FormattingToolbar>
      {getFormattingToolbarItems()}
      <Components.FormattingToolbar.Button
        className="bn-button"
        mainTooltip="Commenta"
        secondaryTooltip={formatShortcut("Mod-Shift-M")}
        label="Commenta"
        data-testid="toolbar-comment"
        onClick={() => getEditorBridge(editor)?.onComment()}
      >
        💬 Commenta
      </Components.FormattingToolbar.Button>
    </FormattingToolbar>
  );
}
