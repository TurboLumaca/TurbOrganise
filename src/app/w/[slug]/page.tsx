import { redirect } from "next/navigation";
import { getEffectiveUserId } from "@/lib/auth";
import { loadShell } from "@/lib/shell";
import AppShell from "@/components/AppShell";

export const dynamic = "force-dynamic";

export default async function WorkspacePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ p?: string | string[]; view?: string | string[] }>;
}) {
  const uid = await getEffectiveUserId();
  if (!uid) redirect("/login");
  const { slug } = await params;
  const sp = await searchParams;
  const data = await loadShell(slug, uid);
  if (!data) redirect("/");
  const pageId = typeof sp.p === "string" ? sp.p : null;
  const view = typeof sp.view === "string" ? sp.view : null;
  return (
    <AppShell
      slug={slug}
      initialUser={data.user}
      initialWorkspaces={data.workspaces}
      initialPages={data.pages}
      initialPageId={pageId}
      initialView={view}
    />
  );
}
