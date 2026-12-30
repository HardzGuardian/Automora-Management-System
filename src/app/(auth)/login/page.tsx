import { redirect } from "next/navigation";
import { AuthShell } from "@/components/layout/auth-shell";
import { AuthAlert } from "@/components/ui/auth-fields";
import { getSession } from "@/lib/auth/session";
import { LoginForm } from "./login-form";

export const metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ activated?: string }>;
}) {
  const { activated } = await searchParams;
  if (await getSession()) redirect("/");
  return (
    <AuthShell
      title="Welcome back"
      description="Use your work email to sign in to Automora."
      footer="Need access? Ask your administrator for an invitation."
    >
      {activated ? <AuthAlert tone="success">Account activated. You can sign in now.</AuthAlert> : null}
      <LoginForm />
    </AuthShell>
  );
}
