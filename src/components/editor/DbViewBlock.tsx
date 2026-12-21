"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { createReactBlockSpec } from "@blocknote/react";
import { Table2 } from "lucide-react";
import { getEditorBridge } from "./bridge";
import { usePages } from "../PagesContext";
import { api } from "../types";
import type { PageData } from "../PageView";
import type { DbViewDef } from "../db/viewModel";

// DatabaseView porta con sé editor, viste e grafici: si carica solo quando la pagina ha una vista collegata
const DatabaseView = dynamic(() => import("../DatabaseView"), {
  ssr: false,
  loading: () => <div className="h-24 animate-pulse rounded-lg bg-app-hover" role="status" aria-label="Caricamento database…" />,
});

type Props = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  block: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  editor: any;
};

/** Nuovo database dentro la pagina (sottopagina database), con la colonna Stato come in Notion. */
export function createInlineDatabase(workspaceId: string, parentId: string) {
  return api<{ id: string }>("/api/pages", {
    method: "POST",
    body: JSON.stringify({
      workspace_id: workspaceId,
      parent_id: parentId,
      is_database: true,
      title: "Nuovo database",
      database_schema: [{
        id: "col_status", name: "Stato", type: "status",
        options: [
          { label: "Da fare", color: "#b4b8c6", group: "todo" },
          { label: "In corso", color: "#b4561d", group: "in_progress" },
          { label: "Fatto", color: "#62646c", group: "done" },
        ],
      }],
    }),
  });
}

/** Scelta del database (blocco appena inserito): esistente oppure nuovo database in linea. */
function Picker({ block, editor }: Props) {
  const { pages } = usePages();
  const bridge = getEditorBridge(editor);
  const dbs = pages.filter((p) => p.isDatabase && p.id !== bridge?.pageId);
  const [busy, setBusy] = useState(false);
  if (!editor.isEditable) return <div className="nclone-synced-empty">Vista di database non configurata.</div>;
  const createInline = async () => {
    if (!bridge?.workspaceId || !bridge.pageId) return;
    setBusy(true);
    try {
      const created = await createInlineDatabase(bridge.workspaceId, bridge.pageId);
      editor.updateBlock(block, { props: { databaseId: created.id, title: "Nuovo database", viewId: "" } });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="nclone-dbview-picker" data-testid="dbview-picker">
      <Table2 className="size-4 text-app-text3" aria-hidden />
      <select
        aria-label="Database da mostrare"
        defaultValue=""
        onChange={(e) => {
          const d = dbs.find((x) => x.id === e.target.value);
          if (d) editor.updateBlock(block, { props: { databaseId: d.id, title: d.title || "Database", viewId: "" } });
        }}
      >
        <option value="" disabled>Scegli un database…</option>
        {dbs.map((d) => <option key={d.id} value={d.id}>{d.icon ? `${d.icon} ` : ""}{d.title || "Senza titolo"}</option>)}
      </select>
      <span className="text-app-text3">oppure</span>
      <button type="button" className="db-tool" disabled={busy} onClick={() => void createInline()} data-testid="dbview-create">
        Nuovo database qui
      </button>
    </div>
  );
}

/** Vista collegata: il database vive altrove (o è una sottopagina), qui se ne mostra una vista. */
function DbViewInner({ block, editor }: Props) {
  const { databaseId, viewId } = block.props as { databaseId: string; viewId: string; title: string };
  const bridge = getEditorBridge(editor);
  const { pages: tree, reload } = usePages();
  const [page, setPage] = useState<PageData | null>(null);
  const [error, setError] = useState("");
  const [nonce, setNonce] = useState(0);

  const load = useCallback(() => {
    api<PageData>(`/api/pages/${databaseId}`)
      .then((p) => {
        if (!p.isDatabase) throw new Error("La pagina collegata non è un database");
        setPage(p);
        setError("");
      })
      .catch((e) => setError((e as Error).message || "Database non disponibile"));
  }, [databaseId]);
  useEffect(() => { load(); }, [load]);

  // database appena creato in linea: la barra laterale lo deve mostrare
  const inTree = tree.some((p) => p.id === databaseId);
  useEffect(() => { if (page && !inTree) reload(); }, [page, inTree, reload]);

  // il titolo salvato nel blocco segue quello del database (serve all'MCP e a chi legge il Markdown)
  useEffect(() => {
    if (page && editor.isEditable && page.title && page.title !== block.props.title) {
      editor.updateBlock(block, { props: { title: page.title } });
    }
  }, [page, editor, block]);

  if (error) return <div className="nclone-synced-empty">Database non disponibile ({error}).</div>;
  if (!page) return <div className="h-24 animate-pulse rounded-lg bg-app-hover" role="status" aria-label="Caricamento database…" />;
  const views = (Array.isArray(page.databaseViews) ? page.databaseViews : []) as DbViewDef[];

  return (
    <>
      <div className="nclone-dbview-head">
        <button type="button" className="nclone-dbview-title" onClick={() => bridge?.navigate(page.id)} title="Apri il database">
          <span aria-hidden>{page.icon || "🗂️"}</span>
          <span>{page.title || "Senza titolo"}</span>
        </button>
        {editor.isEditable && views.length > 0 && (
          <select
            aria-label="Vista mostrata"
            className="nclone-dbview-view"
            value={viewId || ""}
            onChange={(e) => { editor.updateBlock(block, { props: { viewId: e.target.value } }); setNonce((n) => n + 1); }}
          >
            <option value="">Tutte le viste</option>
            {views.map((v) => <option key={v.id} value={v.id}>Solo «{v.name}»</option>)}
          </select>
        )}
      </div>
      <DatabaseView
        key={`${page.id}-${viewId}-${nonce}`}
        page={page}
        lockedViewId={viewId || undefined}
        onExpandRow={(id) => bridge?.navigate(id)}
        onChanged={reload}
        onRefresh={load}
      />
    </>
  );
}

function DbViewBlockView(props: Props) {
  return (
    <div
      className="nclone-dbview"
      contentEditable={false}
      data-testid="dbview-block"
      // i tasti e gli incolla dentro la vista (ricerca, celle, dialoghi) non devono arrivare all'editor della pagina
      onKeyDown={(e) => e.stopPropagation()}
      onPaste={(e) => e.stopPropagation()}
      onDrop={(e) => e.stopPropagation()}
    >
      {props.block.props.databaseId ? <DbViewInner {...props} /> : <Picker {...props} />}
    </div>
  );
}

export const dbViewBlock = createReactBlockSpec(
  {
    type: "dbView",
    propSchema: { databaseId: { default: "" }, viewId: { default: "" }, title: { default: "" } },
    content: "none",
  },
  {
    toExternalHTML: ({ block }) => <p><a href={`?p=${block.props.databaseId}`}>{block.props.title || "Database"}</a></p>,
    render: (props) => <DbViewBlockView {...props} />,
  },
);
