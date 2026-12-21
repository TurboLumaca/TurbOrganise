"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { toIds, toNamed } from "@/lib/db-schema";
import { api, DbColumn, propsDiff } from "../types";
import { usePages } from "../PagesContext";
import PropCell from "./PropCell";
import { OPTION_COLORS } from "./values";
import PropIcon from "./PropIcon";
import { TYPE_LABEL } from "./props";
import type { RowT } from "./rowTypes";

export interface MemberT { id: string; name: string }

/**
 * Elenco delle proprietà di una riga, come in cima a una pagina di database di Notion:
 * nome con icona a sinistra, valore modificabile sul posto a destra.
 * `row.properties` è per nome (già tradotto dagli id di colonna).
 */
export default function RowProperties({
  row,
  columns,
  members,
  canWrite,
  onSave,
  onOpenPage,
  onAddOption,
}: {
  row: RowT;
  columns: DbColumn[];
  members: MemberT[];
  canWrite: boolean;
  onSave: (properties: Record<string, unknown>, extra?: Record<string, unknown>) => void;
  onOpenPage?: (id: string) => void;
  /** Crea una nuova opzione nella colonna (select, multi-select, stato) del database. */
  onAddOption?: (col: DbColumn, label: string) => Promise<void>;
}) {
  const { pages } = usePages();
  const [showEmpty, setShowEmpty] = useState(true);
  const isEmpty = (c: DbColumn) => {
    if (["formula", "created_time", "created_by", "last_edited", "id"].includes(c.type)) return false;
    const v = row.properties?.[c.name];
    return v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
  };
  const empties = columns.filter(isEmpty).length;
  const shown = showEmpty ? columns : columns.filter((c) => !isEmpty(c));

  if (columns.length === 0) return null;
  return (
    <div className="my-2" data-testid="row-properties">
      {shown.map((col) => (
        <div key={col.id} className="flex min-h-[34px] items-start gap-1" data-prop={col.name}>
          <div className="flex w-40 shrink-0 items-center gap-1.5 rounded-md px-1.5 py-1.5 text-sm text-app-text3" title={TYPE_LABEL[col.type]}>
            <PropIcon type={col.type} />
            <span className="truncate">{col.name}</span>
          </div>
          <div className="min-w-0 flex-1 rounded-md px-2 py-1.5 text-sm hover:bg-[var(--db-hover)] [&_input]:text-left">
            <PropCell
              col={col}
              row={row}
              ctx={{ columns, pages, onOpenPage }}
              members={members}
              readOnly={!canWrite}
              onSave={onSave}
              onAddOption={onAddOption ? (label) => onAddOption(col, label) : undefined}
            />
          </div>
        </div>
      ))}
      {empties > 0 && (
        <button
          type="button"
          onClick={() => setShowEmpty((s) => !s)}
          className="mt-0.5 flex items-center gap-1 rounded-md px-1.5 py-1 text-[13px] text-app-text3 hover:bg-[var(--db-hover)]"
        >
          {showEmpty ? <ChevronDown className="size-3.5" aria-hidden /> : <ChevronRight className="size-3.5" aria-hidden />}
          {showEmpty ? `Nascondi ${empties} ${empties === 1 ? "proprietà vuota" : "proprietà vuote"}` : `${empties} ${empties === 1 ? "proprietà vuota" : "proprietà vuote"}`}
        </button>
      )}
      <div className="db-line mt-3 border-b" />
    </div>
  );
}

/**
 * Proprietà di una riga aperta a pagina intera: carica lo schema del database padre e salva
 * solo le proprietà cambiate (propertiesPatch), senza toccare il contenuto dell'editor.
 */
export function PagePropertiesBlock({
  page,
  onOpenPage,
  onVersion,
}: {
  page: { id: string; parentId: string | null; workspaceId: string; title: string; icon: string | null; properties: Record<string, unknown> | null; canWrite: boolean; createdAt?: string; updatedAt: string; creator?: { name: string } | null };
  onOpenPage?: (id: string) => void;
  /** Nuova versione della pagina dopo il salvataggio (l'editor la usa per il blocco ottimistico). */
  onVersion?: (v: number) => void;
}) {
  const [columns, setColumns] = useState<DbColumn[]>([]);
  const [members, setMembers] = useState<MemberT[]>([]);
  const [raw, setRaw] = useState<Record<string, unknown> | null>(page.properties);
  useEffect(() => { setRaw(page.properties); }, [page.id, page.properties]);

  useEffect(() => {
    if (!page.parentId) return;
    let alive = true;
    api<{ databaseSchema: DbColumn[] | null }>(`/api/pages/${page.parentId}`)
      .then((p) => { if (alive) setColumns(p.databaseSchema || []); })
      .catch(() => {});
    api<MemberT[]>(`/api/users?workspace_id=${page.workspaceId}`).then((m) => { if (alive) setMembers(m); }).catch(() => {});
    return () => { alive = false; };
  }, [page.parentId, page.workspaceId]);

  const row: RowT = useMemo(
    () => ({
      id: page.id,
      parentId: page.parentId || "",
      title: page.title,
      icon: page.icon,
      properties: toNamed(raw, columns),
      updatedAt: page.updatedAt,
      createdAt: page.createdAt,
      creator: page.creator,
    }),
    [page, raw, columns]
  );

  const save = useCallback(
    async (properties: Record<string, unknown>, extra?: Record<string, unknown>) => {
      const patch = toIds(propsDiff(row.properties, properties), columns);
      setRaw((prev) => ({ ...(prev || {}), ...patch }));
      const r = await api<{ version: number }>(`/api/pages/${page.id}`, {
        method: "PATCH",
        body: JSON.stringify({ propertiesPatch: patch, ...(extra || {}) }),
      });
      onVersion?.(r.version);
    },
    [row.properties, columns, page.id, onVersion]
  );

  const addOption = useCallback(
    async (col: DbColumn, label: string) => {
      const options = [...(col.options || []), { label, color: OPTION_COLORS[(col.options || []).length % OPTION_COLORS.length] }];
      const r = await api<{ databaseSchema: DbColumn[] }>(`/api/pages/${page.parentId}/schema`, {
        method: "PATCH",
        body: JSON.stringify({ columnId: col.id, options }),
      });
      setColumns(r.databaseSchema);
    },
    [page.parentId]
  );

  if (!columns.length) return null;
  return <RowProperties row={row} columns={columns} members={members} canWrite={page.canWrite} onSave={(p, e) => void save(p, e)} onOpenPage={onOpenPage} onAddOption={addOption} />;
}
