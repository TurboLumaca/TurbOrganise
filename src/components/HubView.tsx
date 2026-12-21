"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Database } from "lucide-react";
import DatabaseView, { type HomeDataT } from "./DatabaseView";
import type { PageData } from "./PageView";
import { api, WorkspaceInfo } from "./types";
import Popover from "./db/Popover";

type Candidate = { id: string; title: string; icon: string | null; workspace: { id: string; name: string; slug: string } };

/**
 * Home personale: i Task di TUTTI i workspace di cui sei membro, in una vista sola (tabella, board,
 * calendario…). I dati restano nei database «Task» dei singoli workspace: qui si leggono e si modificano.
 */
export default function HubView({ currentWorkspace, onOpenPage }: { currentWorkspace?: WorkspaceInfo; onOpenPage: (slug: string, id: string) => void }) {
  const [data, setData] = useState<HomeDataT | null>(null);
  const [error, setError] = useState("");
  const [nonce, setNonce] = useState(0);
  const [picker, setPicker] = useState<HTMLElement | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);

  const load = useCallback(() => {
    api<HomeDataT>("/api/home")
      .then((d) => { setData(d); setError(""); setNonce((n) => n + 1); })
      .catch((e) => setError((e as Error).message));
  }, []);
  useEffect(() => { load(); }, [load]);

  const openPicker = (el: HTMLElement) => {
    setPicker(el);
    void api<Candidate[]>("/api/home?candidates=1").then(setCandidates).catch(() => setCandidates([]));
  };
  const saveSources = async (ids: string[] | null) => {
    await api("/api/home", { method: "PUT", body: JSON.stringify({ sources: ids }) });
    load();
  };
  const toggle = (id: string) => {
    const cur = (data?.sources || []).map((s) => s.id);
    void saveSources(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
  };

  const page: PageData = {
    id: "__home",
    workspaceId: currentWorkspace?.id || "",
    parentId: null,
    title: "Home personale",
    icon: null,
    isDatabase: true,
    databaseSchema: data?.columns || [],
    properties: null,
    content: [],
    visibility: "PRIVATE",
    version: 1,
    updatedAt: "",
    databaseViews: data?.views || [],
    creator: { id: "", name: "" },
    permissions: [],
    canWrite: true,
  };

  return (
    <div className="mx-auto max-w-[1600px] px-6 py-8 md:px-16" data-testid="home-personale">
      <h1 className="text-2xl font-bold">Home personale</h1>
      <div className="mt-1 mb-6 flex flex-wrap items-center gap-2 text-sm text-app-text2">
        <span>I Task di tutti i tuoi workspace, in una vista sola. Ogni riga resta nel suo workspace.</span>
        <button
          type="button"
          className="db-tool"
          data-testid="home-sources"
          onClick={(e) => openPicker(e.currentTarget)}
          title="Scegli i database da mostrare"
        >
          <Database className="size-3.5" aria-hidden />
          {data ? `${data.sources.length} database` : "Database"}
        </button>
      </div>

      {error && <div role="alert" className="neu-inset p-4 text-sm text-app-text2">{error}</div>}

      {data && data.sources.length === 0 && (
        <div className="neu-inset mb-4 p-6 text-sm leading-relaxed text-app-text2">
          Nessun database da mostrare. Crea in ogni workspace un database chiamato «Task», oppure sceglili con il pulsante «Database».
        </div>
      )}

      {data && data.sources.length > 0 && (
        <DatabaseView
          key={nonce}
          page={page}
          home={data}
          onExpandRow={(id, slug) => onOpenPage(slug || currentWorkspace?.slug || "", id)}
          onChanged={() => {}}
          onRefresh={() => {}}
        />
      )}

      <Popover anchor={picker} open={!!picker} onClose={() => setPicker(null)} width={320} label="Database della Home">
        <div className="p-2">
        <p className="px-2 pt-1 pb-2 text-[11px] text-app-text3">
          {data?.configured ? "Database scelti a mano." : "Automatico: i database chiamati «Task»."}
        </p>
        <ul className="max-h-80 overflow-y-auto" data-testid="home-candidates">
          {candidates.map((c) => {
            const on = !!data?.sources.some((s) => s.id === c.id);
            return (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => toggle(c.id)}
                  className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-[var(--db-hover)]"
                  aria-pressed={on}
                >
                  <span className="flex size-4 items-center justify-center">{on && <Check className="size-3.5 text-app-accent" aria-hidden />}</span>
                  <span className="min-w-0 flex-1 truncate">{c.icon} {c.title || "Senza titolo"}</span>
                  <span className="shrink-0 text-[11px] text-app-text3">{c.workspace.name}</span>
                </button>
              </li>
            );
          })}
          {candidates.length === 0 && <li className="px-2 py-1 text-xs text-app-text3">Caricamento…</li>}
        </ul>
        {data?.configured && (
          <button type="button" className="db-tool mt-1 w-full" onClick={() => void saveSources(null)}>
            Torna all&apos;automatico (database «Task»)
          </button>
        )}
        </div>
      </Popover>
    </div>
  );
}
