"use client";

import { useState } from "react";
import { Calendar, GanttChart, ChartColumn, Columns3, GalleryHorizontal, List, MoreHorizontal, Plus, Table2 } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";

import type { DbViewDef, ViewType } from "./viewModel";
export type { DbViewDef, ViewType } from "./viewModel";

export const VIEW_TYPES: { key: ViewType; label: string; icon: React.ReactNode }[] = [
  { key: "table", label: "Tabella", icon: <Table2 className="size-3.5" aria-hidden /> },
  { key: "board", label: "Board", icon: <Columns3 className="size-3.5" aria-hidden /> },
  { key: "list", label: "Lista", icon: <List className="size-3.5" aria-hidden /> },
  { key: "gallery", label: "Galleria", icon: <GalleryHorizontal className="size-3.5" aria-hidden /> },
  { key: "calendar", label: "Calendario", icon: <Calendar className="size-3.5" aria-hidden /> },
  { key: "timeline", label: "Timeline", icon: <GanttChart className="size-3.5" aria-hidden /> },
  { key: "chart", label: "Grafico", icon: <ChartColumn className="size-3.5" aria-hidden /> },
];

export const iconFor = (t: ViewType) => VIEW_TYPES.find((v) => v.key === t)?.icon;

export function newViewId() {
  return `v_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

/** Barra delle viste con nome: clic per attivare, menu per rinominare/duplicare/spostare/eliminare, drag per riordinare. */
export default function ViewTabs({
  views,
  activeId,
  canWrite,
  onSelect,
  onAdd,
  onRename,
  onDuplicate,
  onDelete,
  onReorder,
  right,
}: {
  views: DbViewDef[];
  activeId: string;
  canWrite: boolean;
  onSelect: (id: string) => void;
  onAdd: (type: ViewType) => void;
  onRename: (v: DbViewDef) => void;
  onDuplicate: (v: DbViewDef) => void;
  onDelete: (v: DbViewDef) => void;
  onReorder: (orderedIds: string[]) => void;
  /** Strumenti a destra (filtro, ordinamento, ricerca, impostazioni, Nuovo), come la barra di Notion. */
  right?: React.ReactNode;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);

  const move = (id: string, delta: number) => {
    const ids = views.map((v) => v.id);
    const i = ids.indexOf(id);
    const j = i + delta;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    onReorder(ids);
  };

  return (
    <div className="db-line mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 border-b pb-1.5">
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5 max-sm:basis-full" role="tablist" aria-label="Viste del database" data-testid="db-views">
      {views.map((v, i) => {
        const active = v.id === activeId;
        return (
          <div
            key={v.id}
            data-view-type={v.type}
            data-active={active || undefined}
            className={`group/tab flex items-center rounded-md ${active ? "bg-[var(--db-hover)]" : "hover:bg-[var(--db-hover)]"} ${overId === v.id && dragId !== v.id ? "ring-1 ring-app-accent" : ""}`}
            draggable={canWrite}
            onClick={(e) => {
              // tutta la scheda è cliccabile (il menu «…» escluso)
              if ((e.target as Element).closest("[data-view-menu]")) return;
              onSelect(v.id);
            }}
            onDragStart={(e) => { setDragId(v.id); e.dataTransfer.setData("application/x-nclone-view", v.id); e.dataTransfer.effectAllowed = "move"; }}
            onDragOver={(e) => { if (dragId) { e.preventDefault(); setOverId(v.id); } }}
            onDragLeave={() => setOverId(null)}
            onDragEnd={() => { setDragId(null); setOverId(null); }}
            onDrop={(e) => {
              e.preventDefault();
              const from = dragId;
              setDragId(null);
              setOverId(null);
              if (!from || from === v.id) return;
              const ids = views.map((x) => x.id).filter((x) => x !== from);
              ids.splice(ids.indexOf(v.id) + (views.findIndex((x) => x.id === from) < i ? 1 : 0), 0, from);
              onReorder(ids);
            }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`db-tab-${v.name}`}
              onDoubleClick={() => canWrite && onRename(v)}
              className={`flex h-7 items-center gap-1.5 rounded-md max-md:h-9 pl-2 ${canWrite ? "pr-0.5" : "pr-2"} text-sm ${active ? "font-medium text-app-text" : "text-app-text3"}`}
            >
              {iconFor(v.type)}
              <span className="max-w-40 truncate">{v.name}</span>
            </button>
            {canWrite && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  data-view-menu
                  className={`flex h-7 w-5 items-center justify-center rounded text-app-text3 hover:text-app-text max-md:h-9 max-md:w-8 ${active ? "" : "w-0 overflow-hidden opacity-0 group-hover/tab:w-5 group-hover/tab:opacity-100 focus:w-5 focus:opacity-100 max-md:w-8 max-md:opacity-100"}`}
                  aria-label={`Azioni vista ${v.name}`}
                >
                  <MoreHorizontal className="size-3.5" aria-hidden />
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuItem onSelect={() => onRename(v)}>Rinomina</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onDuplicate(v)}>Duplica</DropdownMenuItem>
                  <DropdownMenuItem disabled={i === 0} onSelect={() => move(v.id, -1)}>Sposta a sinistra</DropdownMenuItem>
                  <DropdownMenuItem disabled={i === views.length - 1} onSelect={() => move(v.id, 1)}>Sposta a destra</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem disabled={views.length <= 1} onSelect={() => onDelete(v)}>Elimina vista</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        );
      })}
      {canWrite && (
        <DropdownMenu>
          <DropdownMenuTrigger className="db-tool" aria-label="Aggiungi vista" title="Aggiungi una vista">
            <Plus className="size-4" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {VIEW_TYPES.map((t) => (
              <DropdownMenuItem key={t.key} onSelect={() => onAdd(t.key)}>
                <span className="mr-2 inline-flex">{t.icon}</span>
                {t.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
    {right && <div className="ml-auto flex items-center gap-0.5">{right}</div>}
    </div>
  );
}
