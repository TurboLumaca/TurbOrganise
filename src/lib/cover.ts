import type { CSSProperties } from "react";

export const COVER_GRADIENTS = [
  "linear-gradient(135deg, #7a0f1a 0%, #b4561d 100%)",
  "linear-gradient(135deg, #2f3138 0%, #62646c 100%)",
  "linear-gradient(135deg, #f3d9b1 0%, #e8a87c 100%)",
  "linear-gradient(135deg, #c9d6ff 0%, #e2e2e2 100%)",
  "linear-gradient(135deg, #a8e6cf 0%, #dcedc1 100%)",
  "linear-gradient(135deg, #ffd3e0 0%, #ffe7c7 100%)",
];

/** "grad:N" → gradiente predefinito; altrimenti URL immagine (anche /api/files/…). */
export function coverStyle(cover: string): CSSProperties {
  if (cover.startsWith("grad:")) return { background: COVER_GRADIENTS[Number(cover.slice(5)) % COVER_GRADIENTS.length] };
  return { backgroundImage: `url("${cover.replace(/["\\\n]/g, "")}")`, backgroundSize: "cover", backgroundPosition: "center" };
}
