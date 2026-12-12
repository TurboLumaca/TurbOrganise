import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { coverStyle } from "@/lib/cover";

export const dynamic = "force-dynamic";


function textOf(node: unknown): string {
  if (!node) return "";
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (typeof node === "object") {
    const rec = node as Record<string, unknown>;
    return `${typeof rec.text === "string" ? rec.text : ""}${textOf(rec.content)}`;
  }
  return "";
}

function Blocks({ raw }: { raw: string | null }) {
  let blocks: { id?: string; type?: string; props?: Record<string, unknown>; content?: unknown; children?: unknown[] }[] = [];
  try {
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) blocks = parsed;
  } catch {
    blocks = [];
  }
  if (!blocks.length) return <p className="text-sm text-app-text3">Questa pagina non ha ancora testo.</p>;
  return (
    <div className="space-y-3 text-[15px] leading-relaxed text-app-text">
      {blocks.map((b, i) => {
        const text = textOf(b.content);
        const key = b.id || String(i);
        if (b.type === "heading") {
          const level = Number(b.props?.level || 1);
          const cls = level <= 1 ? "text-2xl font-bold" : level === 2 ? "text-xl font-semibold" : "text-lg font-semibold";
          return <p key={key} className={cls}>{text}</p>;
        }
        if (b.type === "checkListItem") {
          return <p key={key}>{b.props?.checked ? "☑" : "☐"} {text}</p>;
        }
        if (b.type === "bulletListItem") return <p key={key}>• {text}</p>;
        if (b.type === "numberedListItem") return <p key={key}>1. {text}</p>;
        if (b.type === "image" && typeof b.props?.url === "string") {
          return <img key={key} src={b.props.url} alt="" className="max-h-80 max-w-full rounded-lg" />;
        }
        if (!text) return null;
        return <p key={key} className="whitespace-pre-wrap">{text}</p>;
      })}
    </div>
  );
}

export default async function PublicPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[a-f0-9]{32}$/.test(token)) notFound();
  const page = await prisma.page.findFirst({
    where: { publicToken: token, isArchived: false },
    select: { id: true, title: true, icon: true, content: true, isDatabase: true, properties: true, coverUrl: true },
  });
  if (!page) notFound();
  const isDb = page.isDatabase;
  const children = isDb
    ? await prisma.page.findMany({
        where: { parentId: page.id, isArchived: false, NOT: { visibility: "PRIVATE" } },
        select: { id: true, title: true, icon: true },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      })
    : [];

  return (
    <main className="min-h-dvh bg-app-bg text-app-text">
      {page.coverUrl && <div className="h-48 w-full md:h-60" style={coverStyle(page.coverUrl)} aria-hidden />}
      <article className="mx-auto w-full max-w-3xl px-6 py-10 md:px-10">
        <p className="mb-6 text-[11px] uppercase tracking-wide text-app-text3">Link pubblico · sola lettura</p>
        <h1 className="mb-8 text-4xl font-bold">
          {page.icon ? <span className="mr-2">{page.icon}</span> : null}
          {page.title || "Senza titolo"}
        </h1>
        <Blocks raw={page.content} />
        {isDb && (
          <section className="mt-8">
            <h2 className="mb-3 text-sm font-semibold text-app-text2">Righe</h2>
            {children.length === 0 ? (
              <p className="text-sm text-app-text3">Nessuna riga visibile.</p>
            ) : (
              <ul className="space-y-1">
                {children.map((c) => (
                  <li key={c.id} className="rounded-lg px-2 py-1.5 text-sm">
                    {c.icon || "📄"} {c.title || "Senza titolo"}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </article>
    </main>
  );
}
