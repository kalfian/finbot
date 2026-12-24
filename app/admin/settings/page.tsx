import { headers } from "next/headers";
import Link from "next/link";
import { getDatabase } from "@/lib/db";
import { getOidcSettings, OIDC_CALLBACK_PATH } from "@/lib/oidc";
import { requirePageUser } from "@/lib/page-auth";
import { publicOrigin } from "@/lib/proof-uploads";
import { getUserSettings } from "@/lib/user-settings";
import AccountNav from "../../account-nav";
import DashboardShell from "../../dashboard-shell";
import ThemeToggle from "../../theme-toggle";
import OidcSettingsManager from "./oidc-settings-manager";

export const metadata = { title: "Admin settings | Finbot" };

export default async function AdminSettingsPage() {
  const user = await requirePageUser({ admin: true });
  const database = getDatabase();
  const origin = publicOrigin(new Request("http://localhost", { headers: await headers() }));
  return <DashboardShell user={user} initialTimezone={getUserSettings(database, user.id).timezone}><div className="legacy-surface"><main className="settings-shell">
    <header className="site-header"><Link className="wordmark" href="/"><span className="wordmark-rule" aria-hidden="true" /><span>Finbot</span></Link><div className="header-actions"><ThemeToggle /><AccountNav username={user.username} role={user.role} /></div></header>
    <section className="settings-panel"><div className="settings-heading"><p className="section-label">Administration</p><h1>Admin settings</h1><p>These settings apply to everyone who uses this Finbot.</p></div>
      <OidcSettingsManager initialSettings={getOidcSettings(database)} redirectUri={`${origin}${OIDC_CALLBACK_PATH}`} />
    </section>
  </main></div></DashboardShell>;
}
