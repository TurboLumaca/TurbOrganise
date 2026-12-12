"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "./types";
import { ConfirmDialog } from "./dialogs";

interface TrashItem { id: string; title: string; icon: string | null; archivedAt: string }

export default function TrashView({ workspaceId, onChanged }: { workspaceId: string; onChanged: () => void }) {
  const [items, setItems] = useState<TrashItem[]>([]);
  const [msg, setMsg] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<TrashItem | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await api<TrashItem[]>(`/api/trash?workspace_id=${workspaceId}`));
    } catch {
      setItems([]);
    }
  }, [workspaceId]);

  useEffect(() => { load(); }, [load]);

  const restore = async (t: TrashItem) => {
    await api("/api/trash", { method: "POST", body: JSON.stringify({ id: t.id }) });
    await load();
    onChanged();
    setMsg(`"${t.title}" è tornata nelle pagine del workspace.`);
  };

  const destroy = async (t: TrashItem) => {
    setDeleteTarget(null);
    await fetch(`/api/trash?id=${t.id}`, { method: "DELETE" });
    await load();
    onChanged();
    setMsg(`"${t.title}" è stata eliminata definitivamente.`);
  };

  return (
    <div className="mx-auto max-w-3xl px-6 py-8 md:px-16">
      <h1 className="text-2xl font-bold">Cestino</h1>
      <p className="mt-1 mb-8 text-sm text-app-text2">
        Pagine eliminate di questo workspace. Ripristinale oppure elimina per sempre.
      </p>
      {msg && <p className="mb-4 text-xs text-app-text2">{msg}</p>}
      <div className="space-y-2">
        {items.map((t) => (
          <div key={t.id} className="neu-raised flex items-center gap-3 px-4 py-3">
            <span className="text-[13px]">{t.icon}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{t.title}</span>
              <span className="jv-num block text-[11px] text-app-text3">eliminata il {new Date(t.archivedAt).toLocaleString("it-IT")}</span>
            </span>
            <button onClick={() => restore(t)} className="neu-btn px-3 py-1.5 text-xs text-app-text2">
              Ripristina
            </button>
            <button onClick={() => setDeleteTarget(t)} className="neu-btn jv-btn-primary px-3 py-1.5 text-xs">
              Elimina
            </button>
          </div>
        ))}
        {items.length === 0 && (
          <div className="neu-inset p-8 text-center text-sm text-app-text2">
            Il cestino è vuoto. Quando elimini una pagina finisce qui per 30 giorni.
          </div>
        )}
      </div>

      <ConfirmDialog
        open={!!deleteTarget}
        title="Eliminare per sempre?"
        body={`"${deleteTarget?.title}" e le sue sottopagine verranno cancellate dal database. Questa azione non si può annullare.`}
        confirmLabel="Elimina per sempre"
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && destroy(deleteTarget)}
      />
    </div>
  );
}
