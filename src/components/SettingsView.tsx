"use client";

import { useCallback, useEffect, useState } from "react";
import { api, WorkspaceInfo } from "./types";
import { InputDialog } from "./dialogs";
import ProfileSection from "./ProfileSection";
import ThemeSection from "./ThemeSection";

interface TokenT { id: string; name: string; lastUsedAt: string | null; createdAt: string }
interface MemberT { id: string; name: string; email: string; role: string }

export default function SettingsView({ workspace, onRefreshWorkspaces }: { workspace: WorkspaceInfo; onRefreshWorkspaces: () => void }) {
  const [tokens, setTokens] = useState<TokenT[]>([]);
  const [newToken, setNewToken] = useState<{ id: string; name: string; token: string } | null>(null);
  const [members, setMembers] = useState<MemberT[]>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [msg, setMsg] = useState("");
  const [tokenName, setTokenName] = useState("");
  const [origin, setOrigin] = useState("");
  const [newWsOpen, setNewWsOpen] = useState(false);
  useEffect(() => {
    const o = window.location.origin;
    setOrigin(/localhost|127\.0\.0\.1/.test(o) ? "https://turborganisepp.vercel.app" : o);
  }, []);

  const loadTokens = useCallback(async () => {
    setTokens(await api<TokenT[]>("/api/tokens"));
  }, []);
  const loadMembers = useCallback(async () => {
    setMembers(await api<MemberT[]>(`/api/users?workspace_id=${workspace.id}`));
  }, [workspace.id]);

  useEffect(() => {
    loadTokens().catch(() => setTokens([]));
    loadMembers().catch(() => setMembers([]));
  }, [loadTokens, loadMembers]);

  const createToken = async () => {
    const t = await api<{ id: string; name: string; token: string }>("/api/tokens", { method: "POST", body: JSON.stringify({ name: tokenName || "Claude MCP" }) });
    setNewToken(t);
    setTokenName("");
    loadTokens();
  };

  const createWorkspace = async (values: Record<string, string>) => {
    if (!values.name?.trim()) return;
    setNewWsOpen(false);
    await api("/api/workspaces", { method: "POST", body: JSON.stringify({ name: values.name.trim() }) });
    onRefreshWorkspaces();
    setMsg(`Workspace "${values.name.trim()}" creato.`);
  };

  const section = "neu-panel p-6";

  return (
    <div className="mx-auto max-w-3xl space-y-8 px-6 py-8 md:px-16">
      <section>
        <h1 className="text-2xl font-bold">Impostazioni</h1>
        <p className="mt-1 text-sm text-app-text2">
          {workspace.name}, ruolo {workspace.role.toLowerCase()}
        </p>
      </section>

      <ProfileSection />
      <ThemeSection />

      {/* MCP */}
      <section className={section}>
        <h2 className="jv-label mb-1">Server MCP remoto</h2>
        <p className="mb-4 text-xs leading-relaxed text-app-text2">
          Genera un token personale e collega Claude a questo workspace. Il token eredita i tuoi stessi permessi:
          Claude non vede le pagine Private di altri utenti.
        </p>
        <div className="mb-3 flex flex-wrap gap-2">
          <input
            value={tokenName}
            onChange={(e) => setTokenName(e.target.value)}
            placeholder="Nome del token, es. Claude Desktop"
            aria-label="Nome del token"
            className="h-9 flex-1 text-sm outline-none"
          />
          <button onClick={createToken} className="neu-btn jv-btn-primary h-9 px-4 text-sm">
            Genera token
          </button>
        </div>

        {newToken && (
          <div className="neu-inset mb-4 p-3">
            <p className="mb-2 text-xs font-semibold" style={{ color: "var(--app-amber-ink)" }}>
              Copia il token ora: viene mostrato solo una volta.
            </p>
            <div className="flex gap-2 items-center">
              <code className="flex-1 rounded bg-app-base px-2 py-1.5 text-xs break-all font-mono" style={{ background: "var(--neu-base)" }}>
                {newToken.token}
              </code>
              <button
                onClick={() => navigator.clipboard.writeText(newToken.token)}
                className="neu-btn px-3 py-1.5 text-xs text-app-text2"
              >
                Copia
              </button>
            </div>
          </div>
        )}

        <div className="neu-inset space-y-2 p-3 text-xs text-app-text2">
          <p className="font-semibold">Come collegarlo: 1) genera un token qui sopra e copialo; 2) incollalo nell&apos;URL o nel comando qui sotto.</p>
          <p className="font-semibold">Claude.ai (Impostazioni → Connettori → Aggiungi connettore personalizzato)</p>
          <p className="break-all font-mono">
            {origin || ""}/api/mcp?token={newToken ? newToken.token : "<token>"}
          </p>
          <p className="font-semibold">Claude Code</p>
          <p className="break-all font-mono">
            claude mcp add --transport http turborganise {origin || ""}/api/mcp --header &quot;Authorization: Bearer {newToken ? newToken.token : "<token>"}&quot;
          </p>
          <p>
            L&apos;URL con il token è una password: non condividerlo. Per revocarlo usa «Revoca» qui sotto. Funziona solo se NClone è raggiungibile da internet (non da localhost).
          </p>
          <p className="font-mono">
            Strumenti: list_workspaces, search_pages, list_databases, get_page, create_page, append_content, update_page, create_database
          </p>
        </div>

        <div className="mt-4 space-y-2">
          {tokens.map((t) => (
            <div key={t.id} className="neu-raised flex items-center justify-between px-3 py-2 text-sm">
              <div>
                <p className="font-medium">{t.name}</p>
                <p className="jv-num text-[11px] text-app-text3">
                  creato {new Date(t.createdAt).toLocaleDateString("it-IT")}
                  {t.lastUsedAt ? `, ultimo uso ${new Date(t.lastUsedAt).toLocaleString("it-IT")}` : ", mai usato"}
                </p>
              </div>
              <button
                onClick={async () => { await fetch(`/api/tokens?id=${t.id}`, { method: "DELETE" }); loadTokens(); }}
                className="neu-btn px-3 py-1.5 text-xs text-app-text2"
              >
                Revoca
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Membri */}
      <section className={section}>
        <h2 className="jv-label mb-1">Membri del workspace</h2>
        <p className="mb-4 text-xs text-app-text2">Invita utenti già registrati con la loro email.</p>
        <div className="mb-4 space-y-2">
          {members.map((m) => (
            <div key={m.id} className="flex items-center gap-3 text-sm">
              <span className="neu-raised flex size-8 items-center justify-center rounded-full text-xs font-semibold text-app-accent">
                {m.name[0]?.toUpperCase()}
              </span>
              <span className="min-w-0 flex-1 truncate">
                {m.name} <span className="text-xs text-app-text3">{m.email}</span>
              </span>
              <span className="neu-badge jv-num">{m.role}</span>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            placeholder="email@utente.it"
            aria-label="Email della persona da invitare"
            className="h-9 min-w-40 flex-1 text-sm outline-none"
          />
          <button
            onClick={async () => {
              try {
                await api("/api/users", { method: "POST", body: JSON.stringify({ workspace_id: workspace.id, email: inviteEmail }) });
                setInviteEmail("");
                setMsg("Utente invitato al workspace.");
                loadMembers();
              } catch (e) {
                setMsg((e as Error).message);
              }
            }}
            className="neu-btn jv-btn-primary h-9 px-4 text-sm"
          >
            Invita
          </button>
        </div>
      </section>

      {/* Workspace */}
      <section className={section}>
        <h2 className="jv-label mb-1">Workspace</h2>
        <p className="mb-4 text-xs text-app-text2">
          Un account può appartenere a più workspace isolati: pagine, database e membri restano separati.
        </p>
        <button onClick={() => setNewWsOpen(true)} className="neu-btn px-4 py-2 text-sm text-app-text2">
          Crea un workspace
        </button>
      </section>

      {msg && <p className="text-xs text-app-text2">{msg}</p>}

      <InputDialog
        open={newWsOpen}
        title="Nuovo workspace"
        description="Un workspace è isolato: pagine, database e membri sono separati dagli altri."
        fields={[{ key: "name", label: "Nome", placeholder: "Es. Turbo Holding" }]}
        submitLabel="Crea"
        onClose={() => setNewWsOpen(false)}
        onSubmit={createWorkspace}
      />
    </div>
  );
}
