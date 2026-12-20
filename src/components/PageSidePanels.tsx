"use client";

import { useState } from "react";
import { api } from "./types";
import type { PageData } from "./PageView";

export interface VersionT { id: string; versionNumber: number; savedBy: string; createdAt: string }

const VIS_LABEL = {
  PRIVATE: "Privata",
  RESTRICTED: "Condivisa selettivamente",
  WORKSPACE: "Workspace",
} as const;

export function VersionsPanel({ versions, canWrite, onCompare, onRestore }: {
  versions: VersionT[];
  canWrite: boolean;
  onCompare: (id: string) => void;
  onRestore: (id: string) => void;
}) {
  return (
    <div className="space-y-2">
      {versions.map((v) => (
        <div key={v.id} className="neu-raised flex items-center justify-between p-2.5 text-sm">
          <div>
            <p className="jv-num font-semibold">v{v.versionNumber}</p>
            <p className="jv-num text-[11px] text-app-text3">{v.savedBy}, {new Date(v.createdAt).toLocaleString("it-IT")}</p>
          </div>
          <div className="flex gap-1">
            <button onClick={() => onCompare(v.id)} className="neu-btn px-2 py-1.5 text-xs text-app-text2" data-testid="version-compare-btn" title="Confronta con la versione attuale">
              Confronta
            </button>
            {canWrite && (
              <button onClick={() => onRestore(v.id)} className="neu-btn px-2 py-1.5 text-xs text-app-text2">
                Ripristina
              </button>
            )}
          </div>
        </div>
      ))}
      {versions.length === 0 && (
        <p className="text-xs leading-relaxed text-app-text3">Le versioni vengono salvate a ogni modifica del contenuto.</p>
      )}
    </div>

  );
}

export function SharePanel({ page, members, copied, onReload, onTogglePublic, onCopyPublic }: {
  page: PageData;
  members: { id: string; name: string; email: string }[];
  copied: boolean;
  onReload: () => void | Promise<void>;
  onTogglePublic: () => void;
  onCopyPublic: () => void;
}) {
  const pageId = page.id;
  return (
    <div className="space-y-3">
      <p className="text-xs text-app-text2">
        Visibilità attuale: <b className="text-app-text">{VIS_LABEL[page.visibility]}</b>
      </p>
      {page.visibility === "RESTRICTED" && (
        <div className="space-y-2">
          <p className="jv-label text-xs">Utenti invitati</p>
          {page.permissions.map((p) => (
            <div key={p.userId} className="neu-raised flex items-center justify-between p-2 text-sm">
              <span className="truncate">
                {p.name} <span className="text-[10px] text-app-text3">{p.email}</span>
              </span>
              {page.canWrite ? (
                <select
                  value={p.accessLevel}
                  aria-label={`Accesso di ${p.name}`}
                  onChange={async (e) => {
                    await api(`/api/pages/${pageId}/permissions`, { method: "POST", body: JSON.stringify({ email: p.email, accessLevel: e.target.value }) });
                    await onReload();
                  }}
                  className="ml-auto mr-2 p-1 text-[11px] outline-none"
                >
                  <option value="EDITOR">Può modificare</option>
                  <option value="VIEWER">Sola lettura</option>
                </select>
              ) : (
                <span className="text-[10px] text-app-text3">{p.accessLevel === "VIEWER" ? "sola lettura" : "può modificare"}</span>
              )}
              {page.canWrite && (
                <button
                  onClick={async () => { await fetch(`/api/pages/${pageId}/permissions?user_id=${p.userId}`, { method: "DELETE" }); await onReload(); }}
                  className="text-xs text-app-danger hover:underline"
                >
                  Revoca
                </button>
              )}
            </div>
          ))}
          <ShareForm members={members} pageId={pageId} onDone={onReload} canWrite={page.canWrite} shared={new Set(page.permissions.map((x) => x.userId))} />
        </div>
      )}
      {page.visibility === "PRIVATE" && (
        <p className="text-xs leading-relaxed text-app-text2">
          Questa pagina è visibile solo a te. Per condividerla con persone specifiche passa a &quot;Condivisa selettivamente&quot; e invita gli utenti.
        </p>
      )}
      {page.visibility === "WORKSPACE" && (
        <p className="text-xs leading-relaxed text-app-text2">
          Tutti i membri del workspace possono vedere questa pagina.
        </p>
      )}
      <div className="space-y-2 border-t border-app-border pt-3">
        <p className="jv-label text-xs">Link pubblico</p>
        <p className="text-xs leading-relaxed text-app-text2">
          Chiunque abbia il link può leggere la pagina, senza account. Non può modificarla.
        </p>
        {page.canWrite && (
          <button type="button" onClick={onTogglePublic} className="neu-btn w-full py-2 text-xs">
            {page.publicToken ? "Disattiva link pubblico" : "Attiva link pubblico"}
          </button>
        )}
        {page.publicToken && (
          <>
            <input
              readOnly
              value={`${typeof location !== "undefined" ? location.origin : ""}/p/${page.publicToken}`}
              aria-label="Link pubblico"
              className="w-full p-2 text-[11px] outline-none"
              onFocus={(e) => e.currentTarget.select()}
            />
            <button type="button" onClick={onCopyPublic} className="neu-btn jv-btn-primary w-full py-2 text-xs">
              {copied ? "Link copiato" : "Copia link"}
            </button>
          </>
        )}
      </div>
    </div>

  );
}

function ShareForm({ members, pageId, onDone, canWrite, shared }: { members: { id: string; name: string; email: string }[]; pageId: string; onDone: () => void; canWrite: boolean; shared: Set<string> }) {
  const [email, setEmail] = useState("");
  const [level, setLevel] = useState("EDITOR");
  if (!canWrite) return null;
  return (
    <div className="space-y-2 pt-2">
      <label className="jv-label text-xs" htmlFor="share-email">Invita per email</label>
      <select id="share-email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full p-2 text-xs outline-none">
        <option value="">Scegli un membro del workspace</option>
        {members.filter((m) => !shared.has(m.id)).map((m) => <option key={m.id} value={m.email}>{m.name} ({m.email})</option>)}
      </select>
      <p className="text-[10px] leading-relaxed text-app-text3">Per condividere con chi non è nel workspace, invitalo prima da Impostazioni → Membri.</p>
      <select value={level} onChange={(e) => setLevel(e.target.value)} aria-label="Livello di accesso" className="w-full p-2 text-xs outline-none">
        <option value="EDITOR">Editor, può modificare</option>
        <option value="VIEWER">Viewer, sola lettura</option>
      </select>
      <button
        onClick={async () => {
          if (!email) return;
          try {
            await api(`/api/pages/${pageId}/permissions`, { method: "POST", body: JSON.stringify({ email, accessLevel: level }) });
            setEmail("");
            onDone();
          } catch (e) {
            alert((e as Error).message);
          }
        }}
        className="neu-btn jv-btn-primary w-full py-2 text-xs"
      >
        Condividi
      </button>
    </div>
  );
}
