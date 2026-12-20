"use client";

import { useEffect, useState } from "react";

type Info = { workspace: string; email: string; role: string; expiresAt: string; hasAccount: boolean; loggedInAs: string | null };
const ROLE_LABEL: Record<string, string> = { ADMIN: "admin", EDITOR: "editor", VIEWER: "lettore" };

export default function AcceptInvite({ token }: { token: string }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch(`/api/invitations/${encodeURIComponent(token)}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `Errore ${r.status}`);
        setInfo(d);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => {
        (window as unknown as { __ncloneReady?: boolean }).__ncloneReady = true;
      });
  }, [token]);

  const accept = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await fetch(`/api/invitations/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, password }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `Errore ${r.status}`);
      window.location.href = `/w/${d.slug}`;
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const input = "h-10 w-full rounded-lg px-3 text-sm outline-none";
  const loginHref = `/login?next=${encodeURIComponent(`/invite/${token}`)}`;
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="neu-panel w-full max-w-sm space-y-4 px-8 py-7">
        <h1 className="text-xl font-bold">TurbOrganise</h1>
        {!info && !error && <p className="text-xs text-app-text2">Caricamento invito…</p>}
        {!info && error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        {info && (
          <>
            <p className="text-sm leading-relaxed text-app-text2" data-testid="invite-summary">
              Sei stato invitato nel workspace <b className="text-app-text">{info.workspace}</b> come{" "}
              <b className="text-app-text">{ROLE_LABEL[info.role] ?? info.role.toLowerCase()}</b>, con l&apos;email {info.email}.
            </p>
            {info.loggedInAs === info.email ? (
              <button onClick={() => accept()} disabled={busy} className="neu-btn jv-btn-primary w-full px-4 py-2 text-sm">
                {busy ? "Attendere…" : "Accetta invito"}
              </button>
            ) : info.loggedInAs ? (
              <p className="text-xs leading-relaxed text-app-text2">
                Sei connesso come {info.loggedInAs}. Esci e accedi con {info.email} per accettare l&apos;invito.
              </p>
            ) : info.hasAccount ? (
              <a href={loginHref} className="neu-btn jv-btn-primary block w-full px-4 py-2 text-center text-sm">
                Accedi per accettare
              </a>
            ) : (
              <form onSubmit={accept} className="space-y-3">
                <p className="text-xs text-app-text2">Crea il tuo accesso per entrare.</p>
                <label className="block text-xs text-app-text2">
                  Nome
                  <input className={input} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required autoFocus />
                </label>
                <label className="block text-xs text-app-text2">
                  Password
                  <input className={input} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={8} required />
                </label>
                <button type="submit" disabled={busy} className="neu-btn jv-btn-primary w-full px-4 py-2 text-sm">
                  {busy ? "Attendere…" : "Crea account e accetta"}
                </button>
              </form>
            )}
            {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
          </>
        )}
      </div>
    </div>
  );
}
