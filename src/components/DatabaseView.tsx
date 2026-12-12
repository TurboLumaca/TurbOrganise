"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  CollisionDetection,
  DndContext,
  DragEndEvent,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Settings2, ChevronLeft, ChevronRight, Copy, FileText, GripVertical, Plus, Search, Trash2, X } from "lucide-react";
import { usePages } from "./PagesContext";
import { toIds, toNamed } from "@/lib/db-schema";
import { api, DbColumn, propsDiff } from "./types";
import type { PageData } from "./PageView";
import RowPanel from "./RowPanel";
import { InputDialog } from "./dialogs";
import TimelineView from "./db/TimelineView";
import SettingsPanel from "./db/SettingsPanel";
import ViewTabs, { newViewId, VIEW_TYPES, type DbViewDef, type ViewType } from "./db/ViewTabs";
import { COMPUTED_TYPES, displayValue, EXTRA_TYPES, ExtraPropEditor, rawValue, TYPE_LABEL, type PropContext } from "./db/props";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

interface RowT {
  id: string;
  parentId: string;
  title: string;
  icon: string | null;
  properties: Record<string, unknown> | null;
  updatedAt: string;
  createdAt?: string;
  creator?: { name: string } | null;
}


const COLORS = ["#7a0f1a", "#a4525a", "#b4561d", "#62646c", "#b4b8c6", "#8a4a52", "#9a6a30", "#55575e"];

const SPRING = { type: "spring", stiffness: 400, damping: 35 } as const;

export default function DatabaseView({
  page,
  onExpandRow,
  onChanged,
  onRefresh,
}: {
  page: PageData;
  onExpandRow: (id: string) => void;
  onChanged: () => void;
  onRefresh: () => void;
}) {
  // righe come arrivano dal server: valori per ID di colonna; `rows` li espone per nome (come li usa l'interfaccia)
  const [rawRows, setRawRows] = useState<RowT[]>([]);
  const { pages: allPages } = usePages();
  const [columns, setColumns] = useState<DbColumn[]>(page.databaseSchema || []);
  const rows = useMemo(() => rawRows.map((r) => ({ ...r, properties: toNamed(r.properties, columns) })), [rawRows, columns]);
  const [schemaError, setSchemaError] = useState("");
  const [mode, setMode] = useState<ViewType>("table");
  const [members, setMembers] = useState<{ id: string; name: string }[]>([]);
  const [peekId, setPeekId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filterCol, setFilterCol] = useState("");
  const [filterValue, setFilterValue] = useState("");
  const [sort, setSort] = useState<{ name: string; dir: "asc" | "desc" } | null>(null);
  const [hidden, setHidden] = useState<string[]>([]);

  // ------- Viste con nome (salvate nel database: pages.databaseViews) -------
  const [views, setViews] = useState<DbViewDef[]>(() => {
    const saved = Array.isArray(page.databaseViews) ? (page.databaseViews as DbViewDef[]) : [];
    return saved.length ? saved : [{ id: "v_default", name: "Tabella", type: "table" }];
  });
  const [activeViewId, setActiveViewId] = useState<string>(() => {
    try {
      const last = localStorage.getItem(`nclone-view-${page.id}`);
      if (last && views.some((v) => v.id === last)) return last;
    } catch {}
    return views[0].id;
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [renameView, setRenameView] = useState<DbViewDef | null>(null);
  const viewsSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const persistViews = (next: DbViewDef[]) => {
    setViews(next);
    if (!page.canWrite) return;
    if (viewsSaveTimer.current) clearTimeout(viewsSaveTimer.current);
    viewsSaveTimer.current = setTimeout(() => {
      void api(`/api/pages/${page.id}`, { method: "PATCH", body: JSON.stringify({ databaseViews: next }) });
    }, 400);
  };
  const activeView = views.find((v) => v.id === activeViewId) || views[0];
  // attivando una vista ne carica layout, filtro, ordinamento e colonne nascoste
  const loadedViewRef = useRef<string | null>(null);
  useEffect(() => {
    if (loadedViewRef.current === activeView.id) return;
    loadedViewRef.current = activeView.id;
    setMode(activeView.type);
    setFilterCol(activeView.filterCol || "");
    setFilterValue(activeView.filterValue || "");
    setSort(activeView.sort || null);
    setHidden(activeView.hidden || []);
    try { localStorage.setItem(`nclone-view-${page.id}`, activeView.id); } catch {}
  }, [activeView, page.id]);
  // ogni modifica di layout/filtro/ordinamento resta nella vista attiva
  const patchActive = (patch: Partial<DbViewDef>) =>
    persistViews(views.map((x) => (x.id === activeView.id ? { ...x, ...patch } : x)));
  const changeMode = (m: ViewType) => { setMode(m); patchActive({ type: m }); };
  const changeFilterCol = (v: string) => { setFilterCol(v); patchActive({ filterCol: v }); };
  const changeFilterValue = (v: string) => { setFilterValue(v); patchActive({ filterValue: v }); };
  const changeSort = (v: DbViewDef["sort"]) => { setSort(v ?? null); patchActive({ sort: v ?? null }); };
  const changeHidden = (v: string[]) => { setHidden(v); patchActive({ hidden: v }); };

  const addView = (type: ViewType) => {
    const base = VIEW_TYPES.find((t) => t.key === type)?.label || "Vista";
    let name = base;
    for (let n = 2; views.some((v) => v.name === name); n++) name = `${base} ${n}`;
    const v: DbViewDef = { id: newViewId(), name, type };
    persistViews([...views, v]);
    setActiveViewId(v.id);
  };
  const duplicateView = (src: DbViewDef) => {
    const v: DbViewDef = { ...src, id: newViewId(), name: `${src.name} (copia)` };
    const i = views.findIndex((x) => x.id === src.id);
    persistViews([...views.slice(0, i + 1), v, ...views.slice(i + 1)]);
    setActiveViewId(v.id);
  };
  const deleteView = (v: DbViewDef) => {
    if (views.length <= 1) return;
    const next = views.filter((x) => x.id !== v.id);
    persistViews(next);
    if (activeViewId === v.id) setActiveViewId(next[0].id);
  };
  const [monthCursor, setMonthCursor] = useState(() => new Date());

  // Dialog per le proprietà (al posto dei prompt nativi)
  const [newColOpen, setNewColOpen] = useState(false);
  const [renameCol, setRenameCol] = useState<DbColumn | null>(null);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const loadRows = useCallback(async () => {
    // solo le righe di questo database (con proprietà); l'albero leggero arriva da usePages()
    setRawRows(await api<RowT[]>(`/api/pages?workspace_id=${page.workspaceId}&parent_id=${page.id}`));
  }, [page.workspaceId, page.id]);

  useEffect(() => { loadRows(); }, [loadRows]);
  useEffect(() => {
    api<{ id: string; name: string }[]>(`/api/users?workspace_id=${page.workspaceId}`).then(setMembers);
  }, [page.workspaceId]);

  /** Aggiunta, eliminazione, ordine e visibilità delle colonne. Nomi e tipi passano da updateColumn. */
  const saveSchema = async (newCols: DbColumn[]) => {
    const before = columns;
    setSchemaError("");
    setColumns(newCols);
    try {
      await api(`/api/pages/${page.id}`, { method: "PATCH", body: JSON.stringify({ databaseSchema: newCols }) });
      onRefresh();
    } catch (e) {
      setColumns(before);
      setSchemaError((e as Error).message);
    }
  };

  const updateRow = async (rowId: string, data: Record<string, unknown>) => {
    // si inviano solo le proprietà cambiate: una modifica concorrente di altre colonne (per es. da Claude) non si perde
    if (data.properties && typeof data.properties === "object") {
      const { properties, ...rest } = data;
      const before = rows.find((r) => r.id === rowId)?.properties;
      data = { ...rest, propertiesPatch: toIds(propsDiff(before, properties as Record<string, unknown>), columns) };
    }
    await api(`/api/pages/${rowId}`, { method: "PATCH", body: JSON.stringify(data) });
    await loadRows();
    // l'albero leggero cambia solo con titolo o icona
    if ("title" in data || "icon" in data) onChanged();
  };

  const addRow = async (preset?: Record<string, unknown>) => {
    const r = await api<{ id: string }>("/api/pages", {
      method: "POST",
      body: JSON.stringify({
        workspace_id: page.workspaceId,
        parent_id: page.id,
        title: "Nuova riga",
        ...(preset ? { properties: toIds(preset, columns) } : {}),
      }),
    });
    await loadRows();
    onChanged();
    setPeekId(r.id);
  };

  /** Ordine manuale delle righe (sortOrder), come il trascinamento di Notion. */
  const reorderRows = async (orderedIds: string[]) => {
    setRawRows((prev) => orderedIds.map((id) => prev.find((r) => r.id === id)!).filter(Boolean));
    await api("/api/pages/reorder", { method: "POST", body: JSON.stringify({ parentId: page.id, orderedIds }) });
  };
  const moveRow = (dragId: string, targetId: string, after: boolean) => {
    if (dragId === targetId) return null;
    const ids = rows.map((r) => r.id).filter((id) => id !== dragId);
    const at = ids.indexOf(targetId);
    if (at < 0) return null;
    ids.splice(at + (after ? 1 : 0), 0, dragId);
    return ids;
  };

  const rowDragId = useRef<string | null>(null);
  const [rowDrop, setRowDrop] = useState<{ id: string; after: boolean } | null>(null);

  // ------- Selezione multipla di righe -------
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const anchorRef = useRef<string | null>(null);
  const toggleSelect = (id: string, shift: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (shift && anchorRef.current) {
        const ids = shownRowsRef.current.map((r) => r.id);
        const a = ids.indexOf(anchorRef.current);
        const b = ids.indexOf(id);
        if (a >= 0 && b >= 0) {
          for (let i = Math.min(a, b); i <= Math.max(a, b); i++) next.add(ids[i]);
          return next;
        }
      }
      if (next.has(id)) next.delete(id);
      else next.add(id);
      anchorRef.current = id;
      return next;
    });
  };
  useEffect(() => {
    if (selected.size === 0) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === "Escape" && !t.closest("input:not([type=checkbox]), textarea, [contenteditable=true]")) setSelected(new Set());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected.size]);
  const bulkDelete = async () => {
    const ids = [...selected];
    setSelected(new Set());
    await Promise.all(ids.map((id) => fetch(`/api/pages/${id}`, { method: "DELETE" })));
    await loadRows();
    onChanged();
  };
  const bulkDuplicate = async () => {
    const ids = [...selected];
    setSelected(new Set());
    for (const id of ids) {
      const r = rows.find((x) => x.id === id);
      if (!r) continue;
      const { __id: _omit, ...props } = (r.properties || {}) as Record<string, unknown>;
      void _omit;
      await api("/api/pages", {
        method: "POST",
        body: JSON.stringify({ workspace_id: page.workspaceId, parent_id: page.id, title: `${r.title} (copia)`, icon: r.icon, properties: toIds(props, columns) }),
      });
    }
    await loadRows();
    onChanged();
  };
  const bulkSet = async (col: DbColumn, value: string | null) => {
    const ids = [...selected];
    await Promise.all(
      ids.map((id) => {
        const r = rows.find((x) => x.id === id);
        return api(`/api/pages/${id}`, { method: "PATCH", body: JSON.stringify({ propertiesPatch: { [col.id]: value } }) });
      })
    );
    await loadRows();
    onChanged();
  };

  const submitNewColumn = async (values: Record<string, string>) => {
    setNewColOpen(false);
    const name = values.name?.trim();
    const type = values.type || "select";
    if (!name) return;
    if (columns.some((c) => c.name.trim().toLowerCase() === name.toLowerCase())) {
      setSchemaError(`Esiste già una colonna chiamata «${name}»`);
      return;
    }
    let options: { label: string; color: string }[] | undefined;
    if (type === "select" || type === "multiselect") {
      options = (values.options || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((label, i) => ({ label, color: COLORS[i % COLORS.length] }));
    }
    const extra: Partial<DbColumn> = {};
    if (type === "relation") extra.relationDbId = values.relationDbId || undefined;
    if (type === "formula") extra.formula = values.formula || "";
    if (type === "id" && values.prefix?.trim()) extra.prefix = values.prefix.trim().toUpperCase();
    await saveSchema([...columns, { id: `col_${Date.now().toString(36)}`, name, type: type as DbColumn["type"], options, ...extra }]);
  };

  const submitRenameColumn = async (values: Record<string, string>) => {
    const col = renameCol;
    setRenameCol(null);
    if (!col || !values.name?.trim()) return;
    const opts = (values.options || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const newOptions = opts.length ? opts.map((label, i) => ({ label, color: col.options?.[i]?.color || COLORS[i % COLORS.length] })) : col.options;
    const extra: Partial<DbColumn> = {};
    if (col.type === "relation" && values.relationDbId !== undefined) extra.relationDbId = values.relationDbId || undefined;
    if (col.type === "formula" && values.formula !== undefined) extra.formula = values.formula;
    if (col.type === "id" && values.prefix !== undefined) extra.prefix = values.prefix.trim().toUpperCase() || undefined;
    const newName = values.name.trim();
    // opzioni rinominate (stessa posizione, etichetta diversa): i valori delle righe vengono migrati dal server
    const optionRenames: Record<string, string> = {};
    (col.options || []).forEach((o, i) => {
      const n = newOptions?.[i];
      if (n && n.label !== o.label && newOptions!.length >= (col.options || []).length) optionRenames[o.label] = n.label;
    });
    await updateColumn(col.id, {
      name: newName,
      ...(newOptions ? { options: newOptions } : {}),
      ...(Object.keys(optionRenames).length ? { optionRenames } : {}),
      ...extra,
    });
  };

  /** Modifica di una colonna (nome, tipo, opzioni…): una sola chiamata transazionale sul server. */
  const updateColumn = async (columnId: string, patch: Record<string, unknown>) => {
    const old = columns.find((c) => c.id === columnId);
    setSchemaError("");
    try {
      const r = await api<{ databaseSchema: DbColumn[]; databaseViews: DbViewDef[] | null }>(`/api/pages/${page.id}/schema`, {
        method: "PATCH",
        body: JSON.stringify({ columnId, ...patch }),
      });
      if (viewsSaveTimer.current) clearTimeout(viewsSaveTimer.current);
      setColumns(r.databaseSchema);
      if (r.databaseViews) {
        setViews(r.databaseViews);
        const av = r.databaseViews.find((v) => v.id === activeViewId) || r.databaseViews[0];
        if (av) { setFilterCol(av.filterCol || ""); setFilterValue(av.filterValue || ""); setSort(av.sort || null); }
      }
      onRefresh();
      await loadRows();
    } catch (e) {
      setSchemaError((e as Error).message);
      void old;
    }
  };

  const propCtx: PropContext = useMemo(
    () => ({ columns, pages: allPages, onOpenPage: (id: string) => setPeekId(id) }),
    [columns, allPages]
  );
  const rowIndex = useMemo(() => {
    const byCreation = [...rows].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    return new Map(byCreation.map((r, i) => [r.id, i]));
  }, [rows]);
  const ctxFor = (r: RowT): PropContext => ({ ...propCtx, rowIndex: rowIndex.get(r.id) });
  const textOf = (c: DbColumn, r: RowT) => displayValue(c, r, ctxFor(r));

  // ------- Vista Kanban: raggruppamento per proprietà Select -------
  const groupByName = activeView.groupBy || "";
  const groupColumn = useMemo(
    () =>
      columns.find((c) => c.name === groupByName && (c.type === "select" || c.type === "status")) ||
      columns.find((c) => c.type === "select" || c.type === "status"),
    [columns, groupByName]
  );
  const kanbanGroups = useMemo(() => {
    if (!groupColumn) return [];
    const groups = (groupColumn.options || []).map((o) => ({ label: o.label, color: o.color, rows: rows.filter((r) => r.properties?.[groupColumn.name] === o.label) }));
    groups.push({ label: "Senza stato", color: "#b4b8c6", rows: rows.filter((r) => !r.properties?.[groupColumn.name]) });
    return groups;
  }, [groupColumn, rows]);

  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || !groupColumn) return;
    const rowId = String(active.id);
    const row = rows.find((r) => r.id === rowId);
    if (!row) return;
    const overId = String(over.id);
    let value: string | null;
    if (overId.startsWith("card:")) {
      // drop su una scheda: stessa colonna della scheda e posizione prima/dopo di essa
      const target = rows.find((r) => r.id === overId.slice(5));
      if (!target) return;
      value = (target.properties?.[groupColumn.name] as string) || null;
      const activeRect = active.rect.current.translated;
      const after = activeRect ? activeRect.top + activeRect.height / 2 > over.rect.top + over.rect.height / 2 : false;
      const ids = moveRow(rowId, target.id, after);
      if (ids) void reorderRows(ids);
    } else {
      value = overId === "__none__" ? null : overId;
    }
    if ((row.properties?.[groupColumn.name] ?? null) === value) return;
    const props = { ...(row.properties || {}), [groupColumn.name]: value };
    setRawRows((prev) => prev.map((r) => (r.id === rowId ? { ...r, properties: toIds(props, columns) } : r)));
    void updateRow(rowId, { properties: props });
  };
  // preferisce le schede (riordino) alle colonne (cambio stato)
  const boardCollision: CollisionDetection = (args) => {
    const hits = pointerWithin(args);
    const cards = hits.filter((h) => String(h.id).startsWith("card:") && String(h.id) !== `card:${args.active.id}`);
    if (cards.length) return cards;
    return hits.length ? hits : rectIntersection(args);
  };

  // ------- Grafici: conteggio per proprietà -------
  const chartColumn = groupColumn || columns.find((c) => c.type === "multiselect" || c.type === "status");

  const visibleColumns = columns.filter((c) => !hidden.includes(c.id));
  const shownRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = rows.filter((row) => {
      if (!q) return true;
      if (row.title.toLowerCase().includes(q)) return true;
      return columns.some((col) => textOf(col, row).toLowerCase().includes(q));
    });
    if (filterCol) {
      const fc = columns.find((c) => c.name === filterCol);
      list = list.filter((row) => (fc ? textOf(fc, row) : String(row.properties?.[filterCol] ?? "")).toLowerCase().includes(filterValue.trim().toLowerCase()));
    }
    if (sort) {
      const sc = columns.find((c) => c.name === sort.name);
      const key = (r: RowT): string | number => {
        if (sort.name === "Titolo" || !sc) return r.title;
        const v = rawValue(sc, r, ctxFor(r));
        if (v instanceof Date) return v.getTime();
        if (typeof v === "number") return v;
        return textOf(sc, r);
      };
      list = [...list].sort((a, b) => {
        const av = key(a);
        const bv = key(b);
        const n = typeof av === "number" && typeof bv === "number" ? av - bv : String(av).localeCompare(String(bv), "it", { numeric: true });
        return sort.dir === "asc" ? n : -n;
      });
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, query, filterCol, filterValue, sort, columns, propCtx, rowIndex]);

  const shownRowsRef = useRef<RowT[]>([]);
  shownRowsRef.current = shownRows;

  const chartData = useMemo(() => {
    if (!chartColumn) return [];
    return (chartColumn.options || []).map((o, i) => ({
      name: o.label,
      value: shownRows.filter((r) => r.properties?.[chartColumn.name] === o.label).length,
      color: o.color || COLORS[i % COLORS.length],
    })).filter((d) => d.value > 0);
  }, [chartColumn, shownRows]);

  const tooltipStyle = {
    background: "#ecedf1",
    border: "1px solid transparent",
    boxShadow: "4px 4px 9px #b4b8c6, -4px -4px 9px #ffffff",
    borderRadius: 12,
    fontSize: 12,
    color: "#2f3138",
  } as const;

  const tabBase = "relative flex h-8 items-center gap-1.5 rounded-full px-3.5 text-sm transition-colors";
  const tabOff = "text-app-text2 hover:text-app-accent";

  const toolBtn = "neu-btn flex h-8 items-center gap-1.5 px-3 text-sm text-app-text2";

  return (
    <div>
      <ViewTabs
        views={views}
        activeId={activeView.id}
        canWrite={page.canWrite}
        onSelect={setActiveViewId}
        onAdd={addView}
        onRename={setRenameView}
        onDuplicate={duplicateView}
        onDelete={deleteView}
        onReorder={(ids) => persistViews(ids.map((id) => views.find((v) => v.id === id)!).filter(Boolean))}
      />

      {schemaError && (
        <div role="alert" data-testid="schema-error" className="mb-3 flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-xs" style={{ color: "var(--app-amber-ink)" }}>
          <span>{schemaError}</span>
          <button type="button" className="underline" onClick={() => setSchemaError("")}>Chiudi</button>
        </div>
      )}

      {/* Toolbar: layout della vista attiva, ricerca, filtro, ordinamento */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="neu-inset-sm flex items-center gap-1 rounded-full p-1" role="tablist" aria-label="Layout della vista">
          {VIEW_TYPES.map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={mode === t.key}
              data-testid={`db-view-${t.key}`}
              onClick={() => changeMode(t.key)}
              className={`${tabBase} ${mode === t.key ? "neu-active" : tabOff}`}
            >
              {mode === t.key && (
                <motion.span
                  layoutId="db-tab"
                  className="absolute inset-0 rounded-full"
                  style={{ boxShadow: "var(--neu-sink-sm)", background: "var(--jv-inset)" }}
                  transition={SPRING}
                />
              )}
              <span className="relative z-10 flex items-center gap-1.5">
                {t.icon}
                {t.label}
              </span>
            </button>
          ))}
        </div>

        <label className="neu-inset-sm flex h-8 min-w-40 items-center gap-1.5 px-2 text-sm text-app-text3">
          <Search className="size-3.5" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cerca nel database"
            aria-label="Cerca nel database"
            className="neu-bare w-full bg-transparent text-sm text-app-text outline-none"
          />
        </label>
        <select
          value={filterCol}
          onChange={(e) => changeFilterCol(e.target.value)}
          aria-label="Filtra per proprietà"
          className="neu-bare h-8 rounded-full px-2 text-xs text-app-text2"
        >
          <option value="">Filtro</option>
          {columns.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
        </select>
        {filterCol && (
          <input
            value={filterValue}
            onChange={(e) => changeFilterValue(e.target.value)}
            placeholder="contiene…"
            aria-label="Valore del filtro"
            className="neu-inset-sm h-8 w-28 px-2 text-xs outline-none"
          />
        )}
        <select
          value={sort ? `${sort.name}:${sort.dir}` : ""}
          onChange={(e) => {
            if (!e.target.value) { changeSort(null); return; }
            const [name, dir] = e.target.value.split(":");
            changeSort({ name, dir: dir as "asc" | "desc" });
          }}
          aria-label="Ordina"
          className="neu-bare h-8 rounded-full px-2 text-xs text-app-text2"
        >
          <option value="">Ordina</option>
          <option value="Titolo:asc">Titolo A → Z</option>
          <option value="Titolo:desc">Titolo Z → A</option>
          {columns.map((c) => (
            <option key={c.id} value={`${c.name}:asc`}>{c.name} A → Z</option>
          ))}
        </select>

        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            data-testid="db-settings-btn"
            aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen((o) => !o)}
            className={`${toolBtn} ${settingsOpen ? "neu-active" : ""}`}
          >
            <Settings2 className="size-3.5" aria-hidden />
            Impostazioni
          </button>
          {page.canWrite && (
            <button onClick={() => setNewColOpen(true)} className={toolBtn}>
              <Plus className="size-3.5" aria-hidden />
              Proprietà
            </button>
          )}
          {page.canWrite && (
            <button onClick={() => addRow()} className={toolBtn}>
              <Plus className="size-3.5" aria-hidden />
              Nuova riga
            </button>
          )}
          <span className="jv-num text-xs text-app-text3">{shownRows.length} righe</span>
        </div>
      </div>

      {selected.size > 0 && (
        <div className="neu-raised mb-3 flex flex-wrap items-center gap-2 rounded-full px-3 py-1.5 text-sm" role="toolbar" aria-label="Azioni sulle righe selezionate">
          <span className="jv-num text-xs font-semibold">{selected.size} selezionate</span>
          {groupColumn && (
            <select
              aria-label={`Imposta ${groupColumn.name}`}
              value=""
              onChange={(e) => { if (e.target.value) void bulkSet(groupColumn, e.target.value === "__none__" ? null : e.target.value); }}
              className="neu-bare h-7 rounded-full px-2 text-xs text-app-text2"
            >
              <option value="">Imposta {groupColumn.name}…</option>
              {(groupColumn.options || []).map((o) => <option key={o.label} value={o.label}>{o.label}</option>)}
              <option value="__none__">Vuoto</option>
            </select>
          )}
          <button type="button" onClick={bulkDuplicate} className="flex items-center gap-1 text-xs text-app-text2 hover:text-app-accent"><Copy className="size-3.5" aria-hidden />Duplica</button>
          <button type="button" onClick={bulkDelete} className="flex items-center gap-1 text-xs text-app-text2 hover:text-app-accent"><Trash2 className="size-3.5" aria-hidden />Elimina</button>
          <button type="button" onClick={() => setSelected(new Set())} className="ml-auto flex items-center gap-1 text-xs text-app-text3 hover:text-app-accent" aria-label="Deseleziona"><X className="size-3.5" aria-hidden />Esc</button>
        </div>
      )}

      {/* Vista Tabella */}
      {mode === "table" && (
        <div className="overflow-x-auto rounded-xl">
          <table className="w-full min-w-[600px] text-sm">
            <thead>
              <tr className="border-b border-app-border">
                <th className="w-12 px-1 py-2 text-left">
                  {page.canWrite && (
                    <input
                      type="checkbox"
                      aria-label="Seleziona tutte le righe"
                      checked={shownRows.length > 0 && shownRows.every((r) => selected.has(r.id))}
                      onChange={(e) => setSelected(e.target.checked ? new Set(shownRows.map((r) => r.id)) : new Set())}
                      className="ml-6"
                    />
                  )}
                </th>
                <th className="jv-label px-3 py-2 text-left text-xs text-app-text3">
                  <button type="button" className="jv-label text-xs text-app-text3" onClick={() => changeSort({ name: "Titolo", dir: sort?.name === "Titolo" && sort.dir === "asc" ? "desc" : "asc" })}>
                    Titolo
                  </button>
                </th>
                {visibleColumns.map((c) => (
                  <th key={c.id} className="px-3 py-2 text-left">
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        className="inline-flex items-center gap-1.5 text-xs text-app-text3 hover:text-app-accent"
                        aria-label={`Menu colonna ${c.name}`}
                      >
                        <span className="jv-label">{c.name}</span>
                        <span className="hidden sm:inline">{TYPE_LABEL[c.type]}</span>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent>
                        <DropdownMenuItem onSelect={() => setRenameCol(c)}>{["relation", "formula", "id"].includes(c.type) ? "Modifica proprietà" : "Rinomina"}</DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => changeSort({ name: c.name, dir: "asc" })}>Ordina A → Z</DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => changeSort({ name: c.name, dir: "desc" })}>Ordina Z → A</DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => { setFilterCol(c.name); setFilterValue(""); patchActive({ filterCol: c.name, filterValue: "" }); }}>Filtra questa colonna</DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => changeHidden([...hidden, c.id])}>Nascondi</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        {Object.entries(TYPE_LABEL).map(([type, label]) => (
                          <DropdownMenuItem
                            key={type}
                            onSelect={() => void updateColumn(c.id, { type })}
                          >
                            Tipo: {label}
                          </DropdownMenuItem>
                        ))}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={() => saveSchema(columns.filter((col) => col.id !== c.id))}>Elimina colonna</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shownRows.map((r) => (
                <tr
                  key={r.id}
                  data-row-id={r.id}
                  className={`group/row relative border-b border-app-border last:border-0 hover:bg-app-hover/70 ${selected.has(r.id) ? "bg-app-hover" : ""} ${rowDrop?.id === r.id ? (rowDrop.after ? "nclone-row-drop-after" : "nclone-row-drop-before") : ""}`}
                  onDragOver={(e) => {
                    if (!rowDragId.current || rowDragId.current === r.id) return;
                    e.preventDefault();
                    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                    const after = e.clientY > rect.top + rect.height / 2;
                    if (rowDrop?.id !== r.id || rowDrop.after !== after) setRowDrop({ id: r.id, after });
                  }}
                  onDragLeave={() => setRowDrop(null)}
                  onDrop={(e) => {
                    e.preventDefault();
                    const drag = rowDragId.current;
                    const target = rowDrop;
                    rowDragId.current = null;
                    setRowDrop(null);
                    if (!drag || !target) return;
                    const ids = moveRow(drag, target.id, target.after);
                    if (ids) void reorderRows(ids);
                  }}
                >
                  <td className="w-12 px-1 py-1.5">
                    {page.canWrite && (
                      <span className="flex items-center gap-0.5">
                        <span
                          draggable={!sort}
                          onDragStart={(e) => { rowDragId.current = r.id; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", r.title); }}
                          onDragEnd={() => { rowDragId.current = null; setRowDrop(null); }}
                          title={sort ? "Togli l'ordinamento per riordinare a mano" : "Trascina per riordinare"}
                          aria-label="Trascina la riga"
                          className={`flex size-5 items-center justify-center text-app-text3 opacity-0 group-hover/row:opacity-100 ${sort ? "cursor-not-allowed" : "cursor-grab"}`}
                        >
                          <GripVertical className="size-3.5" aria-hidden />
                        </span>
                        <input
                          type="checkbox"
                          aria-label={`Seleziona ${r.title}`}
                          checked={selected.has(r.id)}
                          onClick={(e) => { e.preventDefault(); toggleSelect(r.id, e.shiftKey); }}
                          onChange={() => {}}
                          className={selected.size ? "" : "opacity-0 group-hover/row:opacity-100 focus:opacity-100"}
                        />
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-1.5">
                    <button
                      onClick={() => setPeekId(r.id)}
                      className="inline-flex max-w-full items-center gap-1.5 rounded px-1 py-0.5 text-left hover:text-app-accent"
                      title="Apri la scheda della riga"
                    >
                      <span className="shrink-0 text-[13px]">{r.icon || <FileText className="inline size-3.5" aria-hidden />}</span>
                      <span className="truncate">{r.title}</span>
                    </button>
                  </td>
                  {visibleColumns.map((c) => (
                    <td key={c.id} className="px-3 py-1.5">
                      <PropCell
                        col={c}
                        row={r}
                        ctx={ctxFor(r)}
                        members={members}
                        readOnly={!page.canWrite}
                        onSave={(value, extra) => updateRow(r.id, { properties: value, ...(extra || {}) })}
                      />
                    </td>
                  ))}
                </tr>
              ))}
              {page.canWrite && (
                <tr>
                  <td colSpan={visibleColumns.length + 2} className="px-2 py-1.5">
                    <button onClick={() => addRow()} className="flex items-center gap-1 rounded px-1.5 py-1 text-sm text-app-text3 hover:text-app-accent">
                      <Plus className="size-3.5" aria-hidden />
                      Nuova
                    </button>
                  </td>
                </tr>
              )}
              {shownRows.length === 0 && !page.canWrite && (
                <tr>
                  <td colSpan={visibleColumns.length + 2} className="px-3 py-6 text-center text-xs text-app-text3">
                    Nessuna riga in questo database.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {mode === "list" && (
        <ul className="space-y-1" data-testid="db-list">
          {shownRows.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => setPeekId(r.id)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-app-hover">
                <span>{r.icon || "📄"}</span>
                <span className="truncate">{r.title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {mode === "gallery" && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3" data-testid="db-gallery">
          {shownRows.map((r) => (
            <button key={r.id} type="button" onClick={() => setPeekId(r.id)} className="neu-raised p-4 text-left">
              <p className="font-medium">{r.icon || "📄"} {r.title}</p>
              <p className="mt-2 text-xs text-app-text3">{visibleColumns.slice(0, 3).map((c) => textOf(c, r)).filter(Boolean).join(" · ") || "Nessuna proprietà"}</p>
            </button>
          ))}
        </div>
      )}

      {mode === "calendar" && (
        <CalendarView
          rows={shownRows}
          dateColumn={columns.find((c) => c.type === "date") || null}
          cursor={monthCursor}
          onCursor={setMonthCursor}
          onOpen={setPeekId}
          onAdd={page.canWrite ? (iso) => addRow(columns.find((c) => c.type === "date") ? { [columns.find((c) => c.type === "date")!.name]: iso } : undefined) : undefined}
        />
      )}

      {mode === "timeline" && (
        <TimelineView
          rows={shownRows}
          dateColumns={columns.filter((c) => c.type === "date")}
          onOpen={setPeekId}
          onUpdate={page.canWrite ? (row, properties) => updateRow(row.id, { properties }) : undefined}
          onAdd={page.canWrite ? (preset) => void addRow(preset) : undefined}
        />
      )}

      {/* Vista Board */}
      {mode === "board" && (
        groupColumn ? (
          <DndContext sensors={sensors} onDragEnd={onDragEnd} collisionDetection={boardCollision} autoScroll={{ threshold: { x: 0.08, y: 0.15 } }}>
            <div className="flex w-full min-w-0 items-start gap-3 overflow-x-auto pb-4" data-testid="db-board">
              {kanbanGroups.map((g) => (
                <KanbanColumn
                  key={g.label}
                  label={g.label}
                  color={g.color}
                  rows={g.rows.filter((row) => shownRows.some((r) => r.id === row.id))}
                  onOpenRow={setPeekId}
                  onAdd={page.canWrite && g.label !== "Senza stato" ? () => addRow({ [groupColumn.name]: g.label }) : undefined}
                />
              ))}
            </div>
          </DndContext>
        ) : (
          <div className="neu-inset rounded-xl p-6 text-center text-sm text-app-text2">
            La vista Board raggruppa le righe per una proprietà di tipo Select, come Stato. Aggiungine una con Proprietà.
          </div>
        )
      )}

      {/* Grafici */}
      <AnimatePresence initial={false}>
        {mode === "chart" && (
          <motion.section
            key="charts"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.25, ease: "easeOut" }}
            className="overflow-hidden"
          >
            <div className="neu-panel mt-4 p-5">
              <p className="text-sm font-semibold">
                Righe per {chartColumn?.name || "—"}
              </p>
              <p className="mt-0.5 text-[11px] text-app-text3 jv-num">
                {shownRows.length} righe raggruppate per proprietà
              </p>
              {chartData.length === 0 ? (
                <p className="mt-4 text-xs text-app-text3">Assegna un valore alla proprietà per vedere la distribuzione.</p>
              ) : (
                <div className="mt-4 grid gap-6 md:grid-cols-2">
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={chartData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={90} label>
                          {chartData.map((d, i) => <Cell key={i} fill={d.color} />)}
                        </Pie>
                        <Tooltip contentStyle={tooltipStyle} />
                        <Legend wrapperStyle={{ fontSize: 12, color: "#4a4c54" }} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(180,184,198,0.5)" />
                        <XAxis dataKey="name" fontSize={11} stroke="#62646c" />
                        <YAxis allowDecimals={false} fontSize={11} stroke="#62646c" />
                        <Tooltip contentStyle={tooltipStyle} />
                        <Bar dataKey="value" name="Righe" radius={[6, 6, 0, 0]}>
                          {chartData.map((d, i) => <Cell key={i} fill={d.color} />)}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {/* Pannello impostazioni vista e database */}
      <AnimatePresence>
        {settingsOpen && (
          <SettingsPanel
            key="settings"
            view={{ ...activeView, type: mode }}
            columns={columns}
            canWrite={!!page.canWrite}
            hidden={hidden}
            filterCol={filterCol}
            filterValue={filterValue}
            sort={sort}
            groupBy={groupByName}
            onClose={() => setSettingsOpen(false)}
            onRenameView={(name) => patchActive({ name })}
            onMode={changeMode}
            onHidden={changeHidden}
            onFilter={(c, v) => { setFilterCol(c); setFilterValue(v); patchActive({ filterCol: c, filterValue: v }); }}
            onSort={changeSort}
            onGroup={(name) => patchActive({ groupBy: name })}
            onAddProp={() => setNewColOpen(true)}
            onEditProp={setRenameCol}
            onChangeType={(c, type) => void updateColumn(c.id, { type })}
            onDeleteProp={(c) => void saveSchema(columns.filter((col) => col.id !== c.id))}
            onReorderProps={(cols) => void saveSchema(cols)}
          />
        )}
      </AnimatePresence>

      {/* Scheda della riga (peek) */}
      <AnimatePresence>
        {peekId && (
          <RowPanel
            key={peekId}
            rowId={peekId}
            onClose={() => setPeekId(null)}
            onExpand={(id) => { setPeekId(null); onExpandRow(id); }}
            onChanged={loadRows}
          />
        )}
      </AnimatePresence>

      {/* Nuova proprietà */}
      <InputDialog
        open={newColOpen}
        title="Nuova proprietà"
        fields={[
          { key: "name", label: "Nome", placeholder: "Es. Stato, Scadenza, Referente" },
          {
            key: "type",
            label: "Tipo",
            type: "select",
            initial: "select",
            options: Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label })),
          },
          {
            key: "options",
            label: "Opzioni",
            optional: true,
            placeholder: "Da fare, In corso, Fatto",
            hint: "Separate da virgola, per i tipi Select e Multi-select.",
          },
          {
            key: "relationDbId",
            label: "Database collegato",
            type: "select",
            initial: "",
            options: [{ value: "", label: "—" }, ...allPages.filter((p) => p.isDatabase).map((p) => ({ value: p.id, label: p.title || "Senza titolo" }))],
            hint: "Solo per il tipo Relazione.",
          },
          {
            key: "formula",
            label: "Formula",
            optional: true,
            placeholder: 'prop("Prezzo") * prop("Quantità")',
            hint: "Solo per il tipo Formula. Funzioni: if, concat, round, sum, min, max, length, dateBetween, now…",
          },
          { key: "prefix", label: "Prefisso ID", optional: true, placeholder: "TASK", hint: "Facoltativo, solo per il tipo ID." },
        ]}
        submitLabel="Aggiungi"
        onClose={() => setNewColOpen(false)}
        onSubmit={submitNewColumn}
      />

      {/* Rinomina vista */}
      <InputDialog
        open={!!renameView}
        title="Rinomina vista"
        fields={[{ key: "name", label: "Nome", initial: renameView?.name }]}
        onClose={() => setRenameView(null)}
        onSubmit={(values) => {
          const v = renameView;
          setRenameView(null);
          if (!v || !values.name?.trim()) return;
          persistViews(views.map((x) => (x.id === v.id ? { ...x, name: values.name.trim() } : x)));
        }}
      />

      {/* Modifica colonna */}
      <InputDialog
        open={!!renameCol}
        title="Modifica colonna"
        fields={[
          { key: "name", label: "Nome", initial: renameCol?.name },
          ...(renameCol && ["select", "multiselect", "status"].includes(renameCol.type)
            ? [{ key: "options", label: "Opzioni", initial: renameCol?.options?.map((o) => o.label).join(", "), hint: "Separate da virgola; vuoto per mantenere le opzioni attuali." }]
            : []),
          ...(renameCol?.type === "relation"
            ? [{
                key: "relationDbId",
                label: "Database collegato",
                type: "select" as const,
                initial: renameCol.relationDbId || "",
                options: [{ value: "", label: "—" }, ...allPages.filter((p) => p.isDatabase).map((p) => ({ value: p.id, label: p.title || "Senza titolo" }))],
              }]
            : []),
          ...(renameCol?.type === "formula" ? [{ key: "formula", label: "Formula", initial: renameCol.formula || "", hint: 'Es. prop("Prezzo") * prop("Quantità")' }] : []),
          ...(renameCol?.type === "id" ? [{ key: "prefix", label: "Prefisso ID", initial: renameCol.prefix || "" }] : []),
        ]}
        onClose={() => setRenameCol(null)}
        onSubmit={submitRenameColumn}
      />
    </div>
  );
}

/* ---------- Cella proprietà per tipo ---------- */
function PropCell({
  col,
  row,
  ctx,
  members,
  readOnly,
  onSave,
}: {
  col: DbColumn;
  row: RowT;
  ctx: PropContext;
  members: { id: string; name: string }[];
  readOnly: boolean;
  onSave: (properties: Record<string, unknown>, extra?: Record<string, unknown>) => void;
}) {
  const value = row.properties?.[col.name];

  if (EXTRA_TYPES.has(col.type)) {
    return (
      <ExtraPropEditor
        col={col}
        row={row}
        ctx={ctx}
        readOnly={readOnly || COMPUTED_TYPES.has(col.type)}
        compact
        onSave={(v) => onSave({ ...(row.properties || {}), [col.name]: v })}
      />
    );
  }

  if (col.type === "checkbox") {
    return (
      <input
        type="checkbox"
        checked={Boolean(value)}
        disabled={readOnly}
        aria-label={col.name}
        onChange={(e) => onSave({ ...(row.properties || {}), [col.name]: e.target.checked })}
      />
    );
  }

  if (col.type === "url") {
    const textVal = value === null || value === undefined ? "" : String(value);
    return (
      <input
        type="url"
        defaultValue={textVal}
        disabled={readOnly}
        placeholder="https://"
        aria-label={col.name}
        onBlur={(e) => {
          if (e.target.value !== textVal) onSave({ ...(row.properties || {}), [col.name]: e.target.value || null });
        }}
        className="neu-bare w-full rounded px-1.5 py-1 text-xs outline-none"
      />
    );
  }

  if (col.type === "status" || col.type === "select") {
    const opt = col.options?.find((o) => o.label === value);
    return (
      <select
        value={(value as string) || ""}
        disabled={readOnly}
        onChange={(e) => onSave({ ...(row.properties || {}), [col.name]: e.target.value || null })}
        className="neu-bare max-w-full cursor-pointer rounded px-1.5 py-1 text-xs outline-none"
        style={opt ? { color: opt.color, fontWeight: 600 } : { color: "var(--app-text3)" }}
      >
        <option value="">—</option>
        {col.options?.map((o) => (
          <option key={o.label} value={o.label}>{o.label}</option>
        ))}
      </select>
    );
  }

  if (col.type === "multiselect") {
    const selected = Array.isArray(value) ? (value as string[]) : [];
    // Come Notion: la tabella mostra solo i tag assegnati; l'insieme completo si gestisce dalla scheda della riga
    const opt = (label: string) => col.options?.find((o) => o.label === label);
    return (
      <div className="flex flex-wrap gap-1">
        {selected.map((s) => {
          const o = opt(s);
          if (!o) return <span key={s} className="neu-badge">{s}</span>;
          return (
            <button
              key={s}
              disabled={readOnly}
              onClick={() => onSave({ ...(row.properties || {}), [col.name]: selected.filter((x) => x !== s) })}
              className="rounded-full px-2 py-0.5 text-[11px] font-semibold text-white"
              style={{ background: o.color }}
              title="Rimuovi il tag"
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
        value={row.properties?.[col.name] === undefined ? "" : String(row.properties[col.name])}
        disabled={readOnly}
        onChange={(e) => {
          const name = e.target.value || null;
          const member = members.find((m) => m.name === name);
          // salva il nome nella proprietà e imposta l'assegnatario reale (per l'Hub)
          onSave({ ...(row.properties || {}), [col.name]: name }, { assigneeId: member?.id || null });
        }}
        className="neu-bare w-full cursor-pointer rounded px-1.5 py-1 text-xs outline-none"
      >
        <option value="">—</option>
        {members.map((m) => <option key={m.id} value={m.name}>{m.name}</option>)}
      </select>
    );
  }

  if (col.type === "date") {
    return (
      <input
        type="date"
        value={(value as string) || ""}
        disabled={readOnly}
        onChange={(e) => onSave({ ...(row.properties || {}), [col.name]: e.target.value || null })}
        className="neu-bare rounded px-1.5 py-1 text-xs outline-none"
      />
    );
  }

  const textVal = value === null || value === undefined ? "" : String(value);
  return (
    <input
      type={col.type === "number" ? "number" : "text"}
      defaultValue={textVal}
      disabled={readOnly}
      onBlur={(e) => {
        if (e.target.value !== textVal) {
          const v = col.type === "number" ? (e.target.value === "" ? null : Number(e.target.value)) : e.target.value || null;
          onSave({ ...(row.properties || {}), [col.name]: v });
        }
      }}
      className="neu-bare w-full rounded px-1.5 py-1 text-xs outline-none jv-num"
    />
  );
}

function CalendarView({
  rows,
  dateColumn,
  cursor,
  onCursor,
  onOpen,
  onAdd,
}: {
  rows: RowT[];
  dateColumn: DbColumn | null;
  cursor: Date;
  onCursor: (d: Date) => void;
  onOpen: (id: string) => void;
  onAdd?: (iso: string) => void;
}) {
  if (!dateColumn) {
    return (
      <div className="neu-inset rounded-xl p-6 text-center text-sm text-app-text2">
        Il calendario usa una proprietà di tipo Data. Aggiungine una con Proprietà, per esempio Scadenza.
      </div>
    );
  }
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const cells: (Date | null)[] = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= days; d++) cells.push(new Date(year, month, d));
  while (cells.length % 7) cells.push(null);
  const iso = (d: Date) => {
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${d.getFullYear()}-${m}-${day}`;
  };
  const today = iso(new Date());
  const byDay = new Map<string, RowT[]>();
  for (const row of rows) {
    const raw = String(row.properties?.[dateColumn.name] ?? "");
    const key = raw.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    const list = byDay.get(key) || [];
    list.push(row);
    byDay.set(key, list);
  }
  const label = cursor.toLocaleDateString("it-IT", { month: "long", year: "numeric" });

  return (
    <div data-testid="db-calendar">
      <div className="mb-3 flex items-center gap-2">
        <button type="button" className="neu-icon" aria-label="Mese precedente" onClick={() => onCursor(new Date(year, month - 1, 1))}>
          <ChevronLeft className="size-4" aria-hidden />
        </button>
        <p className="min-w-36 text-center text-sm font-semibold capitalize">{label}</p>
        <button type="button" className="neu-icon" aria-label="Mese successivo" onClick={() => onCursor(new Date(year, month + 1, 1))}>
          <ChevronRight className="size-4" aria-hidden />
        </button>
        <button type="button" className="neu-btn ml-auto px-3 py-1 text-xs text-app-text2" onClick={() => onCursor(new Date())}>
          Oggi
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-[11px] text-app-text3">
        {["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"].map((d) => (
          <div key={d} className="px-1 py-1 text-center">{d}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {cells.map((d, i) => {
          if (!d) return <div key={`e-${i}`} className="min-h-20 rounded-lg" />;
          const key = iso(d);
          const items = byDay.get(key) || [];
          return (
            <div key={key} className={`min-h-20 rounded-lg p-1 ${key === today ? "neu-inset" : "bg-app-hover/40"}`}>
              <div className="mb-1 flex items-center justify-between">
                <span className="jv-num text-[11px] text-app-text2">{d.getDate()}</span>
                {onAdd && (
                  <button type="button" aria-label={`Nuova riga il ${key}`} className="text-app-text3 hover:text-app-accent" onClick={() => onAdd(key)}>
                    <Plus className="size-3" aria-hidden />
                  </button>
                )}
              </div>
              <div className="space-y-0.5">
                {items.slice(0, 3).map((r) => (
                  <button key={r.id} type="button" onClick={() => onOpen(r.id)} className="block w-full truncate rounded px-1 text-left text-[11px] hover:text-app-accent">
                    {r.icon || ""} {r.title}
                  </button>
                ))}
                {items.length > 3 && <p className="px-1 text-[10px] text-app-text3">+{items.length - 3}</p>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- Colonna Kanban ---------- */
function KanbanColumn({
  label, color, rows, onOpenRow, onAdd,
}: {
  label: string;
  color: string;
  rows: RowT[];
  onOpenRow: (id: string) => void;
  onAdd?: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: label === "Senza stato" ? "__none__" : label });
  return (
    <div
      ref={setNodeRef}
      className={`w-64 shrink-0 rounded-xl p-2 min-h-32 transition-shadow ${isOver ? "neu-inset" : ""}`}
    >
      <div className="flex items-center gap-2 px-1.5 pb-2">
        <span className="size-2.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
        <span className="truncate text-xs font-semibold text-app-text">{label}</span>
        <span className="jv-num text-[11px] text-app-text3">{rows.length}</span>
        {onAdd && (
          <button onClick={onAdd} className="neu-icon ml-auto flex items-center gap-0.5 px-1 text-xs text-app-text3" title="Nuova riga in questa colonna">
            <Plus className="size-3" aria-hidden />
            Nuova
          </button>
        )}
      </div>
      <div className="space-y-1.5">
        {rows.map((r) => <KanbanCard key={r.id} row={r} onOpenRow={onOpenRow} />)}
        {rows.length === 0 && (
          <p className="py-3 text-center text-[11px] text-app-text3">
            {onAdd ? "Nessuna riga: aggiungine una." : "Trascina qui una scheda."}
          </p>
        )}
      </div>
    </div>
  );
}

function KanbanCard({ row, onOpenRow }: { row: RowT; onOpenRow: (id: string) => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: row.id });
  const drop = useDroppable({ id: `card:${row.id}` });
  return (
    <div
      ref={(el) => { setNodeRef(el); drop.setNodeRef(el); }}
      data-card-id={row.id}
      {...listeners}
      {...attributes}
      className={`neu-raised cursor-grab px-3 py-2 text-sm active:cursor-grabbing hover:text-app-accent ${isDragging ? "opacity-40" : ""} ${drop.isOver && !isDragging ? "ring-1 ring-app-accent" : ""}`}
      onClick={() => onOpenRow(row.id)}
    >
      <span className="inline-flex items-center gap-1.5">
        <span className="shrink-0 text-[13px]">{row.icon || <FileText className="inline size-3.5" aria-hidden />}</span>
        <span className="truncate">{row.title}</span>
      </span>
    </div>
  );
}
