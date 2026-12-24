import { getDatabase } from "@/lib/db";
import { getUserSettings } from "@/lib/user-settings";
import DashboardShell from "../dashboard-shell";
import Link from "next/link";
import AccountNav from "../account-nav";
import ThemeToggle from "../theme-toggle";
import { createUserRepository } from "@/lib/auth";
import { createIdentityRepository, getOidcSettings, oidcErrorMessage } from "@/lib/oidc";
import { requirePageUser } from "@/lib/page-auth";
import PasswordManager from "./password-manager";
import SsoManager from "./sso-manager";
import SsoNotice from "./sso-notice";
import UsernameManager from "./username-manager";

export const metadata = { title: "Account | Finbot" };

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const user = await requirePageUser({ allowPasswordChange: true });
  const database = getDatabase();
  const hasPassword = createUserRepository(database).hasPassword(user.id);
  const linked = createIdentityRepository(database).isLinked(user.id);
  const ssoEnabled = getOidcSettings(database).enabled;
  const { sso } = await searchParams;
  const ssoError = oidcErrorMessage(sso);
  const ssoSuccess = sso === "connected" && linked ? "SSO connected. You can now use it to sign in."
    : sso === "disconnected" && !linked ? "SSO disconnected. Sign in with your username and password." : null;
  return <DashboardShell user={user} initialTimezone={getUserSettings(database, user.id).timezone}><div className="legacy-surface"><main className="settings-shell">
    <header className="site-header"><Link className="wordmark" href="/"><span className="wordmark-rule" aria-hidden="true" /><span>Finbot</span></Link><div className="header-actions"><ThemeToggle /><AccountNav username={user.username} role={user.role} /></div></header>
    <section className="settings-panel" aria-labelledby="account-heading">
      <div className="settings-heading"><p className="section-label">Signed in as {user.username}</p><h1 id="account-heading">Account</h1><p>Role: {user.role === "admin" ? "Administrator" : "User"}</p></div>
      {user.mustChangePassword && <div className="security-notice" role="alert"><strong>Password change required</strong><p>Replace the temporary password before accessing financial data or creating API tokens.</p></div>}
      {!user.mustChangePassword && <>
        {ssoError ? <SsoNotice text={ssoError} tone="error" /> : ssoSuccess && <SsoNotice text={ssoSuccess} tone="success" />}
        <section className="settings-card" aria-labelledby="username-heading"><h2 id="username-heading">Username</h2><UsernameManager initialUsername={user.username} /></section>
        {(ssoEnabled || linked) && <section className="settings-card" aria-labelledby="sso-heading"><h2 id="sso-heading">Single sign-on</h2><SsoManager enabled={ssoEnabled} linked={linked} hasPassword={hasPassword} /></section>}
      </>}
      {hasPassword
        ? <div className="settings-card"><h2>Change password</h2><PasswordManager required={user.mustChangePassword} /></div>
        : <div className="settings-card"><h2>Password</h2><p className="settings-copy">This account has no Finbot password. You sign in through SSO, so change your password at your identity provider.</p></div>}
    </section>
  </main></div></DashboardShell>;
}
