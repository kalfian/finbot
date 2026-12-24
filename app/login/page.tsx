import Link from "next/link";
import { redirect } from "next/navigation";
import { getDatabase } from "@/lib/db";
import { getOidcSettings, oidcErrorMessage } from "@/lib/oidc";
import { currentPageUser } from "@/lib/page-auth";
import AuthScreen from "./auth-screen";
import LoginForm from "./login-form";

export const metadata = { title: "Login | Finbot" };
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const user = await currentPageUser();
  if (user) redirect(user.mustChangePassword ? "/account" : "/");
  const sso = getOidcSettings(getDatabase());
  const error = oidcErrorMessage((await searchParams).error);
  return (
    <AuthScreen
      title="Sign in to Finbot"
      intro="Your expenses, receipts, and integrations stay private to your account."
    >
      {error && (
        <p className="form-message error auth-alert" role="alert">
          {error}
        </p>
      )}
      {sso.enabled ? (
        <div className="auth-sso">
          {/* A plain link: this route sets a cookie and redirects to the provider, so it must never be prefetched. */}
          <a className="auth-sso-button" href="/api/auth/oidc/start">
            {sso.label}
          </a>
          {error && (
            <Link className="auth-link" href="/login/backup">
              Use backup login
            </Link>
          )}
        </div>
      ) : (
        <LoginForm />
      )}
    </AuthScreen>
  );
}
