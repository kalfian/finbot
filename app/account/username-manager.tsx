"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

export default function UsernameManager({ initialUsername }: { initialUsername: string }) {
  const router = useRouter();
  const [username, setUsername] = useState(initialUsername);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/username", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username }),
      });
      const body = await response.json();
      if (!response.ok) { setError(body.error ?? "Username could not be changed."); return; }
      setUsername(body.user.username);
      setMessage(`Username saved as ${body.user.username}.`);
      router.refresh();
    } catch {
      setError("Username could not be changed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return <form className="settings-form" onSubmit={(event) => void submit(event)}>
    <div className="field"><label htmlFor="account-username">Username</label><input id="account-username" autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={(event) => { setUsername(event.target.value); setError(""); setMessage(""); }} pattern="[A-Za-z0-9._\-]{3,40}" title="3-40 letters, numbers, dots, underscores, or hyphens" maxLength={40} aria-invalid={!!error} aria-describedby={error ? "account-username-hint account-username-error" : "account-username-hint"} required /><p className="hint" id="account-username-hint">Use 3-40 letters, numbers, dots, underscores, or hyphens.</p></div>
    {error && <p className="form-message error" id="account-username-error" role="alert">{error}</p>}
    {message && <p className="form-message success" role="status">{message}</p>}
    <button className="primary-button settings-submit" type="submit" disabled={submitting}>{submitting ? "Saving…" : "Save username"}</button>
  </form>;
}
