"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import dynamic from "next/dynamic";
import { Copy, Trash2, X } from "lucide-react";
import { usePages } from "./PagesContext";
import { toIds, toNamed } from "@/lib/db-schema";
import { api, DbColumn, propsDiff } from "./types";
import type { PageData } from "./PageView";
import RowPanel from "./RowPanel";
import PropCell from "./db/PropCell";
import { OPTION_COLORS } from "./db/values";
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
  applyView, computeCalc, filterDefaults, filtersPatch, GROUPABLE, groupRows, newId, opsFor, sortsPatch, TITLE, viewFilters, viewSorts,
  type CalcOp, type DbFilter, type DbSort, type DbViewDef, type OpenMode, type ViewType,
} from "./db/viewModel";
import { TYPE_LABEL, type PropContext } from "./db/props";

// recharts (~200 KB gzip) si scarica solo quando si apre la vista Grafico
const ChartView = dynamic(() => import("./db/ChartView"), {
  ssr: false,
  loading: () => <div className="mt-4 h-64 animate-pulse rounded-lg bg-app-hover" role="status" aria-label="Caricamento grafico…" />,
});

const COLORS = OPTION_COLORS;

/** Database di origine della Home (righe di più workspace). */
export interface HomeSourceT {
  id: string;
  title: string;
  workspace: { id: string; name: string; slug: string };
  columns: DbColumn[];
}
export interface HomeDataT {
  sources: HomeSourceT[];
  columns: DbColumn[];
  views: DbViewDef[];
  rows: RowT[];
  pages: { id: string; title: string; icon?: string | null; parentId: string | null; isDatabase?: boolean }[];
  members: { id: string; name: string }[];
  configured?: boolean;
}

const keyOf = (n: string) => n.trim().toLowerCase();
/** Colonna calcolata della Home con il nome del workspace della riga */
const HOME_WS = "Workspace";

export default function DatabaseView({
  page,
  onExpandRow,
  onChanged,
  onRefresh,
  lockedViewId,
  home,
}: {
  page: PageData;
  /** Apertura a pagina intera; nella Home arriva anche lo slug del workspace della riga */
  onExpandRow: (id: string, workspaceSlug?: string) => void;
  onChanged: () => void;
  onRefresh: () => void;
  /** Vista collegata (blocco in una pagina): mostra solo questa vista */
  lockedViewId?: string;
  /** Home personale: righe dei database di più workspace, schema non modificabile da qui */
  home?: HomeDataT;
}) {
  // righe come arrivano dal server: valori per ID di colonna; `rows` li espone per nome (come li usa l'interfaccia)
  const [rawRows, setRawRows] = useState<RowT[]>(home?.rows || []);
  const { pages: treePages } = usePages();
  const [homeSources, setHomeSources] = useState<HomeSourceT[]>(home?.sources || []);
  const [homePages, setHomePages] = useState<HomeDataT["pages"]>(home?.pages || []);
  const allPages = useMemo(() => (home ? [...treePages, ...homePages.filter((p) => !treePages.some((t) => t.id === p.id))] : treePages), [home, treePages, homePages]) as typeof treePages;
  const [columns, setColumns] = useState<DbColumn[]>(home?.columns || page.databaseSchema || []);
  const schemaLocked = !!home || !page.canWrite;
  const rows = useMemo(() => rawRows.map((r) => ({ ...r, properties: toNamed(r.properties, columns) })), [rawRows, columns]);
  const [schemaError, setSchemaError] = useState("");
  const [members, setMembers] = useState<{ id: string; name: string }[]>(home?.members || []);
  const [peekId, setPeekId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [pop, setPop] = useState<PopState>(null);

  // ------- Viste con nome (salvate nel database: pages.databaseViews) -------
  const [views, setViews] = useState<DbViewDef[]>(() => {
    const saved = home ? home.views : Array.isArray(page.databaseViews) ? (page.databaseViews as DbViewDef[]) : [];
    return saved.length ? saved : [{ id: "v_default", name: "Tabella", type: "table" }];
  });
  const [activeViewId, setActiveViewId] = useState<string>(() => {
    if (lockedViewId && views.some((v) => v.id === lockedViewId || v.name === lockedViewId)) {
      return views.find((v) => v.id === lockedViewId || v.name === lockedViewId)!.id;
    }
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
      if (home) void api("/api/home", { method: "PUT", body: JSON.stringify({ views: next }) });
      else void api(`/api/pages/${page.id}`, { method: "PATCH", body: JSON.stringify({ databaseViews: next }) });
    }, 400);
  };
  const activeView = views.find((v) => v.id === activeViewId) || views[0];
  useEffect(() => {
    if (lockedViewId) return;
    try { localStorage.setItem(`nclone-view-${page.id}`, activeView.id); } catch {}
    setPop(null);
  }, [activeView.id, page.id, lockedViewId]);

  // tutto ciò che descrive la vista attiva vive nella vista stessa (salvata nel database)
  const mode: ViewType = activeView.type;
  const filters = useMemo(() => viewFilters(activeView), [activeView]);
  const sorts = useMemo(() => viewSorts(activeView), [activeView]);
  // Lista inclusa: tutte le proprietà attivate nelle impostazioni vista sono mostrate (scroll orizzontale se non stanno)
  const hidden = activeView.hidden ?? [];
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

  const isHome = !!home;
  const loadRows = useCallback(async () => {
    if (isHome) {
      // Home: righe di tutti i database scelti, con colonne unite e colonna Workspace
      const d = await api<HomeDataT>("/api/home");
      setColumns(d.columns);
      setHomeSources(d.sources);
      setHomePages(d.pages);
      setMembers(d.members);
      setRawRows(d.rows);
      return;
    }
    // solo le righe di questo database (con proprietà); l'albero leggero arriva da usePages()
    setRawRows(await api<RowT[]>(`/api/pages?workspace_id=${page.workspaceId}&parent_id=${page.id}`));
  }, [page.workspaceId, page.id, isHome]);

  const skipFirstLoad = useRef(isHome);
  useEffect(() => {
    if (skipFirstLoad.current) { skipFirstLoad.current = false; return; }
    loadRows();
  }, [loadRows]);
  useEffect(() => {
    if (isHome) return;
    api<{ id: string; name: string }[]>(`/api/users?workspace_id=${page.workspaceId}`).then(setMembers);
  }, [page.workspaceId, isHome]);

  /** Home: database di origine di una riga. */
  const sourceOf = useCallback((rowId: string) => {
    const r = rawRows.find((x) => x.id === rowId);
    return r ? homeSources.find((s) => s.id === r.parentId) : undefined;
  }, [rawRows, homeSources]);
  /** Home: valori per nome → per id di colonna del database di origine (le colonne che lì non esistono si saltano). */
  const toSourceIds = (src: HomeSourceT, named: Record<string, unknown>) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(named)) {
      const c = src.columns.find((x) => keyOf(x.name) === keyOf(k));
      if (c) out[c.id] = v;
    }
    return out;
  };

  const expandRow = useCallback((id: string) => {
    onExpandRow(id, isHome ? sourceOf(id)?.workspace.slug : undefined);
  }, [onExpandRow, isHome, sourceOf]);

  /** Apertura di una riga secondo la vista: anteprima laterale, centrata o pagina intera. */
  const openRow = useCallback((id: string) => {
    if (openIn === "page") expandRow(id);
    else setPeekId(id);
  }, [openIn, expandRow]);

  /** Aggiunta, eliminazione, ordine e visibilità delle colonne. Nomi e tipi passano da updateColumn. */
  const saveSchema = async (newCols: DbColumn[]) => {
    if (schemaLocked && isHome) return;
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
      const diff = propsDiff(before, properties as Record<string, unknown>);
      if (isHome) {
        const src = sourceOf(rowId);
        if (!src) return;
        data = { ...rest, propertiesPatch: toSourceIds(src, diff) };
      } else data = { ...rest, propertiesPatch: toIds(diff, columns) };
    }
    await api(`/api/pages/${rowId}`, { method: "PATCH", body: JSON.stringify(data) });
    await loadRows();
    // l'albero leggero cambia solo con titolo o icona
    if ("title" in data || "icon" in data) onChanged();
  };

  const addRow = async (preset?: Record<string, unknown>) => {
    // i filtri attivi danno i valori di partenza; il preset (gruppo, data del calendario) ha la precedenza
    const initial = { ...filterDefaults(filters, columns), ...(preset || {}) };
    if (isHome) {
      // Home: la riga nasce nel database del workspace indicato (filtro o gruppo Workspace), altrimenti nel primo
      const wsName = initial[HOME_WS];
      const src = homeSources.find((s) => s.workspace.name === wsName) || homeSources[0];
      if (!src) { setSchemaError("Nessun database Task nei tuoi workspace: creane uno chiamato «Task»."); return; }
      delete initial[HOME_WS];
      const props = toSourceIds(src, initial);
      const r = await api<{ id: string }>("/api/pages", {
        method: "POST",
        body: JSON.stringify({ workspace_id: src.workspace.id, parent_id: src.id, title: "Nuova riga", ...(Object.keys(props).length ? { properties: props } : {}) }),
      });
      await loadRows();
      openRow(r.id);
      return;
    }
    const r = await api<{ id: string }>("/api/pages", {
      method: "POST",
      body: JSON.stringify({
        workspace_id: page.workspaceId,
        parent_id: page.id,
        title: "Nuova riga",
        ...(Object.keys(initial).length ? { properties: toIds(initial, columns) } : {}),
      }),
    });
    await loadRows();
    onChanged();
    openRow(r.id);
  };

  /** Ordine manuale delle righe (sortOrder), come il trascinamento di Notion. */
  const reorderRows = async (orderedIds: string[]) => {
    if (isHome) return;
    setRawRows((prev) => {
      const byId = new Map(prev.map((r) => [r.id, r]));
      return orderedIds.map((id) => byId.get(id)!).filter(Boolean);
    });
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
      ids.map((id) => {
        let patch: Record<string, unknown> = { [col.id]: value };
        if (isHome) {
          const src = sourceOf(id);
          patch = src ? toSourceIds(src, { [col.name]: value }) : {};
          if (!Object.keys(patch).length) return Promise.resolve();
        }
        return api(`/api/pages/${id}`, { method: "PATCH", body: JSON.stringify({ propertiesPatch: patch }) });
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
    const id = `col_${Date.now().toString(36)}`;
    await saveSchema([...columns, { id, name, type: type as DbColumn["type"], options, ...extra }]);
    // relazione bidirezionale: il server crea la colonna gemella nel database collegato
    const reverse = values.reverseName?.trim();
    if (type === "relation" && extra.relationDbId && reverse) {
      try {
        const r = await api<{ column: DbColumn; twin: DbColumn; targetDbId: string }>(`/api/pages/${page.id}/schema`, {
          method: "POST",
          body: JSON.stringify({ columnId: id, reverseName: reverse }),
        });
        setColumns((cols) => {
          const next = cols.map((c) => (c.id === id ? r.column : c));
          return r.targetDbId === page.id ? [...next, r.twin] : next;
        });
        onRefresh();
      } catch (e) {
        setSchemaError((e as Error).message);
      }
    }
  };

  const submitRenameColumn = async (values: Record<string, string>) => {
    const col = renameCol;
    setRenameCol(null);
    if (!col || !values.name?.trim()) return;
    const opts = (values.options || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    // colore e gruppo (Stato) restano: per etichetta, altrimenti per posizione
    const newOptions = opts.length
      ? opts.map((label, i) => {
          const prev = col.options?.find((o) => o.label === label) || col.options?.[i];
          return { label, color: prev?.color || COLORS[i % COLORS.length], ...(prev?.group ? { group: prev.group } : {}) };
        })
      : col.options;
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

  // ------- Ricerca, filtri (in AND) e ordinamenti multipli -------
  const shownRows = useMemo(
    () => applyView(rows, columns, { query, filters, sorts, ctxFor }),
    [rows, query, filters, sorts, columns, ctxFor]
  );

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
    if (col.readOnly || (isHome && !sourceOf(row.id)?.columns.some((c) => keyOf(c.name) === keyOf(col.name)))) return;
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
    // conteggi in un solo passaggio sulle righe
    const counts = new Map<unknown, number>();
    for (const r of shownRows) {
      const v = r.properties?.[chartColumn.name];
      for (const label of Array.isArray(v) ? new Set(v) : [v]) counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return (chartColumn.options || []).map((o, i) => ({
      name: o.label,
      value: counts.get(o.label) ?? 0,
      color: o.color || COLORS[i % COLORS.length],
    })).filter((d) => d.value > 0);
  }, [chartColumn, shownRows]);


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
  const bulkColumn = groupColumn && !groupColumn.readOnly && (groupColumn.type === "select" || groupColumn.type === "status")
    ? groupColumn
    : columns.find((c) => !c.readOnly && (c.type === "status" || c.type === "select"));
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
        views={lockedViewId ? views.filter((v) => v.id === activeView.id) : views}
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
            onNewProp={schemaLocked ? undefined : () => setNewColOpen(true)}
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
          {!isHome && <button type="button" onClick={bulkDuplicate} className="db-tool"><Copy className="size-3.5" aria-hidden />Duplica</button>}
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
            schemaLocked={schemaLocked}
            wrap={!!activeView.wrap}
            sortActive={sorts.length > 0 || isHome}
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
                readOnly={!page.canWrite || !!c.readOnly || (isHome && !sourceOf(r.id)?.columns.some((x) => keyOf(x.name) === keyOf(c.name)))}
                onSave={(value, extra) => updateRow(r.id, { properties: value, ...(extra || {}) })}
                onAddOption={async (label) => {
                  await updateColumn(c.id, { options: [...(c.options || []), { label, color: COLORS[(c.options || []).length % COLORS.length] }] });
                }}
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
                    onAdd={page.canWrite ? () => void addRow({ [groupColumn.name]: g.value }) : undefined}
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
              <ChartView data={chartData} />
            )}
          </section>
        )}
      </div>

      {/* Pannello impostazioni vista e database */}
        {settingsOpen && (
          <SettingsPanel
            key="settings"
            view={activeView}
            columns={columns}
            canWrite={!!page.canWrite}
            canEditSchema={!schemaLocked}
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

      {/* Anteprima della riga (laterale o centrata) */}
        {peekId && openIn !== "page" && (
          <RowPanel
            key={peekId}
            rowId={peekId}
            mode={openIn}
            onMode={(m) => patchActive({ openIn: m })}
            onClose={() => setPeekId(null)}
            onExpand={(id) => { setPeekId(null); expandRow(id); }}
            onChanged={loadRows}
          />
        )}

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
            key: "reverseName",
            label: "Colonna inversa (bidirezionale)",
            optional: true,
            placeholder: "Es. Task padre",
            hint: "Solo per Relazione: se la compili, nel database collegato compare questa colonna e si aggiorna da sola.",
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
