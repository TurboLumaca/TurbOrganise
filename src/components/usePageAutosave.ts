"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, EditorBlockT } from "./types";
import type { PageData } from "./PageView";

type SaveState = "saved" | "dirty" | "saving" | "error";

/**
 * Salvataggio automatico del contenuto con blocco ottimistico. Su 409 non si sovrascrive mai in automatico:
 * se l'altra modifica era solo un'aggiunta in fondo (per es. da Claude via MCP) le due si uniscono,
 * altrimenti compare un avviso con «Ricarica» o «Sovrascrivi». Gli errori di rete si ritentano.
 */
export function usePageAutosave({ pageId, setPage, setBlocks, setEditorNonce }: {
  pageId: string;
  setPage: React.Dispatch<React.SetStateAction<PageData | null>>;
  setBlocks: (b: EditorBlockT[]) => void;
  setEditorNonce: React.Dispatch<React.SetStateAction<number>>;
}) {
  const [conflictInfo, setConflictInfo] = useState<{ version: number } | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [savedAt, setSavedAt] = useState<Date | null>(null);

  const versionRef = useRef(1);
  const pendingRef = useRef<EditorBlockT[] | null>(null);
  const baseRef = useRef<EditorBlockT[]>([]);
  const retryRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSnap = useRef("");

  /** La pagina è stata (ri)caricata dal server: ripartono versione e base di confronto. */
  const resetTo = useCallback((p: { version: number; content: EditorBlockT[] }) => {
    versionRef.current = p.version;
    lastSnap.current = JSON.stringify(p.content || []);
    baseRef.current = p.content || [];
    pendingRef.current = null;
    setConflictInfo(null);
    setSaveState("saved");
  }, []);

  const save = useCallback(async (newBlocks: EditorBlockT[], opts: { force?: boolean; depth?: number } = {}): Promise<void> => {
    pendingRef.current = newBlocks;
    setSaveState("saving");
    const body: Record<string, unknown> = { content: newBlocks };
    if (opts.force) body.force = true; else body.expectedVersion = versionRef.current;
    try {
      const r = await api<{ version: number; updatedAt: string }>(`/api/pages/${pageId}`, { method: "PATCH", body: JSON.stringify(body) });
      versionRef.current = r.version;
      baseRef.current = newBlocks;
      if (pendingRef.current === newBlocks) pendingRef.current = null;
      retryRef.current = 0;
      setSavedAt(new Date(r.updatedAt));
      setPage((prev) => (prev ? { ...prev, version: r.version, updatedAt: r.updatedAt } : prev));
      setConflictInfo(null);
      setSaveState("saved");
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const cur = ((e.body.current as { content?: EditorBlockT[] } | undefined)?.content || []) as EditorBlockT[];
        const curVersion = Number(e.body.currentVersion) || versionRef.current;
        const base = baseRef.current;
        const onlyAppended = cur.length >= base.length && JSON.stringify(cur.slice(0, base.length)) === JSON.stringify(base);
        if (onlyAppended && (opts.depth ?? 0) < 3) {
          const extra = cur.slice(base.length);
          const merged = [...newBlocks, ...extra];
          versionRef.current = curVersion;
          baseRef.current = cur;
          if (extra.length > 0) {
            // l'editor riparte dal contenuto unito
            lastSnap.current = JSON.stringify(merged);
            setBlocks(merged);
            setEditorNonce((n) => n + 1);
          }
          return save(merged, { depth: (opts.depth ?? 0) + 1 });
        }
        setConflictInfo({ version: curVersion });
        setSaveState("error");
        return;
      }
      // rete o server: si ritenta con attesa crescente, senza mai perdere il testo in memoria
      setSaveState("error");
      const wait = Math.min(30_000, 2000 * 2 ** retryRef.current++);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = setTimeout(() => { if (pendingRef.current) void save(pendingRef.current); }, wait);
    }
  }, [pageId, setPage, setBlocks, setEditorNonce]);

  /**
   * A ogni tasto: nessuna serializzazione e nessun setState del contenuto (PageView non si ridisegna).
   * Il confronto con l'ultimo salvataggio (JSON) avviene una volta sola, allo scadere dell'attesa.
   * Lo stato `blocks` serve solo come contenuto iniziale quando l'editor si rimonta (load/merge lo aggiornano).
   */
  const onEditorChange = (newBlocks: EditorBlockT[]) => {
    pendingRef.current = newBlocks;
    setSaveState((s) => (s === "error" ? s : "dirty"));
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      const snap = JSON.stringify(newBlocks);
      if (snap === lastSnap.current) {
        // tornati al testo già salvato (es. scritto e cancellato): niente richiesta
        if (pendingRef.current === newBlocks) pendingRef.current = null;
        setSaveState((s) => (s === "dirty" ? "saved" : s));
        return;
      }
      lastSnap.current = snap;
      void save(newBlocks);
    }, 800);
  };

  /** Prima di chiudere o cambiare pagina: invia subito le modifiche non ancora salvate. */
  useEffect(() => {
    const flush = () => {
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
      if (!pendingRef.current) return;
      void fetch(`/api/pages/${pageId}`, {
        method: "PATCH",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: pendingRef.current, expectedVersion: versionRef.current }),
      }).catch(() => {});
      pendingRef.current = null;
    };
    const warn = (ev: BeforeUnloadEvent) => {
      if (pendingRef.current) { ev.preventDefault(); ev.returnValue = ""; }
    };
    window.addEventListener("beforeunload", warn);
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("pagehide", flush);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      flush();
    };
  }, [pageId]);


  return { saveState, savedAt, conflictInfo, versionRef, pendingRef, lastSnap, save, onEditorChange, resetTo };
}
