"use client";

import { FormEvent, useRef, useState } from "react";

type Settings = { enabled: boolean; issuer: string; clientId: string; label: string; autoCreate: boolean; hasClientSecret: boolean };

const withoutSlash = (value: string) => value.trim().replace(/\/+$/, "");

export default function OidcSettingsManager({ initialSettings, redirectUri }: { initialSettings: Settings; redirectUri: string }) {
  const [saved, setSaved] = useState(initialSettings);
  const [form, setForm] = useState(initialSettings);
  const [clientSecret, setClientSecret] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const redirectInput = useRef<HTMLInputElement>(null);

  const issuerChanged = withoutSlash(form.issuer) !== withoutSlash(saved.issuer);
  const keepsSecret = saved.hasClientSecret && !issuerChanged;

  function update(change: Partial<Settings>) {
    setForm((current) => ({ ...current, ...change }));
    setMessage("");
    setError("");
  }

  async function copyRedirectUri() {
    try {
      await navigator.clipboard.writeText(redirectUri);
      setCopyStatus("Copied.");
    } catch {
      // The clipboard API is missing on plain HTTP origins.
      redirectInput.current?.select();
      setCopyStatus("Selected. Press Ctrl+C or Cmd+C to copy.");
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    setSubmitting(true);
    try {
      const { enabled, issuer, clientId, label, autoCreate } = form;
      const response = await fetch("/api/admin/oidc", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled, issuer, clientId, clientSecret, label, autoCreate }),
      });
      const body = await response.json();
      if (!response.ok) { setError(body.error ?? "SSO settings could not be saved."); return; }
      setSaved(body.settings);
      setForm(body.settings);
      setClientSecret("");
      setMessage(body.settings.enabled ? "Saved. The login page now shows the SSO button." : "Saved. SSO is off and the login page asks for a password.");
    } catch {
      setError("SSO settings could not be saved. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const secretHint = keepsSecret
    ? "A secret is stored; leave blank to keep it."
    : saved.hasClientSecret
      ? "The issuer changed, so enter the client secret again. The stored one is not reused."
      : "Stored on the server and never shown again.";

  return <section className="settings-card" aria-labelledby="oidc-heading"><h2 id="oidc-heading">Single sign-on (OIDC)</h2><p className="settings-copy">Let people sign in through your identity provider.</p>
    <form className="settings-form" onSubmit={(event) => void submit(event)}>
      <div className="check-field"><input id="oidc-enabled" type="checkbox" checked={form.enabled} onChange={(event) => update({ enabled: event.target.checked })} aria-describedby="oidc-enabled-hint" /><div><label htmlFor="oidc-enabled">Enable single sign-on</label><p className="hint" id="oidc-enabled-hint">The login page shows only the SSO button. Password login stays available at <strong>/login/backup</strong>.</p></div></div>
      <div className="field"><label htmlFor="oidc-redirect-uri">Redirect URI</label><div className="copy-row"><input ref={redirectInput} id="oidc-redirect-uri" value={redirectUri} readOnly aria-describedby="oidc-redirect-uri-hint" /><button className="outline-button" type="button" onClick={() => void copyRedirectUri()} aria-label="Copy redirect URI">Copy</button></div><p className="hint" id="oidc-redirect-uri-hint">Add this exact address to the application in your provider. Client type: <strong>Confidential</strong>. Grant type: <strong>Authorization Code</strong> only. Scopes: <strong>openid profile email</strong>.</p><p className="hint copy-status" role="status">{copyStatus}</p></div>
      <div className="field"><label htmlFor="oidc-issuer">Issuer URL</label><input id="oidc-issuer" type="url" autoComplete="off" spellCheck={false} maxLength={500} value={form.issuer} onChange={(event) => update({ issuer: event.target.value })} aria-describedby="oidc-issuer-hint" required={form.enabled} /><p className="hint" id="oidc-issuer-hint">Example: https://auth.example.com/application/o/finbot/</p></div>
      <div className="field"><label htmlFor="oidc-client-id">Client ID</label><input id="oidc-client-id" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={300} value={form.clientId} onChange={(event) => update({ clientId: event.target.value })} required={form.enabled} /></div>
      <div className="field"><label htmlFor="oidc-client-secret">Client secret</label><input id="oidc-client-secret" type="password" autoComplete="new-password" maxLength={1000} value={clientSecret} onChange={(event) => { setClientSecret(event.target.value); setMessage(""); setError(""); }} aria-describedby="oidc-client-secret-hint" required={form.enabled && !keepsSecret} /><p className="hint" id="oidc-client-secret-hint">{secretHint}</p></div>
      <div className="field"><label htmlFor="oidc-label">Button label</label><input id="oidc-label" autoComplete="off" maxLength={60} value={form.label} onChange={(event) => update({ label: event.target.value })} aria-describedby="oidc-label-hint" /><p className="hint" id="oidc-label-hint">Leave blank to use &ldquo;Sign in with SSO&rdquo;.</p></div>
      <div className="check-field"><input id="oidc-auto-create" type="checkbox" checked={form.autoCreate} onChange={(event) => update({ autoCreate: event.target.checked })} aria-describedby="oidc-auto-create-hint" /><div><label htmlFor="oidc-auto-create">Create accounts automatically</label><p className="hint" id="oidc-auto-create-hint">When on, anyone your provider lets in gets a standard account at first sign-in. When off, only users who connected SSO from Account can sign in with it.</p></div></div>
      {error && <p className="form-message error" role="alert">{error}</p>}
      {message && <p className="form-message success" role="status">{message}</p>}
      <button className="primary-button settings-submit" type="submit" disabled={submitting}>{submitting ? (form.enabled ? "Checking provider…" : "Saving…") : "Save settings"}</button>
    </form>
  </section>;
}
