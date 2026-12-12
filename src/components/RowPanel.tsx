"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { Calendar, Expand, User, X } from "lucide-react";
import Editor from "./Editor";
import { toIds, toNamed } from "@/lib/db-schema";
import { usePages } from "./PagesContext";
import { api, ApiError, DbColumn, propsDiff } from "./types";
import type { PageData } from "./PageView";
import { COMPUTED_TYPES, EXTRA_TYPES, ExtraPropEditor, TYPE_LABEL } from "./db/props";

interface MemberT { id: string; name: string }

const TYPE_ICON: Record<string, string> = {
  text: "≡", number: "#", select: "◯", multiselect: "⧉",
};

function TypeGlyph({ type }: { type: string }) {
  if (type === "date") return <Calendar className="size-3" aria-hidden />;
  if (type === "user") return <User className="size-3" aria-hidden />;
  return <span aria-hidden>{TYPE_ICON[type] || "≡"}</span>;
}

/** Scheda "peek": apre una riga del database come finestra centrata,
 *  con proprietà modificabili, contenuto dell'editor e salvataggio automatico. */
export default function RowPanel({
  rowId,
  onClose,
  onExpand,
  onChanged,
}: {
  rowId: string;
  onClose: () => void;
  onExpand: (id: string) => void;
  onChanged: () => void;
}) {
  const [rawRow, setRow] = useState<PageData | null>(null);
  const [columns, setColumns] = useState<DbColumn[]>([]);
  // valori salvati per ID di colonna → esposti per nome all'interfaccia
  const row = useMemo(() => (rawRow ? { ...rawRow, properties: toNamed(rawRow.properties, columns) } : null), [rawRow, columns]);
  const [members, setMembers] = useState<MemberT[]>([]);
  const { pages } = usePages();
  const [title, setTitle] = useState("");
  const [icon, setIcon] = useState("");
  const [blocks, setBlocks] = useState<PageData["content"]>([]);
  const [savedAt, setSavedAt] = useState<Date | null>(null);

  const versionRef = useRef(1);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  const load = useCallback(async () => {
    const p = await api<PageData>(`/api/pages/${rowId}`);
    setRow(p);
    setTitle(p.title);
    setIcon(p.icon || "");
    setBlocks(p.content);
    versionRef.current = p.version;
    if (p.parentId) {
      try {
        const parent = await api<PageData>(`/api/pages/${p.parentId}`);
        setColumns(parent.databaseSchema || []);
      } catch { /* schema non accessibile */ }
    }
    api<MemberT[]>(`/api/users?workspace_id=${p.workspaceId}`).then(setMembers).catch(() => {});
  }, [rowId]);

  useEffect(() => { load(); }, [load]);

  /** PATCH della riga: le proprietà si inviano come differenza (nessun conflitto con altre modifiche); il contenuto ha il blocco di versione. */
  const patchRow = async (data: Record<string, unknown>) => {
    let body: Record<string, unknown> = data;
    if (data.properties && typeof data.properties === "object") {
      const { properties, ...rest } = data;
      body = { ...rest, propertiesPatch: toIds(propsDiff(row?.properties, properties as Record<string, unknown>), columns) };
    }
    if (body.content !== undefined) body = { ...body, expectedVersion: versionRef.current };
    try {
      const r = await api<{ version: number }>(`/api/pages/${rowId}`, { method: "PATCH", body: JSON.stringify(body) });
      versionRef.current = r.version;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        // la riga è cambiata altrove: si ricarica e si riprova una volta con la versione attuale
        const retry = await api<{ version: number }>(`/api/pages/${rowId}`, {
          method: "PATCH",
          body: JSON.stringify({ ...body, expectedVersion: Number(e.body.currentVersion) }),
        });
        versionRef.current = retry.version;
      } else throw e;
    }
    setSavedAt(new Date());
    if ("title" in data || "icon" in data) onChanged();
    await load();
  };

  const saveContent = (newBlocks: PageData["content"]) => {
    setBlocks(newBlocks);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => patchRow({ content: newBlocks }), 800);
  };

  const setProp = (col: DbColumn, value: unknown) => {
    if (!row) return;
    const props = { ...(row.properties || {}), [col.name]: value };
    patchRow({ properties: props, ...(col.type === "user" && members.find((m) => m.name === value) ? { assigneeId: members.find((m) => m.name === value)!.id } : {}) });
  };

  const propEditor = (col: DbColumn) => {
    const value = row?.properties?.[col.name];
    if (row && EXTRA_TYPES.has(col.type)) {
      return (
        <ExtraPropEditor
          col={col}
          row={row}
          ctx={{ columns, pages, onOpenPage: (id) => onExpand(id) }}
          readOnly={!row.canWrite || COMPUTED_TYPES.has(col.type)}
          onSave={(v) => setProp(col, v)}
        />
      );
    }
    if (col.type === "checkbox") {
      return <input type="checkbox" checked={Boolean(value)} disabled={!row?.canWrite} aria-label={col.name} onChange={(e) => setProp(col, e.target.checked)} className="mt-2" />;
    }
    if (col.type === "select" || col.type === "status") {
      return (
        <select
          value={(value as string) || ""}
          onChange={(e) => setProp(col, e.target.value || null)}
          className="h-8 w-full max-w-56 text-sm outline-none"
        >
          <option value="">Vuoto</option>
          {col.options?.map((o) => <option key={o.label} value={o.label}>{o.label}</option>)}
        </select>
      );
    }
    if (col.type === "multiselect") {
      const selected = Array.isArray(value) ? (value as string[]) : [];
      return (
        <div className="flex flex-wrap gap-1.5">
          {col.options?.map((o) => {
            const on = selected.includes(o.label);
            return (
              <button
                key={o.label}
                onClick={() => setProp(col, on ? selected.filter((s) => s !== o.label) : [...selected, o.label])}
                className={`rounded-full px-2.5 py-1 text-xs transition-colors ${on ? "font-semibold text-white" : "text-app-text3 hover:text-app-accent"}`}
                style={on ? { background: o.color } : { background: "var(--jv-inset)" }}
              >
                {o.label}
              </button>
            );
          })}
        </div>
      );
    }
    if (col.type === "user") {
      return (
        <select
          value={value === undefined || value === null ? "" : String(value)}
          onChange={(e) => setProp(col, e.target.value || null)}
          className="h-8 w-full max-w-56 text-sm outline-none"
        >
          <option value="">Vuoto</option>
          {members.map((m) => <option key={m.id} value={m.name}>{m.name}</option>)}
        </select>
      );
    }
    if (col.type === "date") {
      return (
        <input
          type="date"
          value={(value as string) || ""}
          onChange={(e) => setProp(col, e.target.value || null)}
          className="h-8 text-sm outline-none"
        />
      );
    }
    const textVal = value === null || value === undefined ? "" : String(value);
    return (
      <input
        type={col.type === "number" ? "number" : "text"}
        defaultValue={textVal}
        key={`${col.id}-${textVal}`}
        onBlur={(e) => {
          if (e.target.value !== textVal) {
            const v = col.type === "number" ? (e.target.value === "" ? null : Number(e.target.value)) : e.target.value || null;
            setProp(col, v);
          }
        }}
        className="h-8 w-full max-w-56 text-sm outline-none jv-num"
      />
    );
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center p-4 md:p-8" onClick={onClose}>
      <motion.div
        className="absolute inset-0 bg-[#2f3138]/40"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.18 }}
      />
      <motion.div
        className="neu-panel relative flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden"
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 6 }}
        transition={{ type: "spring", stiffness: 400, damping: 34 }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Scheda della riga"
      >
        {/* Intestazione: il rilievo separa dal corpo */}
        <div
          className="flex shrink-0 items-center justify-end gap-1.5 bg-app-sidebar px-3 py-2"
          style={{ boxShadow: "0 4px 12px -6px rgba(180,184,198,0.8)" }}
        >
          {row && (
            <button
              onClick={() => onExpand(row.id)}
              className="neu-btn flex h-7 items-center gap-1.5 px-2.5 text-xs text-app-text2"
              title="Apri come pagina completa"
            >
              <Expand className="size-3.5" aria-hidden />
              Espandi
            </button>
          )}
          <button
            onClick={onClose}
            className="neu-btn flex size-7 items-center justify-center text-app-text2"
            title="Chiudi (Esc)"
            aria-label="Chiudi"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </div>

        {!row ? (
          <div className="p-10 text-sm text-app-text3">Caricamento…</div>
        ) : (
          <div className="overflow-y-auto px-8 md:px-12 py-6">
            {/* Icona + titolo */}
            <div className="mb-4 flex items-start gap-2">
              <input
                value={icon}
                onChange={(e) => setIcon(e.target.value.slice(0, 4))}
                onBlur={() => { if (icon !== (row.icon || "")) patchRow({ icon }); }}
                placeholder="•"
                disabled={!row.canWrite}
                aria-label="Icona della pagina"
                className="neu-bare w-12 text-3xl text-center outline-none"
              />
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={() => { if (title !== row.title) patchRow({ title }); }}
                disabled={!row.canWrite}
                placeholder="Senza titolo"
                aria-label="Titolo della riga"
                className="neu-bare flex-1 text-2xl font-bold outline-none"
              />
            </div>

            {/* Proprietà */}
            <div className="my-3">
              {columns.map((col) => (
                <div key={col.id} className="group flex items-start gap-3 py-1.5">
                  <div className="flex w-36 shrink-0 items-center justify-end gap-1.5 py-1.5 text-[13px] text-app-text2">
                    <span className="flex size-3 items-center justify-center text-app-text3" title={TYPE_LABEL[col.type]}><TypeGlyph type={col.type} /></span>
                    <span className="truncate">{col.name}</span>
                  </div>
                  <div className="min-w-0 flex-1">{propEditor(col)}</div>
                </div>
              ))}
              {columns.length === 0 && (
                <p className="text-xs text-app-text3">Nessuna proprietà: lo schema del database non è disponibile.</p>
              )}
            </div>

            {/* Contenuto della riga (è una pagina vera) */}
            <div className="mt-4">
              {row.canWrite ? (
                <Editor initialContent={blocks} onChange={saveContent} />
              ) : (
                <Editor initialContent={blocks} readOnly />
              )}
            </div>

            <p className="jv-num mt-6 text-[11px] text-app-text3">
              {savedAt ? `Salvata alle ${savedAt.toLocaleTimeString("it-IT")}` : `Versione v${row.version} · aggiornata ${new Date(row.updatedAt).toLocaleString("it-IT")}`}
            </p>
          </div>
        )}
      </motion.div>
    </div>
  );
}
