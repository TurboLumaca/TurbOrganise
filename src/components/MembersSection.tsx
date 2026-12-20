"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "./types";

type Role = "OWNER" | "ADMIN" | "EDITOR" | "VIEWER";
interface Member { id: string; name: string; email: string; role: Role }
interface Invite { id: string; email: string; role: Role; expiresAt: string }
interface Data { myRole: Role; members: Member[]; invitations: Invite[]; maxMembers: number }

export const ROLE_LABEL: Record<string, string> = { OWNER: "Proprietario", ADMIN: "Admin", EDITOR: "Editor", VIEWER: "Lettore" };
const ROLE_HINT: Record<string, string> = {
  ADMIN: "gestisce membri e inviti",
  EDITOR: "legge e modifica le pagine condivise",
  VIEWER: "sola lettura, può commentare",
};

/** Membri del workspace: inviti via email (o link), ruoli, rimozione. */
export default function MembersSection({ workspaceId, userId, onLeft }: { workspaceId: string; userId?: string; onLeft?: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("EDITOR");
  const [msg, setMsg] = useState("");
  const [link, setLink] = useState<{ email: string; url: string; sent: boolean } | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setData(await api<Data>(`/api/workspaces/${workspaceId}/members`));
  }, [workspaceId]);
  useEffect(() => {
    load().catch((e: Error) => setMsg(e.message));
  }, [load]);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setMsg("");
    try {
      await fn();
      if (ok) setMsg(ok);
      await load();
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  const invite = () =>
    run(async () => {
      const r = await api<{ url: string; emailSent: boolean; emailError: string | null; email: string }>(`/api/workspaces/${workspaceId}/invitations`, {
        method: "POST",
        body: JSON.stringify({ email, role }),
      });
      setLink({ email: r.email, url: r.url, sent: r.emailSent });
      setCopied(false);
      setEmail("");
    });

  if (!data) return (
    <section className="neu-panel p-6">
      <h2 className="jv-label mb-1">Membri del workspace</h2>
      <p className="text-xs text-app-text3">{msg || "Caricamento…"}</p>
    </section>
  );

  const manage = data.myRole === "OWNER" || data.myRole === "ADMIN";
  const full = data.members.length + data.invitations.length >= data.maxMembers;
  // ruoli che posso assegnare: l'admin non nomina altri admin
  const assignable: Role[] = data.myRole === "OWNER" ? ["ADMIN", "EDITOR", "VIEWER"] : ["EDITOR", "VIEWER"];
  const canTouch = (m: Member) =>
    manage && m.id !== userId && m.role !== "OWNER" && (data.myRole === "OWNER" || m.role !== "ADMIN");

  return (
    <section className="neu-panel p-6" data-testid="members-section">
      <h2 className="jv-label mb-1">Membri del workspace</h2>
      <p className="mb-4 text-xs text-app-text2">
        Il tuo ruolo: <b className="text-app-text">{ROLE_LABEL[data.myRole]}</b>.{" "}
        {manage ? "Invita persone con un link e scegli cosa possono fare." : "Solo proprietario e admin gestiscono i membri."}{" "}
        <span className="jv-num text-app-text3">{data.members.length + (manage ? data.invitations.length : 0)}/{data.maxMembers} posti usati.</span>
      </p>

      <div className="mb-4 space-y-2">
        {data.members.map((m) => (
          <div key={m.id} className="flex items-center gap-3 text-sm" data-testid="member-row">
            <span className="neu-raised flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-app-accent">
              {m.name[0]?.toUpperCase()}
            </span>
            <span className="min-w-0 flex-1 truncate">
              {m.name}
              {m.id === userId ? " (tu)" : ""} <span className="text-xs text-app-text3">{m.email}</span>
            </span>
            {canTouch(m) ? (
              <>
                <select
                  value={m.role}
                  aria-label={`Ruolo di ${m.name}`}
                  onChange={(e) =>
                    run(() => api(`/api/workspaces/${workspaceId}/members`, { method: "PATCH", body: JSON.stringify({ userId: m.id, role: e.target.value }) }), "Ruolo aggiornato.")
                  }
                  className="h-8 px-2 text-xs outline-none"
                >
                  {assignable.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                </select>
                <button
                  onClick={() => {
                    if (confirm(`Rimuovere ${m.name} dal workspace?`))
                      run(() => api(`/api/workspaces/${workspaceId}/members?user_id=${m.id}`, { method: "DELETE" }), "Membro rimosso.");
                  }}
                  className="text-xs text-app-danger hover:underline"
                >
                  Rimuovi
                </button>
              </>
            ) : (
              <span className="neu-badge">{ROLE_LABEL[m.role]}</span>
            )}
            {m.id === userId && m.role !== "OWNER" && (
              <button
                onClick={() => {
                  if (confirm("Uscire da questo workspace?"))
                    run(async () => {
                      await api(`/api/workspaces/${workspaceId}/members?user_id=${m.id}`, { method: "DELETE" });
                      onLeft?.();
                    });
                }}
                className="text-xs text-app-danger hover:underline"
              >
                Esci
              </button>
            )}
          </div>
        ))}
      </div>

      {manage && data.invitations.length > 0 && (
        <div className="mb-4 space-y-2">
          <p className="jv-label text-xs">Inviti in attesa</p>
          {data.invitations.map((i) => (
            <div key={i.id} className="flex items-center gap-3 text-sm" data-testid="invite-row">
              <span className="min-w-0 flex-1 truncate">
                {i.email}{" "}
                <span className="text-xs text-app-text3">
                  {ROLE_LABEL[i.role]}, scade il {new Date(i.expiresAt).toLocaleDateString("it-IT")}
                </span>
              </span>
              <button
                onClick={() => run(() => api(`/api/workspaces/${workspaceId}/invitations?id=${i.id}`, { method: "DELETE" }), "Invito revocato.")}
                className="text-xs text-app-danger hover:underline"
              >
                Revoca
              </button>
            </div>
          ))}
        </div>
      )}

      {manage && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && email.trim() && invite()}
              placeholder="email@persona.it"
              type="email"
              aria-label="Email della persona da invitare"
              className="h-9 min-w-40 flex-1 text-sm outline-none"
            />
            <select value={role} onChange={(e) => setRole(e.target.value as Role)} aria-label="Ruolo dell'invitato" className="h-9 px-2 text-sm outline-none">
              {assignable.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
            </select>
            <button onClick={invite} disabled={!email.trim() || full} className="neu-btn jv-btn-primary h-9 px-4 text-sm">
              Invita
            </button>
          </div>
          <p className="text-[11px] text-app-text3">
            {full ? `Posti esauriti (massimo ${data.maxMembers} persone): rimuovi qualcuno o revoca un invito.` : `${ROLE_LABEL[role]}: ${ROLE_HINT[role]}.`}
          </p>
        </div>
      )}

      {link && (
        <div className="neu-inset mt-4 space-y-2 p-3" data-testid="invite-link">
          <p className="text-xs" style={{ color: link.sent ? undefined : "var(--app-amber-ink)" }}>
            {link.sent
              ? `Email d'invito inviata a ${link.email}. Puoi anche mandargli questo link:`
              : `Manda questo link a ${link.email}: vale 7 giorni e funziona una sola volta.`}
          </p>
          <div className="flex items-center gap-2">
            <code className="flex-1 break-all rounded px-2 py-1.5 font-mono text-xs" style={{ background: "var(--neu-base)" }}>{link.url}</code>
            <button
              onClick={() => { navigator.clipboard.writeText(link.url); setCopied(true); }}
              className="neu-btn px-3 py-1.5 text-xs text-app-text2"
            >
              {copied ? "Copiato" : "Copia"}
            </button>
          </div>
        </div>
      )}

      {msg && <p className="mt-3 text-xs text-app-text2" role="status">{msg}</p>}
    </section>
  );
}
