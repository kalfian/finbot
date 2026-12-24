import Link from "next/link";
import { redirect } from "next/navigation";
import { getDatabase } from "@/lib/db";
import { getOidcSettings } from "@/lib/oidc";
import { currentPageUser } from "@/lib/page-auth";
import AuthScreen from "../auth-screen";
import LoginForm from "../login-form";

export const metadata = { title: "Backup login | Finbot" };
export default async function BackupLoginPage() {
  const user = await currentPageUser();
  if (user) redirect(user.mustChangePassword ? "/account" : "/");
  const sso = getOidcSettings(getDatabase());
  return (
    <AuthScreen
      title="Backup login"
      intro="Sign in with your Finbot username and password."
    >
      <LoginForm />
      {sso.enabled && (
        <Link className="auth-link" href="/login">
          Back to sign in
        </Link>
      )}
    </AuthScreen>
  );
}
