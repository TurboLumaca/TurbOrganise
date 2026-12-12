"use client";

import { useEffect, useState } from "react";
import { api, UserInfo } from "./types";

/** Profilo del proprietario: nome, email, cambio password, uscita. */
export default function ProfileSection() {
  const [user, setUser] = useState<UserInfo | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    api<{ user: UserInfo | null }>("/api/auth").then((d) => {
      if (!d.user) return;
      setUser(d.user);
      setName(d.user.name);
      setEmail(d.user.email);
    }).catch(() => {});
  }, []);

  const save = async () => {
    setMsg("");
    try {
      const body: Record<string, string> = { name, email };
      if (newPassword) Object.assign(body, { currentPassword, newPassword });
      const d = await api<{ user: UserInfo }>("/api/auth", { method: "PATCH", body: JSON.stringify(body) });
      setUser(d.user);
      setCurrentPassword("");
      setNewPassword("");
      setMsg("Profilo salvato.");
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  const logout = async () => {
    await fetch("/api/auth", { method: "DELETE" });
    window.location.assign("/login");
  };

  if (!user) return null;
  const input = "h-9 w-full text-sm outline-none";
  return (
    <section className="neu-panel p-6">
      <h2 className="jv-label mb-1">Il tuo profilo</h2>
      <p className="mb-4 text-xs text-app-text2">Nome ed email sono salvati nel database. La sessione resta attiva 30 giorni.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-app-text2">Nome<input className={input} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="text-xs text-app-text2">Email<input className={input} type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label className="text-xs text-app-text2">Password attuale<input className={input} type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} /></label>
        <label className="text-xs text-app-text2">Nuova password<input className={input} type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} /></label>
      </div>
      <div className="mt-4 flex items-center gap-2">
        <button onClick={save} className="neu-btn jv-btn-primary h-9 px-4 text-sm">Salva profilo</button>
        <button onClick={logout} className="neu-btn h-9 px-4 text-sm text-app-text2">Esci</button>
        {msg && <span className="text-xs text-app-text2">{msg}</span>}
      </div>
    </section>
  );
}
