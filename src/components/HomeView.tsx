"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronRight, FilePlus2, FileText, Star, Table2 } from "lucide-react";
import { PageNode, UserInfo, WorkspaceInfo } from "./types";

function greeting(): string {
  const h = new Date().getHours();
  if (h >= 5 && h < 13) return "Buongiorno";
  if (h >= 13 && h < 18) return "Buon pomeriggio";
  return "Buonasera";
}

function relTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.floor(diff / 60000);
  if (min < 1) return "adesso";
  if (min < 60) return `${min} min fa`;
  const h = Math.floor(min / 60);
  if (h < 24) return h === 1 ? "1 ora fa" : `${h} ore fa`;
  const d = Math.floor(h / 24);
  if (d < 7) return d === 1 ? "ieri" : `${d} giorni fa`;
  return new Date(iso).toLocaleDateString("it-IT");
}

/** Homepage del workspace: saluto, azioni rapide, preferiti, database e pagine recenti. */
export default function HomeView({
  user,
  workspace,
  pages,
  onNavigate,
  onCreatePage,
}: {
  user: UserInfo | null;
  workspace?: WorkspaceInfo;
  pages: PageNode[];
  onNavigate: (query: string) => void;
  onCreatePage: (parentId: string | null, isDatabase?: boolean) => void;
}) {
  const [favs, setFavs] = useState<string[]>([]);
  // Il saluto dipende dall'ora locale: si calcola solo dopo il montaggio per non rompere l'idratazione.
  const [hello, setHello] = useState("Ciao");
  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect */
    setHello(greeting());
    try { setFavs(JSON.parse(localStorage.getItem("nclone-favs") || "[]")); } catch { setFavs([]); }
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  const recent = useMemo(
    () => [...pages].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 8),
    [pages]
  );
  const favorites = useMemo(() => pages.filter((p) => favs.includes(p.id)), [pages, favs]);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  // Categorie: ogni pagina di primo livello con i suoi discendenti; le pagine isolate stanno in "Altre pagine".
  const groups = useMemo(() => {
    const kids = new Map<string | null, PageNode[]>();
    for (const p of pages) {
      const k = p.parentId;
      kids.set(k, [...(kids.get(k) || []), p]);
    }
    const descendants = (id: string): PageNode[] =>
      (kids.get(id) || []).flatMap((c) => [c, ...descendants(c.id)]);
    const out: { id: string; title: string; items: PageNode[] }[] = [];
    const loose: PageNode[] = [];
    for (const r of kids.get(null) || []) {
      const d = descendants(r.id);
      if (d.length === 0) loose.push(r);
      else out.push({ id: r.id, title: `${r.icon ? r.icon + " " : ""}${r.title || "Senza titolo"}`, items: [r, ...d] });
    }
    if (loose.length) out.push({ id: "__altre", title: "Altre pagine", items: loose });
    return out;
  }, [pages]);

  const open = (e: React.MouseEvent, id: string) => {
    e.preventDefault();
    onNavigate(`?p=${id}`);
  };

  const Row = ({ n }: { n: PageNode }) => (
    <a
      href={`/w/${workspace?.slug ?? ""}?p=${n.id}`}
      onClick={(e) => open(e, n.id)}
      className="neu-raised flex items-center gap-3 px-4 py-3 text-left hover:text-app-accent"
    >
      <span className="text-[13px] leading-none">
        {n.icon || (n.isDatabase ? <Table2 className="size-4" aria-hidden /> : <FileText className="size-4" aria-hidden />)}
      </span>
      <span className="min-w-0 flex-1 truncate text-sm font-medium">{n.title || "Senza titolo"}</span>
      <span className="text-[11px] text-app-text3">{relTime(n.updatedAt)}</span>
    </a>
  );

  const firstName = user?.name?.split(" ")[0];

  return (
    <div className="mx-auto max-w-4xl px-6 py-8 md:px-16" data-testid="home-view">
      <h1 className="text-2xl font-bold">
        {hello}
        {firstName ? `, ${firstName}` : ""}
      </h1>
      <p className="mt-1 mb-6 text-sm text-app-text2">
        Riparti da dove eri rimasto o crea qualcosa di nuovo.
      </p>

      <div className="mb-10 flex flex-wrap gap-2">
        <button type="button" onClick={() => onCreatePage(null)} className="neu-btn jv-btn-primary flex items-center gap-1.5 px-4 py-2 text-sm">
          <FilePlus2 className="size-4" aria-hidden /> Nuova pagina
        </button>
      </div>

      {favorites.length > 0 && (
        <section className="mb-10" aria-label="Preferiti">
          <h2 className="jv-label mb-3 flex items-center gap-1.5 text-xs text-app-text3"><Star className="size-3" aria-hidden /> Preferiti</h2>
          <div className="space-y-2">{favorites.map((n) => <Row key={n.id} n={n} />)}</div>
        </section>
      )}

      <section aria-label="Pagine recenti">
        <h2 className="jv-label mb-3 text-xs text-app-text3">Modificate di recente</h2>
        {recent.length > 0 ? (
          <div className="space-y-2">{recent.map((n) => <Row key={n.id} n={n} />)}</div>
        ) : (
          <div className="neu-inset p-6 text-sm leading-relaxed text-app-text2">
            Nessuna pagina in questo workspace. Crea la prima con «Nuova pagina».
          </div>
        )}
      </section>

      {groups.length > 0 && (
        <section className="mt-10" aria-label="Tutte le pagine">
          <h2 className="jv-label mb-3 text-xs text-app-text3">Tutte le pagine</h2>
          <div className="space-y-2">
            {groups.map((g) => {
              const isOpen = !!openGroups[g.id];
              return (
                <div key={g.id} className="neu-raised">
                  <button
                    type="button"
                    onClick={() => setOpenGroups((o) => ({ ...o, [g.id]: !o[g.id] }))}
                    aria-expanded={isOpen}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left hover:text-app-accent"
                  >
                    <ChevronRight className={`size-4 shrink-0 transition-transform ${isOpen ? "rotate-90" : ""}`} aria-hidden />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{g.title}</span>
                    <span className="jv-num text-[11px] text-app-text3">{g.items.length}</span>
                  </button>
                  {isOpen && (
                    <div className="space-y-1 px-2 pb-2">
                      {g.items.map((n) => <Row key={n.id} n={n} />)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
