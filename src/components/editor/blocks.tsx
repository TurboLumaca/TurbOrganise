"use client";

import "katex/dist/katex.min.css";
import katex from "katex";
import { createReactBlockSpec, useCreateBlockNote, useEditorChange } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/mantine";
import { useEffect, useMemo, useRef, useState } from "react";
import { getEditorBridge } from "./bridge";
import { plainText } from "./behavior";
import { useActiveTheme } from "../theme";

/* ---------------------------------------------------------------------------
   Incorporamento (embed): YouTube, Vimeo, Loom, Figma, Google Maps, Spotify,
   CodePen e qualsiasi URL https in un iframe isolato.
--------------------------------------------------------------------------- */
export function embedUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  // solo https, e mai la stessa origine dell'app (con allow-same-origin avrebbe pieni privilegi)
  if (u.protocol !== "https:") return null;
  if (typeof location !== "undefined" && u.origin === location.origin) return null;
  const host = u.hostname.replace(/^www\./, "");
  if (host === "youtube.com" || host === "m.youtube.com") {
    const v = u.searchParams.get("v");
    if (v) return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(v)}`;
    const m = u.pathname.match(/^\/(?:shorts|embed)\/([\w-]+)/);
    if (m) return `https://www.youtube-nocookie.com/embed/${m[1]}`;
  }
  if (host === "youtu.be") return `https://www.youtube-nocookie.com/embed/${u.pathname.slice(1)}`;
  if (host === "vimeo.com") {
    const m = u.pathname.match(/^\/(\d+)/);
    if (m) return `https://player.vimeo.com/video/${m[1]}`;
  }
  if (host === "loom.com") {
    const m = u.pathname.match(/^\/share\/(\w+)/);
    if (m) return `https://www.loom.com/embed/${m[1]}`;
  }
  if (host === "figma.com") return `https://www.figma.com/embed?embed_host=nclone&url=${encodeURIComponent(u.href)}`;
  if (host === "open.spotify.com" && !u.pathname.startsWith("/embed")) return `https://open.spotify.com/embed${u.pathname}`;
  if ((host === "google.com" || host === "maps.google.com") && u.pathname.startsWith("/maps")) {
    if (u.pathname.startsWith("/maps/embed")) return u.href;
    const q = u.pathname.match(/\/place\/([^/]+)/)?.[1] || u.searchParams.get("q") || "";
    return `https://maps.google.com/maps?q=${encodeURIComponent(decodeURIComponent(q))}&output=embed`;
  }
  if (host === "codepen.io") return u.href.replace("/pen/", "/embed/");
  return u.href;
}

function UrlPrompt({ placeholder, onSubmit, testId }: { placeholder: string; onSubmit: (url: string) => void; testId: string }) {
  const [value, setValue] = useState("");
  return (
    <form
      className="nclone-urlprompt"
      contentEditable={false}
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) onSubmit(value.trim());
      }}
    >
      <input
        data-testid={testId}
        value={value}
        placeholder={placeholder}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => e.stopPropagation()}
      />
      <button type="submit">Inserisci</button>
    </form>
  );
}

export const embedBlock = createReactBlockSpec(
  { type: "embed", propSchema: { url: { default: "" }, height: { default: 360 } }, content: "none" },
  {
    toExternalHTML: ({ block }) => <p><a href={block.props.url}>{block.props.url}</a></p>,
    render: ({ block, editor }) => {
      const src = block.props.url ? embedUrl(block.props.url) : null;
      if (!src) {
        return (
          <div className="nclone-embed nclone-embed-empty" contentEditable={false}>
            <span>🔗 Incorpora</span>
            <UrlPrompt
              testId="embed-url"
              placeholder="Incolla un link (YouTube, Vimeo, Figma, Maps…)"
              onSubmit={(url) => editor.updateBlock(block, { props: { url } } as never)}
            />
          </div>
        );
      }
      return (
        <div className="nclone-embed" contentEditable={false}>
          <iframe
            src={src}
            title="Contenuto incorporato"
            style={{ height: Number(block.props.height) || 360 }}
            sandbox="allow-scripts allow-same-origin allow-popups allow-presentation allow-forms"
            allow="fullscreen; picture-in-picture; encrypted-media"
            referrerPolicy="no-referrer"
            loading="lazy"
          />
          <a href={block.props.url} target="_blank" rel="noreferrer noopener" className="nclone-embed-link">
            {block.props.url}
          </a>
        </div>
      );
    },
  },
);

/* ---------------------------------------------------------------------------
   Segnalibro con anteprima (titolo, descrizione, immagine dal server).
--------------------------------------------------------------------------- */
type Preview = { url: string; title: string; description: string; image: string; site: string };

export const bookmarkBlock = createReactBlockSpec(
  {
    type: "bookmark",
    propSchema: {
      url: { default: "" },
      title: { default: "" },
      description: { default: "" },
      image: { default: "" },
      site: { default: "" },
    },
    content: "none",
  },
  {
    toExternalHTML: ({ block }) => (
      <p><a href={block.props.url}>{block.props.title || block.props.url}</a>{block.props.description ? ` — ${block.props.description}` : ""}</p>
    ),
    render: ({ block, editor }) => {
      const [loading, setLoading] = useState(false);
      const p = block.props;
      const load = async (url: string) => {
        setLoading(true);
        let preview: Preview | null = null;
        try {
          const res = await fetch(`/api/link-preview?url=${encodeURIComponent(url)}`);
          if (res.ok) preview = await res.json();
        } catch {}
        setLoading(false);
        let host = url;
        try { host = new URL(url).hostname; } catch {}
        editor.updateBlock(block, {
          props: {
            url,
            title: preview?.title || host,
            description: preview?.description || "",
            image: preview?.image || "",
            site: preview?.site || host,
          },
        } as never);
      };
      if (!p.url) {
        return (
          <div className="nclone-embed nclone-embed-empty" contentEditable={false}>
            <span>🔖 Segnalibro</span>
            {loading ? <span>Caricamento anteprima…</span> : (
              <UrlPrompt testId="bookmark-url" placeholder="Incolla un link" onSubmit={(url) => void load(/^https?:\/\//i.test(url) ? url : `https://${url}`)} />
            )}
          </div>
        );
      }
      return (
        <a className="nclone-bookmark" href={p.url} target="_blank" rel="noreferrer noopener" contentEditable={false} data-testid="bookmark-card">
          <span className="nclone-bookmark-text">
            <span className="nclone-bookmark-title">{p.title || p.url}</span>
            {p.description && <span className="nclone-bookmark-desc">{p.description}</span>}
            <span className="nclone-bookmark-url">{p.site || p.url}</span>
          </span>
          {p.image && /^https?:\/\//.test(p.image) && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={p.image} alt="" referrerPolicy="no-referrer" />
          )}
        </a>
      );
    },
  },
);

/* ---------------------------------------------------------------------------
   Equazione (KaTeX). Clic per modificare il LaTeX.
--------------------------------------------------------------------------- */
export const equationBlock = createReactBlockSpec(
  { type: "equation", propSchema: { latex: { default: "" } }, content: "none" },
  {
    toExternalHTML: ({ block }) => <pre><code className="language-math">{block.props.latex}</code></pre>,
    render: ({ block, editor }) => {
      const [editing, setEditing] = useState(!block.props.latex);
      const [draft, setDraft] = useState(block.props.latex);
      const html = useMemo(() => {
        try {
          return katex.renderToString(block.props.latex || "\\text{Equazione vuota}", { displayMode: true, throwOnError: false });
        } catch {
          return "";
        }
      }, [block.props.latex]);
      const save = () => {
        editor.updateBlock(block, { props: { latex: draft } } as never);
        setEditing(false);
      };
      return (
        <div className="nclone-equation" contentEditable={false} data-testid="equation-block">
          {editing && editor.isEditable ? (
            <div className="nclone-equation-edit">
              <textarea
                data-testid="equation-input"
                autoFocus
                value={draft}
                placeholder="E = mc^2"
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); save(); }
                  if (e.key === "Escape") { setDraft(block.props.latex); setEditing(false); }
                }}
              />
              <button type="button" onClick={save}>Fatto</button>
            </div>
          ) : null}
          <div
            className="nclone-equation-render"
            role="button"
            tabIndex={0}
            onClick={() => { setDraft(block.props.latex); setEditing(true); }}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        </div>
      );
    },
  },
);

/* ---------------------------------------------------------------------------
   Indice (sommario dei titoli della pagina).
--------------------------------------------------------------------------- */
type Heading = { id: string; level: number; text: string };

function collectHeadings(blocks: unknown[], out: Heading[] = []): Heading[] {
  for (const b of blocks as { id: string; type: string; props?: { level?: number }; content?: unknown; children?: unknown[] }[]) {
    if (b.type === "heading") out.push({ id: b.id, level: Number(b.props?.level) || 1, text: plainText(b.content) });
    if (Array.isArray(b.children)) collectHeadings(b.children, out);
  }
  return out;
}

export const tocBlock = createReactBlockSpec(
  { type: "toc", propSchema: {}, content: "none" },
  {
    toExternalHTML: ({ editor }) => (
      <ul>{collectHeadings(editor.document).map((h) => <li key={h.id}>{h.text}</li>)}</ul>
    ),
    render: ({ editor }) => {
      const [headings, setHeadings] = useState<Heading[]>(() => collectHeadings(editor.document));
      useEditorChange(() => setHeadings(collectHeadings(editor.document)), editor);
      return (
        <nav className="nclone-toc" contentEditable={false} data-testid="toc-block">
          {headings.length === 0 ? (
            <span className="nclone-toc-empty">Aggiungi dei titoli per creare l&apos;indice.</span>
          ) : (
            headings.map((h) => (
              <button
                key={h.id}
                type="button"
                style={{ paddingLeft: (h.level - 1) * 16 }}
                onClick={() => {
                  const el = document.querySelector(`[data-id="${h.id}"]`);
                  el?.scrollIntoView({ behavior: "smooth", block: "start" });
                  try { editor.setTextCursorPosition(h.id, "end"); } catch {}
                }}
              >
                {h.text || "Titolo senza testo"}
              </button>
            ))
          )}
        </nav>
      );
    },
  },
);

/* ---------------------------------------------------------------------------
   Pulsante: inserisce blocchi, apre un link o crea una sottopagina.
--------------------------------------------------------------------------- */
const BUTTON_ACTIONS = [
  { id: "insert", label: "Inserisci blocchi sotto" },
  { id: "link", label: "Apri un link" },
  { id: "page", label: "Crea una sottopagina" },
] as const;

export const buttonBlock = createReactBlockSpec(
  {
    type: "nbutton",
    propSchema: {
      label: { default: "Nuovo pulsante" },
      action: { default: "insert" },
      payload: { default: "" },
    },
    content: "none",
  },
  {
    toExternalHTML: ({ block }) => <p>[{block.props.label}]</p>,
    render: ({ block, editor }) => {
      const [open, setOpen] = useState(false);
      const [label, setLabel] = useState(block.props.label);
      const [action, setAction] = useState(block.props.action);
      const [payload, setPayload] = useState(block.props.payload);
      const run = async () => {
        const p = block.props;
        if (p.action === "link") {
          if (/^https?:\/\//i.test(p.payload)) window.open(p.payload, "_blank", "noopener,noreferrer");
          return;
        }
        if (p.action === "page") {
          const bridge = getEditorBridge(editor);
          const created = await bridge?.createSubpage();
          if (created) {
            editor.insertBlocks([{ type: "pageRef", props: { pageId: created.id, title: created.title, icon: "📄" } } as never], block, "after");
          }
          return;
        }
        const lines = (p.payload || "").split("\n").filter((l) => l.trim());
        const blocks = (lines.length ? lines : [""]).map((line) => {
          const m = line.match(/^\[\s?\]\s*(.*)$/);
          if (m) return { type: "checkListItem", content: m[1] };
          const b = line.match(/^[-*]\s+(.*)$/);
          if (b) return { type: "bulletListItem", content: b[1] };
          const h = line.match(/^(#{1,3})\s+(.*)$/);
          if (h) return { type: "heading", props: { level: h[1].length }, content: h[2] };
          return { type: "paragraph", content: line };
        });
        editor.insertBlocks(blocks as never, block, "after");
      };
      return (
        <div className="nclone-nbutton" contentEditable={false}>
          <button type="button" className="nclone-nbutton-main" data-testid="nbutton" onClick={() => void run()}>
            ▶ {block.props.label || "Pulsante"}
          </button>
          {editor.isEditable && (
            <button type="button" className="nclone-nbutton-cfg" title="Configura pulsante" data-testid="nbutton-config" onClick={() => setOpen((v) => !v)}>
              ⚙
            </button>
          )}
          {open && (
            <div className="nclone-nbutton-panel" onKeyDown={(e) => e.stopPropagation()}>
              <label>Nome<input data-testid="nbutton-label" value={label} onChange={(e) => setLabel(e.target.value)} /></label>
              <label>
                Azione
                <select data-testid="nbutton-action" value={action} onChange={(e) => setAction(e.target.value)}>
                  {BUTTON_ACTIONS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                </select>
              </label>
              {action !== "page" && (
                <label>
                  {action === "link" ? "URL" : "Blocchi (uno per riga: «- », «[] », «# » sono riconosciuti)"}
                  <textarea data-testid="nbutton-payload" value={payload} rows={action === "link" ? 1 : 4} onChange={(e) => setPayload(e.target.value)} />
                </label>
              )}
              <button
                type="button"
                data-testid="nbutton-save"
                onClick={() => {
                  editor.updateBlock(block, { props: { label, action, payload } } as never);
                  setOpen(false);
                }}
              >
                Salva
              </button>
            </div>
          )}
        </div>
      );
    },
  },
);

/* ---------------------------------------------------------------------------
   Blocco sincronizzato: il contenuto vive in /api/synced/:id ed è lo stesso
   in ogni pagina in cui il blocco è incollato.
--------------------------------------------------------------------------- */
export const SYNC_CLIPBOARD_KEY = "nclone-synced-clipboard";

function SyncedInner({ syncId, editable }: { syncId: string; editable: boolean }) {
  const [initial, setInitial] = useState<unknown[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/synced/${encodeURIComponent(syncId)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => { if (!cancelled) setInitial(Array.isArray(d.content) ? d.content : []); })
      .catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [syncId]);
  if (error) return <div className="nclone-synced-empty">Blocco sincronizzato non disponibile.</div>;
  if (!initial) return <div className="nclone-synced-empty">Caricamento…</div>;
  return <SyncedEditor syncId={syncId} initial={initial} editable={editable} />;
}

function SyncedEditor({ syncId, initial, editable }: { syncId: string; initial: unknown[]; editable: boolean }) {
  const inner = useCreateBlockNote({ initialContent: initial.length ? (initial as never) : undefined });
  const activeTheme = useActiveTheme();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSaved = useRef(JSON.stringify(initial));
  // Ricarica il contenuto quando un'altra copia lo modifica (al ritorno sulla finestra)
  useEffect(() => {
    const refresh = () => {
      if (document.activeElement && inner.domElement?.contains(document.activeElement)) return;
      fetch(`/api/synced/${encodeURIComponent(syncId)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!d || !Array.isArray(d.content)) return;
          const json = JSON.stringify(d.content);
          if (json === lastSaved.current) return;
          lastSaved.current = json;
          inner.replaceBlocks(inner.document, d.content.length ? d.content : [{ type: "paragraph" }]);
        })
        .catch(() => {});
    };
    window.addEventListener("focus", refresh);
    const iv = setInterval(refresh, 20000);
    return () => { window.removeEventListener("focus", refresh); clearInterval(iv); };
  }, [inner, syncId]);
  return (
    <div onKeyDown={(e) => e.stopPropagation()} onPaste={(e) => e.stopPropagation()} data-testid="synced-inner">
      <BlockNoteView
        editor={inner}
        editable={editable}
        theme={activeTheme}
        sideMenu={false}
        onChange={() => {
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => {
            const json = JSON.stringify(inner.document);
            if (json === lastSaved.current) return;
            lastSaved.current = json;
            void fetch(`/api/synced/${encodeURIComponent(syncId)}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ content: inner.document }),
            });
          }, 600);
        }}
      />
    </div>
  );
}

export const syncedBlock = createReactBlockSpec(
  { type: "synced", propSchema: { syncId: { default: "" } }, content: "none" },
  {
    toExternalHTML: () => <p />,
    render: ({ block, editor }) => {
      const [copied, setCopied] = useState(false);
      if (!block.props.syncId) return <div className="nclone-synced-empty">Blocco sincronizzato vuoto.</div>;
      return (
        <div className="nclone-synced" contentEditable={false} data-testid="synced-block">
          <div className="nclone-synced-bar">
            <span>⟳ Blocco sincronizzato</span>
            <button
              type="button"
              data-testid="synced-copy"
              onClick={() => {
                localStorage.setItem(SYNC_CLIPBOARD_KEY, block.props.syncId);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? "Copiato" : "Copia per sincronizzare"}
            </button>
          </div>
          <SyncedInner syncId={block.props.syncId} editable={editor.isEditable} />
        </div>
      );
    },
  },
);
