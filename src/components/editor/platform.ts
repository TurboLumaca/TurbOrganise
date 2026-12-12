/** Mac solo se la piattaforma è davvero Apple. Chrome mette "AppleWebKit" anche su Windows e Linux. */
export function isMacPlatform() {
  if (typeof navigator === "undefined") return false;
  const platform = navigator.platform || "";
  const ua = navigator.userAgent || "";
  if (/Win|Linux|Android|CrOS|X11/.test(ua) || /Win|Linux/.test(platform)) return false;
  return /Mac|iPhone|iPad/.test(platform) || /Mac OS X/.test(ua);
}

/** "Mod-Alt-1" o "⌘-Alt-1" → "Ctrl+Alt+1" / "⌘+Alt+1". */
export function formatShortcut(raw: string | undefined) {
  if (!raw) return undefined;
  const mac = isMacPlatform();
  const normalized = raw.replace(/⌘/g, "Mod").replace(/Cmd/g, "Mod").replace(/Ctrl/g, "Mod");
  const parts = normalized.split(/[-+]/).filter(Boolean);
  const mapped = parts.map((part) => {
    if (part === "Mod") return mac ? "⌘" : "Ctrl";
    if (part === "Alt") return "Alt";
    if (part === "Shift") return mac ? "⇧" : "Maiusc";
    return part;
  });
  return mapped.join("+");
}
