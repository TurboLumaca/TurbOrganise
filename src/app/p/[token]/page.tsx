import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { coverStyle } from "@/lib/cover";

export const dynamic = "force-dynamic";

// Il link pubblico non deve finire nei motori di ricerca
export const metadata = { robots: { index: false, follow: false } };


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

type PBlock = { id?: string; type?: string; props?: Record<string, unknown>; content?: unknown; children?: PBlock[] };

/** Blocchi in sola lettura, in modo ricorsivo (figli di liste e toggle) e con la numerazione corretta. */
function BlockList({ blocks, depth = 0 }: { blocks: PBlock[]; depth?: number }) {
  const nums: number[] = [];
  blocks.forEach((b, i) => { nums[i] = b.type === "numberedListItem" ? (nums[i - 1] || 0) + 1 : 0; });
  return (
    <div className={depth ? "ml-5 space-y-2" : "space-y-3"}>
      {blocks.map((b, i) => {
        const n = nums[i];
        const text = textOf(b.content);
        const key = b.id || String(i);
        const kids = Array.isArray(b.children) && b.children.length ? <BlockList blocks={b.children} depth={depth + 1} /> : null;
        let head: React.ReactNode = null;
        if (b.type === "heading") {
          const level = Number(b.props?.level || 1);
          const cls = level <= 1 ? "text-2xl font-bold" : level === 2 ? "text-xl font-semibold" : "text-lg font-semibold";
          head = <p className={cls}>{text}</p>;
        } else if (b.type === "checkListItem") head = <p>{b.props?.checked ? "☑" : "☐"} {text}</p>;
        else if (b.type === "bulletListItem") head = <p>• {text}</p>;
        else if (b.type === "numberedListItem") head = <p>{`${n}. ${text}`}</p>;
        else if (b.type === "toggleListItem") head = <p>▸ {text}</p>;
        else if (b.type === "image" && typeof b.props?.url === "string") {
          // eslint-disable-next-line @next/next/no-img-element
          head = <img src={b.props.url} alt="" className="max-h-80 max-w-full rounded-lg" />;
        } else if (text) head = <p className="whitespace-pre-wrap">{text}</p>;
        if (!head && !kids) return null;
        return <div key={key}>{head}{kids}</div>;
      })}
    </div>
  );
}

function Blocks({ raw }: { raw: string | null }) {
  let blocks: PBlock[] = [];
  try {
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) blocks = parsed;
  } catch {
    blocks = [];
  }
  if (!blocks.length) return <p className="text-sm text-app-text3">Questa pagina non ha ancora testo.</p>;
  return (
    <div className="text-[15px] leading-relaxed text-app-text">
      <BlockList blocks={blocks} />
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
        where: { parentId: page.id, isArchived: false, visibility: "WORKSPACE" },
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
