"use client";

import { FormEvent, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

type Props = { enabled: boolean; linked: boolean; hasPassword: boolean };

function statusText({ enabled, linked, hasPassword }: Props): string {
  if (!linked) {
    return hasPassword
      ? "Not connected. Confirm your password, then sign in at your identity provider to connect it."
      : "Not connected. This account has no password to confirm, so SSO cannot be connected here. Ask an administrator for help.";
  }
  if (!enabled) return "Connected, but an administrator has turned SSO off.";
  return hasPassword
    ? "Connected. You can sign in to this account with SSO."
    : "Connected. SSO is the only way to sign in to this account, so it cannot be disconnected.";
}

export default function SsoManager(props: Props) {
  const { linked, hasPassword } = props;
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const busy = submitting || refreshing;

  useEffect(() => {
    // Going back from the provider can restore this page exactly as it was left: busy.
    const restore = (event: PageTransitionEvent) => { if (event.persisted) setSubmitting(false); };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, []);

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/oidc/link", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ currentPassword }),
      });
      const body = await response.json();
      if (!response.ok) { setError(body.error ?? "SSO could not be connected."); setSubmitting(false); return; }
      setCurrentPassword("");
      window.location.assign(body.authorizationUrl);
    } catch {
      setError("SSO could not be connected. Please try again.");
      setSubmitting(false);
    }
  }

  async function disconnect() {
    if (!window.confirm("Disconnect SSO? You will sign in with your username and password.")) return;
    setError("");
    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/oidc/link", { method: "DELETE" });
      if (!response.ok) {
        const body = await response.json();
        setError(body.error ?? "SSO could not be disconnected.");
        return;
      }
      startRefresh(() => router.replace("/account?sso=disconnected"));
    } catch {
      setError("SSO could not be disconnected. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const errorMessage = error && <p className="form-message error" id="sso-error" role="alert">{error}</p>;
  return <>
    <p className="settings-copy">{statusText(props)}</p>
    {hasPassword && (linked ? <>
      {errorMessage}
      <button className="outline-danger-button settings-submit" type="button" disabled={busy} onClick={() => void disconnect()}>{busy ? "Disconnecting…" : "Disconnect"}</button>
    </> : <form className="settings-form" onSubmit={(event) => void connect(event)}>
      <div className="field"><label htmlFor="sso-current-password">Current password</label><input id="sso-current-password" type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} aria-invalid={!!error} aria-describedby={error ? "sso-error" : undefined} required /></div>
      {errorMessage}
      <button className="primary-button settings-submit" type="submit" disabled={busy}>{busy ? "Connecting…" : "Connect SSO"}</button>
    </form>)}
  </>;
}
