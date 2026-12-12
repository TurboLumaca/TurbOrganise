import { redirect } from "next/navigation";
import { getEffectiveUserId } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function Home() {
  const uid = await getEffectiveUserId();
  if (!uid) redirect("/login");
  const memberships = await prisma.workspaceMember.findFirst({
    where: { userId: uid },
    include: { workspace: { select: { slug: true } } },
    orderBy: { workspaceId: "asc" },
  });
  if (!memberships) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-app-text2">
        Nessun workspace disponibile.
      </div>
    );
  }
  redirect(`/w/${memberships.workspace.slug}`);
}
