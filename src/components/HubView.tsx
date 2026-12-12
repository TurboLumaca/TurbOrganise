"use client";

import { useEffect, useState } from "react";
import { api, WorkspaceInfo } from "./types";
import { Badge } from "./ui/badge";

interface HubItem {
  id: string;
  title: string;
  icon: string | null;
  workspace: string;
  slug: string;
  isDatabase?: boolean;
  properties?: Record<string, unknown> | null;
  visibility?: string;
  updatedAt: string;
}

const VIS_LABEL: Record<string, string> = {
  PRIVATE: "privata",
  RESTRICTED: "condivisa",
  WORKSPACE: "workspace",
};

/** Vista globale "Le mie Task": aggrega task e pagine da tutti i workspace. */
export default function HubView({ currentWorkspace, onOpenPage }: { currentWorkspace: WorkspaceInfo; onOpenPage: (slug: string, id: string) => void }) {
  const [assigned, setAssigned] = useState<HubItem[]>([]);
  const [created, setCreated] = useState<HubItem[]>([]);

  useEffect(() => {
    api<{ assigned: HubItem[]; created: HubItem[] }>("/api/hub")
      .then((d) => {
        setAssigned(d.assigned || []);
        setCreated(d.created || []);
      })
      .catch(() => {
        setAssigned([]);
        setCreated([]);
      });
  }, []);

  return (
    <div className="mx-auto max-w-4xl px-6 py-8 md:px-16">
      <h1 className="text-2xl font-bold">Le mie Task</h1>
      <p className="mt-1 mb-8 text-sm text-app-text2">
        Task assegnate e pagine create in tutti i workspace a cui hai accesso.
      </p>

      <h2 className="jv-label mb-3 text-xs text-app-text3">Assegnate a te</h2>
      <div className="mb-10 space-y-2">
        {assigned.map((t) => (
          <button
            key={t.id}
            onClick={() => onOpenPage(t.slug, t.id)}
            className="neu-raised flex w-full items-center gap-3 px-4 py-3 text-left hover:text-app-accent"
          >
            <span className="text-[13px]">{t.icon}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{t.title}</span>
              <span className="block text-[11px] text-app-text3">
                {t.workspace}
                {t.properties?.["Stato"] ? `, ${t.properties["Stato"]}` : ""}
                {t.properties?.["Scadenza"] ? `, scadenza ${t.properties["Scadenza"]}` : ""}
              </span>
            </span>
            {t.properties?.["Stato"] ? <Badge accent>{String(t.properties["Stato"])}</Badge> : null}
            <span className="jv-num text-[11px] text-app-text3">{new Date(t.updatedAt).toLocaleDateString("it-IT")}</span>
          </button>
        ))}
        {assigned.length === 0 && (
          <div className="neu-inset p-6 text-sm leading-relaxed text-app-text2">
            Nessuna task assegnata. In un database, imposta una colonna di tipo Utente e scegli te come valore della riga.
          </div>
        )}
      </div>

      <h2 className="jv-label mb-3 text-xs text-app-text3">Pagine che hai creato</h2>
      <div className="space-y-2">
        {created.map((t) => (
          <button
            key={t.id}
            onClick={() => onOpenPage(t.slug, t.id)}
            className="neu-raised flex w-full items-center gap-3 px-4 py-3 text-left hover:text-app-accent"
          >
            <span className="text-[13px]">{t.icon}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{t.title}</span>
              <span className="block text-[11px] text-app-text3">{t.workspace}</span>
            </span>
            <span className="text-[11px] text-app-text3">{VIS_LABEL[t.visibility || "WORKSPACE"]}</span>
          </button>
        ))}
        {created.length === 0 && (
          <div className="neu-inset p-6 text-sm text-app-text2">
            Nessuna pagina creata. Crea la prima dalla barra laterale.
          </div>
        )}
      </div>
    </div>
  );
}
