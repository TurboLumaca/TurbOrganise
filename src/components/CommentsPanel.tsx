"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "./types";

export interface CommentT {
  id: string;
  body: string;
  createdAt: string;
  blockId?: string | null;
  quote?: string | null;
  parentId?: string | null;
  resolved?: boolean;
  user: { id: string; name: string };
}

export type CommentTarget = { blockId: string; quote: string } | null;

/**
 * Evidenzia nell'editor i blocchi con thread aperti. Si usa un foglio di stile generato
 * (non attributi sul DOM, che ProseMirror riscriverebbe).
 */
function markBlocks(threads: CommentT[]) {
  const ids = [...new Set(threads.filter((t) => t.blockId && !t.resolved).map((t) => t.blockId!))];
  let el = document.getElementById("nclone-comment-marks");
  if (!ids.length) { el?.remove(); return; }
  if (!el) {
    el = document.createElement("style");
    el.id = "nclone-comment-marks";
    document.head.appendChild(el);
  }
  const sel = ids.map((id) => `.nclone-editor .bn-block-outer[data-id="${CSS.escape(id)}"] > .bn-block > .bn-block-content`).join(",\n");
  el.textContent = `${sel} { background: rgba(255, 212, 0, 0.14); border-bottom: 2px solid rgba(255, 196, 0, 0.6); border-radius: 3px; }`;
}

export function focusBlock(blockId: string) {
  const el = document.querySelector(`.nclone-editor .bn-block-outer[data-id="${CSS.escape(blockId)}"]`);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  const content = el.querySelector(".bn-block-content") as HTMLElement | null;
  content?.animate([{ background: "rgba(255, 196, 0, 0.4)" }, { background: "transparent" }], { duration: 1600 });
}

export default function CommentsPanel({
  pageId, meId, target, onClearTarget, onCount,
}: {
  pageId: string;
  meId?: string;
  target: CommentTarget;
  onClearTarget: () => void;
  onCount?: (open: number) => void;
}) {
  const [comments, setComments] = useState<CommentT[]>([]);
  const [draft, setDraft] = useState("");
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [showResolved, setShowResolved] = useState(false);
  const [me, setMe] = useState(meId);
  useEffect(() => {
    if (meId) return;
    fetch("/api/auth").then((r) => r.json()).then((d) => setMe(d?.user?.id)).catch(() => {});
  }, [meId]);

  const load = useCallback(async () => {
    const list = await api<CommentT[]>(`/api/pages/${pageId}/comments`).catch(() => [] as CommentT[]);
    setComments(list);
  }, [pageId]);
  useEffect(() => { void load(); }, [load]);

  const threads = comments.filter((c) => !c.parentId).sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
  const repliesOf = (id: string) => comments.filter((c) => c.parentId === id).sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));

  useEffect(() => {
    markBlocks(threads);
    onCount?.(threads.filter((t) => !t.resolved).length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comments]);
  useEffect(() => () => markBlocks([]), []);

  const post = async (body: string, extra: Record<string, unknown>) => {
    if (!body.trim()) return;
    await api(`/api/pages/${pageId}/comments`, { method: "POST", body: JSON.stringify({ body, ...extra }) });
    await load();
  };
  const patch = async (commentId: string, data: Record<string, unknown>) => {
    await api(`/api/pages/${pageId}/comments`, { method: "PATCH", body: JSON.stringify({ commentId, ...data }) });
    await load();
  };
  const remove = async (commentId: string) => {
    await fetch(`/api/pages/${pageId}/comments?commentId=${encodeURIComponent(commentId)}`, { method: "DELETE" });
    await load();
  };

  const visible = threads.filter((t) => showResolved || !t.resolved);
  const resolvedCount = threads.filter((t) => t.resolved).length;

  return (
    <div className="space-y-3" data-testid="comments-panel">
      {target && (
        <div className="rounded-lg bg-app-hover p-2 text-xs text-app-text2" data-testid="comment-target">
          <div className="flex items-center justify-between">
            <span>{target.quote ? "Commento sulla selezione" : "Commento sul blocco"}</span>
            <button type="button" className="underline" onClick={onClearTarget}>Commento sulla pagina</button>
          </div>
          {target.quote && <p className="mt-1 border-l-2 border-app-accent pl-2 italic">«{target.quote}»</p>}
        </div>
      )}
      <textarea
        value={draft}
        autoFocus={!!target}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="Scrivi un commento, usa @nome per menzionare una persona"
        aria-label="Nuovo commento"
        data-testid="comment-input"
        className="h-20 w-full resize-none p-2.5 text-sm outline-none"
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void post(draft, target || {}).then(() => { setDraft(""); onClearTarget(); });
          }
        }}
      />
      <button
        data-testid="comment-submit"
        onClick={() => void post(draft, target || {}).then(() => { setDraft(""); onClearTarget(); })}
        className="neu-btn jv-btn-primary w-full py-2 text-xs"
      >
        Pubblica commento
      </button>

      {resolvedCount > 0 && (
        <label className="flex items-center gap-2 text-xs text-app-text3">
          <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} data-testid="show-resolved" />
          Mostra risolti ({resolvedCount})
        </label>
      )}

      {visible.map((t) => {
        const notif = t.body.startsWith("🔔");
        return (
          <div
            key={t.id}
            data-testid="comment-thread"
            className={`neu-msg p-2.5 text-sm ${t.resolved ? "opacity-60" : ""}`}
            style={notif ? { background: "var(--jv-inset)", boxShadow: "var(--neu-sink-sm)" } : undefined}
          >
            {t.blockId && (
              <button type="button" className="mb-1 block w-full truncate text-left text-[11px] text-app-accent hover:underline" onClick={() => focusBlock(t.blockId!)}>
                {t.quote ? `«${t.quote}»` : "↳ Vai al blocco"}
              </button>
            )}
            <CommentLine c={t} meId={me} onDelete={() => void remove(t.id)} />
            {repliesOf(t.id).map((r) => (
              <div key={r.id} className="ml-3 mt-2 border-l-2 border-app-border pl-2" data-testid="comment-reply">
                <CommentLine c={r} meId={me} onDelete={() => void remove(r.id)} />
              </div>
            ))}
            {!notif && (
              <div className="mt-2 flex items-center gap-1.5">
                <input
                  value={replies[t.id] || ""}
                  onChange={(e) => setReplies((p) => ({ ...p, [t.id]: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void post(replies[t.id] || "", { parentId: t.id }).then(() => setReplies((p) => ({ ...p, [t.id]: "" })));
                    }
                  }}
                  placeholder="Rispondi…"
                  aria-label="Rispondi"
                  data-testid="comment-reply-input"
                  className="min-w-0 flex-1 rounded px-2 py-1 text-xs outline-none"
                />
                <button
                  type="button"
                  data-testid="comment-resolve"
                  className="neu-btn px-2 py-1 text-[11px] text-app-text2"
                  onClick={() => void patch(t.id, { resolved: !t.resolved })}
                >
                  {t.resolved ? "Riapri" : "Risolvi"}
                </button>
              </div>
            )}
          </div>
        );
      })}
      {threads.length === 0 && (
        <p className="text-xs leading-relaxed text-app-text3">
          Nessun commento. Seleziona del testo e premi «Commenta», oppure usa il menu del blocco.
        </p>
      )}
    </div>
  );
}

function CommentLine({ c, meId, onDelete }: { c: CommentT; meId?: string; onDelete: () => void }) {
  return (
    <div className="group">
      <p className="jv-num mb-1 flex items-center gap-1 text-[11px] text-app-text3">
        <span className="flex-1">{c.user.name}, {new Date(c.createdAt).toLocaleString("it-IT")}</span>
        {meId === c.user.id && (
          <button type="button" className="opacity-0 hover:text-app-accent group-hover:opacity-100" onClick={onDelete} aria-label="Elimina commento">
            Elimina
          </button>
        )}
      </p>
      <p className="whitespace-pre-wrap leading-relaxed">{c.body}</p>
    </div>
  );
}
