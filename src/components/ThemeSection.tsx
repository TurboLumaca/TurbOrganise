"use client";

import { useState } from "react";
import { applyTheme, getThemePref, type ThemePref } from "./theme";

const OPTIONS: { id: ThemePref; label: string }[] = [
  { id: "light", label: "Chiaro" },
  { id: "dark", label: "Scuro" },
  { id: "system", label: "Sistema" },
];

export default function ThemeSection() {
  const [pref, setPref] = useState<ThemePref>(() => (typeof window === "undefined" ? "system" : getThemePref()));
  return (
    <section className="neu-panel p-6">
      <h2 className="jv-label mb-1">Aspetto</h2>
      <p className="mb-4 text-xs text-app-text2">Il tema resta salvato su questo dispositivo. «Sistema» segue le impostazioni del computer.</p>
      <div className="flex gap-2" role="radiogroup" aria-label="Tema">
        {OPTIONS.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={pref === o.id}
            data-testid={`theme-${o.id}`}
            onClick={() => { setPref(o.id); applyTheme(o.id); }}
            className={`neu-btn h-9 px-4 text-sm ${pref === o.id ? "neu-active" : "text-app-text2"}`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </section>
  );
}
