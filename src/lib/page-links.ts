import { prisma } from "./db";
import { visibleTo } from "./pages";
import { markdownToBlocks, walkBlocks, type EditorBlock, type InlineNode } from "./markdown";

/**
 * Completa i collegamenti scritti dall'MCP: [[Titolo]] / <page>Titolo</page> senza id vengono
 * risolti per titolo nel workspace, gli id senza titolo prendono il titolo vero, le menzioni
 * utente senza id si risolvono per nome o email fra i membri. Restituisce gli avvisi
 * (collegamenti non trovati o ambigui), che l'MCP mostra a chi ha scritto.
 * I nodi non risolti tornano testo semplice, così non resta un link rotto.
 */
export async function resolveLinks(blocks: EditorBlock[], ctx: { workspaceId: string; userId: string }): Promise<string[]> {
  const warnings: string[] = [];
  const pageNodes: { props: { pageId: string; title: string; icon?: string }; kind: "inline" | "block"; node: InlineNode | EditorBlock }[] = [];
  const userNodes: Extract<InlineNode, { type: "mention" }>[] = [];
  const dbViews: EditorBlock[] = [];
  walkBlocks(
    blocks,
    (b) => {
      if (b.type === "pageRef") pageNodes.push({ props: b.props as { pageId: string; title: string; icon?: string }, kind: "block", node: b });
      if (b.type === "dbView") dbViews.push(b);
    },
    (n) => {
      if (n.type === "pageLink") pageNodes.push({ props: n.props, kind: "inline", node: n });
      else if (n.type === "mention") userNodes.push(n);
    }
  );

  if (pageNodes.length) {
    // [[x]] può essere sia un id sia un titolo: provo prima come id
    const maybeIds = [...new Set(pageNodes.map((p) => p.props.pageId || p.props.title).filter(Boolean))];
    const titles = [...new Set(pageNodes.filter((p) => !p.props.pageId).map((p) => p.props.title.trim()).filter(Boolean))];
    const candidates = await prisma.page.findMany({
      where: {
        workspaceId: ctx.workspaceId,
        isArchived: false,
        OR: [{ id: { in: maybeIds } }, ...titles.map((t) => ({ title: { equals: t, mode: "insensitive" as const } }))],
      },
      select: { id: true, title: true, icon: true, visibility: true, createdBy: true, updatedAt: true },
      orderBy: { updatedAt: "desc" },
    });
    const visible = await visibleTo(candidates, ctx.userId);
    const byId = new Map(visible.map((p) => [p.id, p]));
    const byTitle = new Map<string, typeof visible>();
    for (const p of visible) {
      const k = p.title.trim().toLowerCase();
      byTitle.set(k, [...(byTitle.get(k) || []), p]);
    }
    for (const ref of pageNodes) {
      const { props } = ref;
      let hit = props.pageId ? byId.get(props.pageId) : byId.get(props.title) ?? undefined;
      if (!hit && !props.pageId) {
        const list = byTitle.get(props.title.trim().toLowerCase()) || [];
        hit = list[0];
        if (list.length > 1) warnings.push(`«${props.title}»: ${list.length} pagine con questo titolo, collegata la più recente (${hit.id}). Usa [[Titolo|ID]] per sceglierne un'altra.`);
      }
      if (hit) {
        props.pageId = hit.id;
        props.title = hit.title || "Senza titolo";
        if (ref.kind === "block") props.icon = hit.icon || props.icon || "📄";
      } else {
        warnings.push(`Pagina «${props.pageId || props.title}» non trovata nel workspace: lasciata come testo.`);
        unresolvePage(ref);
      }
    }
  }

  if (dbViews.length) await resolveDbViews(dbViews, ctx, warnings);

  if (userNodes.length) {
    const members = await prisma.workspaceMember.findMany({
      where: { workspaceId: ctx.workspaceId },
      select: { user: { select: { id: true, name: true, email: true } } },
    });
    for (const n of userNodes) {
      const want = (n.props.userId || n.props.user).trim().toLowerCase();
      const m = members.find((x) => x.user.id === n.props.userId) || members.find((x) => x.user.name.toLowerCase() === want || x.user.email.toLowerCase() === want);
      if (m) {
        n.props.userId = m.user.id;
        n.props.user = m.user.name;
      } else {
        warnings.push(`Utente «${n.props.user || n.props.userId}» non è membro del workspace: lasciato come testo.`);
        const t = n as unknown as { type: string; text: string; styles: object; props?: unknown };
        t.type = "text";
        t.text = "@" + (n.props.user || n.props.userId);
        t.styles = {};
        delete t.props;
      }
    }
  }
  return warnings;
}

/** Viste collegate: database per id o per titolo (nel workspace), vista per id o per nome. */
async function resolveDbViews(nodes: EditorBlock[], ctx: { workspaceId: string; userId: string }, warnings: string[]) {
  const want = nodes.map((b) => b.props as { databaseId: string; viewId: string; title: string });
  const ids = want.map((p) => p.databaseId).filter(Boolean);
  const titles = want.filter((p) => !p.databaseId && p.title.trim()).map((p) => p.title.trim());
  const candidates = await prisma.page.findMany({
    where: {
      workspaceId: ctx.workspaceId,
      isArchived: false,
      isDatabase: true,
      OR: [{ id: { in: ids } }, ...titles.map((t) => ({ title: { equals: t, mode: "insensitive" as const } }))],
    },
    select: { id: true, title: true, visibility: true, createdBy: true, updatedAt: true, databaseViews: true },
    orderBy: { updatedAt: "desc" },
  });
  const visible = await visibleTo(candidates, ctx.userId);
  for (const b of nodes) {
    const p = b.props as { databaseId: string; viewId: string; title: string };
    const list = p.databaseId ? visible.filter((d) => d.id === p.databaseId) : visible.filter((d) => d.title.trim().toLowerCase() === p.title.trim().toLowerCase());
    const hit = list[0];
    if (!hit) {
      warnings.push(`Database «${p.databaseId || p.title}» non trovato nel workspace: vista collegata lasciata come testo.`);
      b.type = "paragraph";
      b.props = {};
      b.content = [{ type: "text", text: p.title || p.databaseId, styles: {} }];
      continue;
    }
    if (list.length > 1) warnings.push(`«${p.title}»: ${list.length} database con questo titolo, collegato il più recente (${hit.id}).`);
    p.databaseId = hit.id;
    p.title = hit.title || "Database";
    if (p.viewId) {
      let views: { id: string; name: string }[] = [];
      try { views = hit.databaseViews ? JSON.parse(hit.databaseViews) : []; } catch {}
      const v = views.find((x) => x.id === p.viewId) || views.find((x) => x.name.trim().toLowerCase() === p.viewId.trim().toLowerCase());
      if (v) p.viewId = v.id;
      else {
        warnings.push(`Vista «${p.viewId}» non trovata in «${p.title}»: mostrate tutte le viste. Viste: ${views.map((x) => x.name).join(", ") || "(nessuna)"}`);
        p.viewId = "";
      }
    }
  }
}

function unresolvePage(ref: { props: { pageId: string; title: string }; kind: "inline" | "block"; node: InlineNode | EditorBlock }) {
  const label = ref.props.title || ref.props.pageId;
  if (ref.kind === "inline") {
    const t = ref.node as unknown as { type: string; text: string; styles: object; props?: unknown };
    t.type = "text";
    t.text = label;
    t.styles = {};
    delete t.props;
  } else {
    const b = ref.node as EditorBlock;
    b.type = "paragraph";
    b.props = {};
    b.content = [{ type: "text", text: label, styles: {} }];
  }
}

/** Markdown dell'MCP -> blocchi con collegamenti risolti (+ avvisi). */
export async function mdToBlocks(md: unknown, ctx: { workspaceId: string; userId: string }) {
  const blocks = markdownToBlocks(String(md ?? ""));
  const warnings = await resolveLinks(blocks, ctx);
  return { blocks, warnings };
}
