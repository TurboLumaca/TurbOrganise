"use client";

import { useEffect, useState } from "react";

export default function LoginForm({ setup }: { setup: boolean }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (window as unknown as { __ncloneReady?: boolean }).__ncloneReady = true;
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: setup ? "setup" : "login", name, email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Errore ${res.status}`);
      const next = new URLSearchParams(window.location.search).get("next");
      window.location.href = next && /^\/invite\/[\w-]+$/.test(next) ? next : "/";
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const input = "h-10 w-full rounded-lg px-3 text-sm outline-none";
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <form onSubmit={submit} className="neu-panel w-full max-w-sm space-y-4 px-8 py-7">
        <div>
          <h1 className="text-xl font-bold">TurbOrganise</h1>
          <p className="mt-1.5 text-xs leading-relaxed text-app-text2">
            {setup
              ? "Primo avvio: crea il tuo accesso personale. Sarai l'unico proprietario di questo spazio."
              : "Accedi al tuo spazio personale."}
          </p>
        </div>
        {setup && (
          <label className="block text-xs text-app-text2">
            Nome
            <input className={input} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required autoFocus />
          </label>
        )}
        <label className="block text-xs text-app-text2">
          Email
          <input className={input} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required autoFocus={!setup} />
        </label>
        <label className="block text-xs text-app-text2">
          Password
          <input
            className={input}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={setup ? "new-password" : "current-password"}
            minLength={setup ? 8 : undefined}
            required
          />
        </label>
        {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
        <button type="submit" disabled={busy} className="neu-btn jv-btn-primary w-full px-4 py-2 text-sm">
          {busy ? "Attendere…" : setup ? "Crea accesso" : "Accedi"}
        </button>
      </form>
    </div>
  );
}
