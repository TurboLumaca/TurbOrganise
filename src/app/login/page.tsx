import { redirect } from "next/navigation";
import { getSessionUserId, needsSetup } from "@/lib/auth";
import LoginForm from "./LoginForm";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await getSessionUserId()) redirect("/");
  const setup = await needsSetup();
  return <LoginForm setup={setup} />;
}
