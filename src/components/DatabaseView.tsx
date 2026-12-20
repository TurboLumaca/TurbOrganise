"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import {
  CollisionDetection,
  DndContext,
  DragEndEvent,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Copy, Trash2, X } from "lucide-react";
import { usePages } from "./PagesContext";
import { toIds, toNamed } from "@/lib/db-schema";
import { api, DbColumn, propsDiff } from "./types";
import type { PageData } from "./PageView";
import RowPanel from "./RowPanel";
import PropCell from "./db/PropCell";
import PropValue from "./db/PropValue";
import CalendarView from "./db/CalendarView";
import { KanbanColumn } from "./db/Kanban";
import type { RowT } from "./db/rowTypes";
import { InputDialog } from "./dialogs";
import TimelineView from "./db/TimelineView";
import SettingsPanel from "./db/SettingsPanel";
import TableView from "./db/TableView";
import { GalleryView, ListView } from "./db/CardViews";
import { FilterBar, FilterSortPopovers, ToolbarRight, type PopState } from "./db/DbToolbar";
import ViewTabs, { newViewId, VIEW_TYPES } from "./db/ViewTabs";
import {
  computeCalc, filtersPatch, GROUPABLE, groupRows, matchFilter, newId, opsFor, sortsPatch, TITLE, viewFilters, viewSorts,
  type CalcOp, type DbFilter, type DbSort, type DbViewDef, type OpenMode, type ViewType,
} from "./db/viewModel";
import { displayValue, rawValue, TYPE_LABEL, type PropContext } from "./db/props";

const COLORS = ["#7a0f1a", "#a4525a", "#b4561d", "#62646c", "#b4b8c6", "#8a4a52", "#9a6a30", "#55575e"];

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
  const [members, setMembers] = useState<{ id: string; name: string }[]>([]);
  const [peekId, setPeekId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [pop, setPop] = useState<PopState>(null);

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
  useEffect(() => {
    try { localStorage.setItem(`nclone-view-${page.id}`, activeView.id); } catch {}
    setPop(null);
  }, [activeView.id, page.id]);

  // tutto ciò che descrive la vista attiva vive nella vista stessa (salvata nel database)
  const mode: ViewType = activeView.type;
  const filters = useMemo(() => viewFilters(activeView), [activeView]);
  const sorts = useMemo(() => viewSorts(activeView), [activeView]);
  const hidden = activeView.hidden || [];
  const openIn: OpenMode = activeView.openIn || "side";

  const patchActive = (patch: Partial<DbViewDef>) =>
    persistViews(views.map((x) => (x.id === activeView.id ? { ...x, ...patch } : x)));
  const changeMode = (m: ViewType) => patchActive({ type: m });
  const changeFilters = (f: DbFilter[]) => patchActive(filtersPatch(f));
  const changeSorts = (s: DbSort[]) => patchActive(sortsPatch(s));
  const changeHidden = (v: string[]) => patchActive({ hidden: v });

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

  /** Apertura di una riga secondo la vista: anteprima laterale, centrata o pagina intera. */
  const openRow = useCallback((id: string) => {
    if (openIn === "page") onExpandRow(id);
    else setPeekId(id);
  }, [openIn, onExpandRow]);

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
    openRow(r.id);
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
      ids.map((id) => api(`/api/pages/${id}`, { method: "PATCH", body: JSON.stringify({ propertiesPatch: { [col.id]: value } }) }))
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
    if (type === "select" || type === "multiselect" || type === "status") {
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
    setSchemaError("");
    try {
      const r = await api<{ databaseSchema: DbColumn[]; databaseViews: DbViewDef[] | null }>(`/api/pages/${page.id}/schema`, {
        method: "PATCH",
        body: JSON.stringify({ columnId, ...patch }),
      });
      if (viewsSaveTimer.current) clearTimeout(viewsSaveTimer.current);
      setColumns(r.databaseSchema);
      // il server ha già aggiornato filtri, ordinamenti e gruppi che citavano la colonna
      if (r.databaseViews) setViews(r.databaseViews);
      onRefresh();
      await loadRows();
    } catch (e) {
      setSchemaError((e as Error).message);
    }
  };

  const propCtx: PropContext = useMemo(
    () => ({ columns, pages: allPages, onOpenPage: (id: string) => openRow(id) }),
    [columns, allPages, openRow]
  );
  const rowIndex = useMemo(() => {
    const byCreation = [...rows].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    return new Map(byCreation.map((r, i) => [r.id, i]));
  }, [rows]);
  const ctxFor = useCallback((r: RowT): PropContext => ({ ...propCtx, rowIndex: rowIndex.get(r.id) }), [propCtx, rowIndex]);
  const textOf = useCallback((c: DbColumn, r: RowT) => displayValue(c, r, ctxFor(r)), [ctxFor]);

  // ------- Ricerca, filtri (in AND) e ordinamenti multipli -------
  const shownRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = rows.filter((row) => {
      if (!q) return true;
      if (row.title.toLowerCase().includes(q)) return true;
      return columns.some((col) => textOf(col, row).toLowerCase().includes(q));
    });
    for (const f of filters) {
      const col = f.col === TITLE ? undefined : columns.find((c) => c.name === f.col);
      if (f.col !== TITLE && !col) continue;
      list = list.filter((r) => matchFilter(f, col, r, ctxFor(r)));
    }
    const keys = sorts
      .map((s) => ({ s, col: columns.find((c) => c.name === s.name) }))
      .filter(({ s, col }) => s.name === TITLE || col);
    if (keys.length) {
      const keyOf = (r: RowT, col: DbColumn | undefined): string | number => {
        if (!col) return r.title;
        const v = rawValue(col, r, ctxFor(r));
        if (v instanceof Date) return v.getTime();
        if (typeof v === "number") return v;
        return textOf(col, r);
      };
      list = [...list].sort((a, b) => {
        for (const { s, col } of keys) {
          const av = keyOf(a, col);
          const bv = keyOf(b, col);
          // i valori vuoti vanno sempre in fondo, come in Notion
          if (av === "" && bv !== "") return 1;
          if (bv === "" && av !== "") return -1;
          const n = typeof av === "number" && typeof bv === "number" ? av - bv : String(av).localeCompare(String(bv), "it", { numeric: true });
          if (n !== 0) return s.dir === "asc" ? n : -n;
        }
        return 0;
      });
    }
    return list;
  }, [rows, query, filters, sorts, columns, ctxFor, textOf]);

  const shownRowsRef = useRef<RowT[]>([]);
  shownRowsRef.current = shownRows;

  // ------- Raggruppamento (Board sempre; Tabella e Lista se scelto) -------
  const groupByName = activeView.groupBy || "";
  const groupColumn = useMemo(() => {
    const chosen = columns.find((c) => c.name === groupByName && GROUPABLE.has(c.type));
    if (chosen) return chosen;
    if (mode !== "board") return null;
    return columns.find((c) => c.type === "status" || c.type === "select") || columns.find((c) => GROUPABLE.has(c.type)) || null;
  }, [columns, groupByName, mode]);
  const groups = useMemo(() => {
    if (!groupColumn) return null;
    // il gruppo «Senza …» compare solo se contiene righe
    return groupRows(groupColumn, shownRows, members).filter((g) => g.key !== "__none__" || g.rows.length > 0);
  }, [groupColumn, shownRows, members]);
  const collapsed = activeView.collapsed || [];
  const toggleGroup = (key: string) =>
    patchActive({ collapsed: collapsed.includes(key) ? collapsed.filter((k) => k !== key) : [...collapsed, key] });

  const setGroupValue = (row: RowT, col: DbColumn, value: unknown) => {
    const props = { ...(row.properties || {}), [col.name]: value };
    setRawRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, properties: toIds(props, columns) } : r)));
    const member = col.type === "user" ? members.find((m) => m.name === value) : undefined;
    void updateRow(row.id, { properties: props, ...(col.type === "user" ? { assigneeId: member?.id || null } : {}) });
  };

  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || !groupColumn || !groups) return;
    const rowId = String(active.id);
    const row = rows.find((r) => r.id === rowId);
    if (!row) return;
    const overId = String(over.id);
    let value: unknown;
    if (overId.startsWith("card:")) {
      // drop su una scheda: stessa colonna della scheda e posizione prima/dopo di essa
      const targetId = overId.slice(5);
      const g = groups.find((x) => x.rows.some((r) => r.id === targetId));
      if (!g) return;
      value = g.value;
      const activeRect = active.rect.current.translated;
      const after = activeRect ? activeRect.top + activeRect.height / 2 > over.rect.top + over.rect.height / 2 : false;
      const ids = moveRow(rowId, targetId, after);
      if (ids) void reorderRows(ids);
    } else {
      const g = groups.find((x) => x.key === overId);
      if (!g) return;
      value = g.value;
    }
    const cur = row.properties?.[groupColumn.name];
    const same = groupColumn.type === "checkbox" ? Boolean(cur) === Boolean(value) : (cur ?? null) === value;
    if (same) return;
    setGroupValue(row, groupColumn, value);
  };
  // preferisce le schede (riordino) alle colonne (cambio stato)
  const boardCollision: CollisionDetection = (args) => {
    const hits = pointerWithin(args);
    const cards = hits.filter((h) => String(h.id).startsWith("card:") && String(h.id) !== `card:${args.active.id}`);
    if (cards.length) return cards;
    return hits.length ? hits : rectIntersection(args);
  };

  // ------- Grafici: conteggio per proprietà -------
  const chartColumn = groupColumn || columns.find((c) => c.type === "select" || c.type === "status") || columns.find((c) => c.type === "multiselect");
  const chartData = useMemo(() => {
    if (!chartColumn) return [];
    return (chartColumn.options || []).map((o, i) => ({
      name: o.label,
      value: shownRows.filter((r) => {
        const v = r.properties?.[chartColumn.name];
        return Array.isArray(v) ? v.includes(o.label) : v === o.label;
      }).length,
      color: o.color || COLORS[i % COLORS.length],
    })).filter((d) => d.value > 0);
  }, [chartColumn, shownRows]);

  const tooltipStyle = {
    background: "var(--nc-menu-bg)",
    border: "1px solid var(--db-card-border)",
    borderRadius: 8,
    fontSize: 12,
    color: "var(--app-text)",
  } as const;

  const visibleColumns = columns.filter((c) => !hidden.includes(c.id));
  // proprietà sulle schede (Board, Calendario): visibili e diverse dal raggruppamento
  const cardProps = (r: RowT) => {
    const ctx = ctxFor(r);
    const cols = visibleColumns.filter((c) => c.id !== groupColumn?.id);
    return (
      <div className="mt-2 flex flex-wrap items-center gap-1.5 empty:hidden">
        {cols.map((c) => <PropValue key={c.id} col={c} row={r} ctx={ctx} />)}
      </div>
    );
  };
  const bulkColumn = groupColumn && (groupColumn.type === "select" || groupColumn.type === "status")
    ? groupColumn
    : columns.find((c) => c.type === "status" || c.type === "select");
  const dateColumn = columns.find((c) => c.type === "date" && c.name === activeView.dateBy) || columns.find((c) => c.type === "date") || null;

  const addFilterFor = (name: string) => {
    const col = columns.find((c) => c.name === name);
    const f: DbFilter = { id: newId("f"), col: name, op: opsFor(col ? col.type : "title")[0], value: "" };
    changeFilters([...filters, f]);
    setPop({ kind: "filter", id: f.id, anchor: null });
  };

  return (
    <div className="db-view">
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
        right={
          <ToolbarRight
            filters={filters}
            sorts={sorts}
            query={query}
            onQuery={setQuery}
            pop={pop}
            setPop={setPop}
            settingsOpen={settingsOpen}
            onToggleSettings={() => setSettingsOpen((o) => !o)}
            canWrite={page.canWrite}
            onNewRow={() => void addRow()}
            onNewProp={() => setNewColOpen(true)}
          />
        }
      />
      <FilterBar filters={filters} sorts={sorts} pop={pop} setPop={setPop} />
      <FilterSortPopovers columns={columns} filters={filters} sorts={sorts} pop={pop} setPop={setPop} onFilters={changeFilters} onSorts={changeSorts} />

      {schemaError && (
        <div role="alert" data-testid="schema-error" className="my-2 flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-xs" style={{ color: "var(--app-amber-ink)", background: "var(--db-hover)" }}>
          <span>{schemaError}</span>
          <button type="button" className="underline" onClick={() => setSchemaError("")}>Chiudi</button>
        </div>
      )}

      {selected.size > 0 && (
        <div className="db-pop sticky top-2 z-20 my-2 flex w-fit flex-wrap items-center gap-1 px-1.5 py-1 text-sm" role="toolbar" aria-label="Azioni sulle righe selezionate">
          <span className="jv-num px-2 text-[13px] font-medium text-app-accent">{selected.size} selezionate</span>
          <span className="db-line h-5 border-l" aria-hidden />
          {bulkColumn && (
            <select
              aria-label={`Imposta ${bulkColumn.name}`}
              value=""
              onChange={(e) => { if (e.target.value) void bulkSet(bulkColumn, e.target.value === "__none__" ? null : e.target.value); }}
              className="neu-bare h-7 cursor-pointer rounded-md px-2 text-[13px] text-app-text2 hover:bg-[var(--db-hover)]"
            >
              <option value="">Imposta {bulkColumn.name}…</option>
              {(bulkColumn.options || []).map((o) => <option key={o.label} value={o.label}>{o.label}</option>)}
              <option value="__none__">Vuoto</option>
            </select>
          )}
          <button type="button" onClick={bulkDuplicate} className="db-tool"><Copy className="size-3.5" aria-hidden />Duplica</button>
          <button type="button" onClick={bulkDelete} className="db-tool"><Trash2 className="size-3.5" aria-hidden />Elimina</button>
          <button type="button" onClick={() => setSelected(new Set())} className="db-tool" aria-label="Deseleziona"><X className="size-3.5" aria-hidden /></button>
        </div>
      )}

      <div className="mt-1" data-view-mode={mode}>
        {mode === "table" && (
          <TableView
            rows={shownRows}
            groups={groups}
            groupColumn={groupColumn}
            collapsed={collapsed}
            onToggleGroup={toggleGroup}
            columns={visibleColumns}
            canWrite={!!page.canWrite}
            wrap={!!activeView.wrap}
            sortActive={sorts.length > 0}
            selected={selected}
            onToggleSelect={toggleSelect}
            onSelectMany={(ids, on) => setSelected((prev) => {
              const next = new Set(prev);
              ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
              return next;
            })}
            onReorder={(d, t, after) => { const ids = moveRow(d, t, after); if (ids) void reorderRows(ids); }}
            onOpen={openRow}
            onAddRow={(preset) => void addRow(preset)}
            renderCell={(c, r) => (
              <PropCell
                col={c}
                row={r}
                ctx={ctxFor(r)}
                members={members}
                readOnly={!page.canWrite}
                onSave={(value, extra) => updateRow(r.id, { properties: value, ...(extra || {}) })}
              />
            )}
            onEditColumn={setRenameCol}
            onSortBy={(name, dir) => {
              // il clic sull'intestazione del titolo alterna crescente/decrescente
              const d = name === TITLE && sorts.length === 1 && sorts[0].name === TITLE && sorts[0].dir === "asc" ? "desc" : dir;
              changeSorts([{ name, dir: d }]);
            }}
            onFilterBy={addFilterFor}
            onHide={(c) => changeHidden([...hidden, c.id])}
            onChangeType={(c, type) => void updateColumn(c.id, { type })}
            onDeleteColumn={(c) => void saveSchema(columns.filter((col) => col.id !== c.id))}
            onAddProp={() => setNewColOpen(true)}
            calcs={activeView.calcs || {}}
            onCalc={(key, op) => {
              const next: Record<string, CalcOp> = { ...(activeView.calcs || {}) };
              if (op) next[key] = op; else delete next[key];
              patchActive({ calcs: next });
            }}
            calcText={(op, col, rs) => computeCalc(op, col, rs, ctxFor)}
          />
        )}

        {mode === "list" && (
          <ListView
            rows={shownRows}
            groups={groups}
            groupColumn={groupColumn}
            collapsed={collapsed}
            onToggleGroup={toggleGroup}
            columns={visibleColumns}
            ctxFor={ctxFor}
            onOpen={openRow}
            onAdd={page.canWrite ? (preset) => void addRow(preset) : undefined}
          />
        )}

        {mode === "gallery" && (
          <GalleryView
            rows={shownRows}
            columns={visibleColumns}
            ctxFor={ctxFor}
            onOpen={openRow}
            onAdd={page.canWrite ? () => void addRow() : undefined}
          />
        )}

        {mode === "calendar" && (
          <CalendarView
            rows={shownRows}
            dateColumn={dateColumn}
            cursor={monthCursor}
            onCursor={setMonthCursor}
            onOpen={openRow}
            onAdd={page.canWrite ? (iso) => void addRow(dateColumn ? { [dateColumn.name]: iso } : undefined) : undefined}
            onMove={page.canWrite && dateColumn ? (rowId, iso) => {
              const r = rows.find((x) => x.id === rowId);
              if (r && r.properties?.[dateColumn.name] !== iso) void updateRow(rowId, { properties: { ...(r.properties || {}), [dateColumn.name]: iso } });
            } : undefined}
          />
        )}

        {mode === "timeline" && (
          <TimelineView
            rows={shownRows}
            dateColumns={columns.filter((c) => c.type === "date")}
            onOpen={openRow}
            onUpdate={page.canWrite ? (row, properties) => updateRow(row.id, { properties }) : undefined}
            onAdd={page.canWrite ? (preset) => void addRow(preset) : undefined}
          />
        )}

        {/* Vista Board */}
        {mode === "board" && (
          groupColumn && groups ? (
            <DndContext sensors={sensors} onDragEnd={onDragEnd} collisionDetection={boardCollision} autoScroll={{ threshold: { x: 0.08, y: 0.15 } }}>
              <div className="flex w-full min-w-0 items-start gap-3 overflow-x-auto pb-4" data-testid="db-board">
                {groups.map((g) => (
                  <KanbanColumn
                    key={g.key}
                    group={g}
                    showDot={groupColumn.type === "status"}
                    onOpenRow={openRow}
                    renderProps={cardProps}
                    onAdd={page.canWrite ? () => void addRow(g.value === null ? undefined : { [groupColumn.name]: g.value }) : undefined}
                  />
                ))}
              </div>
            </DndContext>
          ) : (
            <div className="db-line rounded-lg border border-dashed p-6 text-center text-sm text-app-text2">
              La Board raggruppa le righe per una proprietà Select, Stato, Utente o Checkbox. Aggiungine una con Nuovo → Nuova proprietà.
            </div>
          )
        )}

        {/* Grafici */}
        {mode === "chart" && (
          <section className="db-card mt-2 p-5">
            <p className="text-sm font-semibold">Righe per {chartColumn?.name || "—"}</p>
            <p className="jv-num mt-0.5 text-[11px] text-app-text3">{shownRows.length} righe raggruppate per proprietà</p>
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
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(180,184,198,0.4)" />
                      <XAxis dataKey="name" fontSize={11} stroke="#62646c" />
                      <YAxis allowDecimals={false} fontSize={11} stroke="#62646c" />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Bar dataKey="value" name="Righe" radius={[4, 4, 0, 0]}>
                        {chartData.map((d, i) => <Cell key={i} fill={d.color} />)}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </section>
        )}
      </div>

      {/* Pannello impostazioni vista e database */}
      <AnimatePresence>
        {settingsOpen && (
          <SettingsPanel
            key="settings"
            view={activeView}
            columns={columns}
            canWrite={!!page.canWrite}
            hidden={hidden}
            filters={filters}
            sorts={sorts}
            groupBy={groupByName}
            onClose={() => setSettingsOpen(false)}
            onRenameView={(name) => patchActive({ name })}
            onMode={changeMode}
            onHidden={changeHidden}
            onFilters={changeFilters}
            onSorts={changeSorts}
            onGroup={(name) => patchActive({ groupBy: name || undefined })}
            onPatch={patchActive}
            onAddProp={() => setNewColOpen(true)}
            onEditProp={setRenameCol}
            onChangeType={(c, type) => void updateColumn(c.id, { type })}
            onDeleteProp={(c) => void saveSchema(columns.filter((col) => col.id !== c.id))}
            onReorderProps={(cols) => void saveSchema(cols)}
          />
        )}
      </AnimatePresence>

      {/* Anteprima della riga (laterale o centrata) */}
      <AnimatePresence>
        {peekId && openIn !== "page" && (
          <RowPanel
            key={peekId}
            rowId={peekId}
            mode={openIn}
            onMode={(m) => patchActive({ openIn: m })}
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
            hint: "Separate da virgola, per i tipi Select, Multi-select e Stato.",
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
