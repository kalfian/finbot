import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type Database from "better-sqlite3";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { createUserRepository, NO_PASSWORD, type AuthUser } from "./auth";
import { publicOrigin } from "./proof-uploads";

export const OIDC_COOKIE = "finbot_oidc";
export const OIDC_CALLBACK_PATH = "/api/auth/oidc/callback";
export const DEFAULT_OIDC_LABEL = "Sign in with SSO";
const FLOW_TTL_SECONDS = 10 * 60;
const HTTP_TIMEOUT_MS = 10_000;
const ID_TOKEN_ALGORITHMS = ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512", "EdDSA"];

/** Error codes are safe to put in a redirect URL; the pages map them to text. */
export const OIDC_ERROR_MESSAGES = {
  disabled: "Single sign-on is not enabled.",
  unavailable: "The identity provider could not be reached. Try again, or use the backup login.",
  expired: "The sign-in attempt expired or was started in another browser. Try again.",
  denied: "The identity provider did not approve the sign-in.",
  invalid: "The identity provider's response could not be verified.",
  unlinked: "This SSO identity is not connected to a Finbot account. Sign in with the backup login, then connect SSO from Account.",
  in_use: "This SSO identity is already connected to another Finbot account.",
  already_linked: "This account already has a different SSO identity. Disconnect it first.",
} as const;
export type OidcErrorCode = keyof typeof OIDC_ERROR_MESSAGES;

export function oidcErrorMessage(code: unknown): string | null {
  return typeof code === "string" && Object.hasOwn(OIDC_ERROR_MESSAGES, code)
    ? OIDC_ERROR_MESSAGES[code as OidcErrorCode]
    : null;
}

export class OidcError extends Error {
  constructor(public readonly code: OidcErrorCode, detail?: string) {
    super(detail ?? OIDC_ERROR_MESSAGES[code]);
  }
}

export type OidcSettings = {
  enabled: boolean;
  issuer: string;
  clientId: string;
  label: string;
  autoCreate: boolean;
  hasClientSecret: boolean;
};

type Discovery = {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
  postAuth: boolean;
};

const withoutSlash = (value: string) => value.replace(/\/+$/, "");

/** HTTPS everywhere; plain HTTP only for loopback development providers. */
function safeEndpoint(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.hash) return null;
    const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
    return url.protocol === "https:" || (url.protocol === "http:" && loopback) ? value : null;
  } catch {
    return null;
  }
}

export async function discoverProvider(issuer: string): Promise<Discovery> {
  let body: Record<string, unknown>;
  try {
    const response = await fetch(`${withoutSlash(issuer)}/.well-known/openid-configuration`, {
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    body = await response.json() as Record<string, unknown>;
  } catch (error) {
    throw new OidcError("unavailable", `OIDC discovery failed: ${error instanceof Error ? error.message : "unknown error"}.`);
  }
  const authorizationEndpoint = safeEndpoint(body?.authorization_endpoint);
  const tokenEndpoint = safeEndpoint(body?.token_endpoint);
  const jwksUri = safeEndpoint(body?.jwks_uri);
  if (typeof body?.issuer !== "string" || withoutSlash(body.issuer) !== withoutSlash(issuer)
    || !authorizationEndpoint || !tokenEndpoint || !jwksUri) {
    throw new OidcError("invalid", "OIDC discovery document does not match the issuer or lacks secure endpoints.");
  }
  const methods = body.token_endpoint_auth_methods_supported;
  return {
    issuer: body.issuer, authorizationEndpoint, tokenEndpoint, jwksUri,
    // Preferred when offered: providers disagree on how Basic credentials with punctuation are encoded.
    postAuth: Array.isArray(methods) && methods.includes("client_secret_post"),
  };
}

export function getOidcSettings(database: Database.Database): OidcSettings {
  const row = database.prepare("SELECT * FROM oidc_settings WHERE id = 1").get() as {
    enabled: number; issuer: string; client_id: string; label: string; auto_create: number;
  } | undefined;
  return {
    enabled: !!row?.enabled,
    issuer: row?.issuer ?? "",
    clientId: row?.client_id ?? "",
    label: row?.label ?? DEFAULT_OIDC_LABEL,
    autoCreate: !!row?.auto_create,
    hasClientSecret: !!clientSecret(database),
  };
}

function clientSecret(database: Database.Database): string | null {
  const row = database.prepare("SELECT value FROM app_secrets WHERE name = 'oidc_client_secret'").get() as { value: string } | undefined;
  return row?.value ?? null;
}

/** Validates and stores the provider. Enabling runs discovery first, so a typo cannot replace the login page. */
export async function saveOidcSettings(database: Database.Database, input: unknown): Promise<OidcSettings> {
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const text = (name: string, max: number) => {
    const value = body[name] ?? "";
    if (typeof value !== "string" || value.trim().length > max) throw new Error(`${name} must be text of at most ${max} characters.`);
    return value.trim();
  };
  if (typeof body.enabled !== "boolean" || typeof body.autoCreate !== "boolean") {
    throw new Error("enabled and autoCreate must be true or false.");
  }
  let issuer = text("issuer", 500);
  const clientId = text("clientId", 300);
  const secret = text("clientSecret", 1000);
  const label = text("label", 60) || DEFAULT_OIDC_LABEL;
  if (issuer && (!safeEndpoint(issuer) || new URL(issuer).search)) {
    throw new Error("Issuer must be an https:// URL without a query string.");
  }
  const current = getOidcSettings(database);
  // A stored secret must never be sent to a provider it was not entered for.
  const sameProvider = withoutSlash(current.issuer) === withoutSlash(issuer);
  if (sameProvider) issuer = current.issuer;
  const keepsSecret = !secret && sameProvider && current.hasClientSecret;
  if (body.enabled) {
    if (!issuer || !clientId) throw new Error("Issuer and client ID are required to enable SSO.");
    if (!secret && !keepsSecret) {
      throw new Error(current.hasClientSecret
        ? "Enter the client secret again when changing the issuer."
        : "Client secret is required to enable SSO.");
    }
    issuer = (await discoverProvider(issuer)).issuer;
  }
  const now = new Date().toISOString();
  database.transaction(() => {
    // Discovery was awaited above: do not pair this input with a provider another save stored meanwhile.
    if (getOidcSettings(database).issuer !== current.issuer) throw new Error("SSO settings changed meanwhile. Reload and try again.");
    if (!sameProvider && database.prepare(`
      SELECT 1 FROM user_identities JOIN users ON users.id = user_identities.user_id
      WHERE user_identities.issuer = ? AND users.password_hash = ?
    `).get(current.issuer, NO_PASSWORD)) {
      throw new Error("The issuer cannot be changed: some accounts sign in only through the current provider and would be locked out.");
    }
    database.prepare(`
      INSERT INTO oidc_settings (id, enabled, issuer, client_id, label, auto_create, updated_at)
      VALUES (1, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET enabled = excluded.enabled, issuer = excluded.issuer, client_id = excluded.client_id,
        label = excluded.label, auto_create = excluded.auto_create, updated_at = excluded.updated_at
    `).run(body.enabled ? 1 : 0, issuer, clientId, label, body.autoCreate ? 1 : 0, now);
    if (secret) {
      database.prepare(`
        INSERT INTO app_secrets (name, value, created_at) VALUES ('oidc_client_secret', ?, ?)
        ON CONFLICT (name) DO UPDATE SET value = excluded.value, created_at = excluded.created_at
      `).run(secret, now);
    } else if (!keepsSecret) {
      database.prepare("DELETE FROM app_secrets WHERE name = 'oidc_client_secret'").run();
    }
  })();
  return getOidcSettings(database);
}

/** Signed, short-lived state kept in an HttpOnly cookie, so anonymous sign-in attempts write nothing to the database. */
type Flow = { state: string; nonce: string; verifier: string; linkUserId: number | null; exp: number };

function flowSignature(database: Database.Database, payload: string): Buffer {
  const row = database.prepare("SELECT value FROM app_secrets WHERE name = 'session_jwt'").get() as { value: string };
  return createHmac("sha256", row.value).update(`oidc-flow.${payload}`).digest();
}

function readFlow(request: Request, database: Database.Database): Flow | null {
  const cookie = (request.headers.get("cookie") ?? "").split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${OIDC_COOKIE}=`))?.slice(OIDC_COOKIE.length + 1);
  const [payload, signature] = cookie?.split(".") ?? [];
  if (!payload || !signature) return null;
  const actual = Buffer.from(signature, "base64url");
  const expected = flowSignature(database, payload);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  const flow = JSON.parse(Buffer.from(payload, "base64url").toString()) as Flow;
  return flow.exp > Date.now() / 1000 ? flow : null;
}

function flowCookie(value: string, maxAge: number, request: Request): string {
  const secure = publicOrigin(request).startsWith("https:") ? "; Secure" : "";
  return `${OIDC_COOKIE}=${value}; Path=/api/auth/oidc; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function clearFlowCookie(request: Request): string {
  return flowCookie("", 0, request);
}

export async function beginOidc(
  request: Request, database: Database.Database, linkUserId: number | null = null,
): Promise<{ url: string; cookie: string }> {
  const settings = getOidcSettings(database);
  if (!settings.enabled) throw new OidcError("disabled");
  const provider = await discoverProvider(settings.issuer);
  const random = () => randomBytes(32).toString("base64url");
  const flow: Flow = {
    state: random(), nonce: random(), verifier: random(), linkUserId,
    exp: Math.floor(Date.now() / 1000) + FLOW_TTL_SECONDS,
  };
  const url = new URL(provider.authorizationEndpoint);
  for (const [name, value] of Object.entries({
    response_type: "code",
    client_id: settings.clientId,
    redirect_uri: `${publicOrigin(request)}${OIDC_CALLBACK_PATH}`,
    scope: "openid profile email",
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: createHash("sha256").update(flow.verifier).digest("base64url"),
    code_challenge_method: "S256",
  })) url.searchParams.set(name, value);
  const payload = Buffer.from(JSON.stringify(flow)).toString("base64url");
  const signature = flowSignature(database, payload).toString("base64url");
  return { url: url.toString(), cookie: flowCookie(`${payload}.${signature}`, FLOW_TTL_SECONDS, request) };
}

export type OidcIdentity = { issuer: string; subject: string; username: string };

/** Verifies state, exchanges the code, and verifies the ID token. `linkUserId` is null for a sign-in. */
export async function completeOidc(
  request: Request, database: Database.Database,
): Promise<{ identity: OidcIdentity; linkUserId: number | null }> {
  const settings = getOidcSettings(database);
  const secret = clientSecret(database);
  if (!settings.enabled || !secret) throw new OidcError("disabled");
  const flow = readFlow(request, database);
  const query = new URL(request.url).searchParams;
  if (!flow || query.get("state") !== flow.state) throw new OidcError("expired");
  const code = query.get("code");
  if (query.has("error") || !code) throw new OidcError("denied");
  const provider = await discoverProvider(settings.issuer);

  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: `${publicOrigin(request)}${OIDC_CALLBACK_PATH}`,
    code_verifier: flow.verifier,
  });
  const headers: Record<string, string> = { accept: "application/json" };
  if (!provider.postAuth) {
    const encode = (value: string) => new URLSearchParams({ v: value }).toString().slice(2);
    headers.authorization = `Basic ${Buffer.from(`${encode(settings.clientId)}:${encode(secret)}`).toString("base64")}`;
  } else {
    form.set("client_id", settings.clientId);
    form.set("client_secret", secret);
  }
  let idToken: unknown;
  try {
    const response = await fetch(provider.tokenEndpoint, {
      method: "POST", headers, body: form, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    const body = await response.json() as { id_token?: unknown; error?: unknown };
    if (!response.ok) throw new OidcError("invalid", `Token endpoint answered ${response.status} (${String(body?.error).slice(0, 80)}).`);
    idToken = body.id_token;
  } catch (error) {
    if (error instanceof OidcError) throw error;
    throw new OidcError("unavailable", "Token exchange failed.");
  }
  if (typeof idToken !== "string") throw new OidcError("invalid", "Token response has no ID token.");

  try {
    const { payload } = await jwtVerify(idToken, createRemoteJWKSet(new URL(provider.jwksUri), { timeoutDuration: HTTP_TIMEOUT_MS }), {
      issuer: provider.issuer, audience: settings.clientId, algorithms: ID_TOKEN_ALGORITHMS,
      requiredClaims: ["sub", "iat", "exp"], clockTolerance: 30,
    });
    if (typeof payload.sub !== "string" || !payload.sub || payload.nonce !== flow.nonce) throw new Error("nonce mismatch");
    if (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== settings.clientId) throw new Error("azp mismatch");
    const email = typeof payload.email === "string" ? payload.email.split("@")[0] : "";
    const username = typeof payload.preferred_username === "string" ? payload.preferred_username.split("@")[0] : "";
    return { identity: { issuer: provider.issuer, subject: payload.sub, username: username || email }, linkUserId: flow.linkUserId };
  } catch (error) {
    throw new OidcError("invalid", `ID token rejected: ${error instanceof Error ? error.message : "unknown error"}.`);
  }
}

/**
 * Accounts are matched only by (issuer, subject). Usernames and emails are editable on either side,
 * so matching on them would let one person take over or pre-capture another person's account.
 */
export function createIdentityRepository(database: Database.Database) {
  const bySubject = database.prepare("SELECT user_id FROM user_identities WHERE issuer = ? AND subject = ?");
  const byUser = database.prepare("SELECT subject FROM user_identities WHERE issuer = ? AND user_id = ?");
  const insert = database.prepare("INSERT INTO user_identities (issuer, subject, user_id, created_at) VALUES (?, ?, ?, ?)");
  const remove = database.prepare("DELETE FROM user_identities WHERE user_id = ?");
  const users = createUserRepository(database);
  return {
    isLinked(userId: number): boolean {
      return !!byUser.get(getOidcSettings(database).issuer, userId);
    },
    link(identity: OidcIdentity, userId: number): void {
      database.transaction(() => {
        const owner = bySubject.get(identity.issuer, identity.subject) as { user_id: number } | undefined;
        if (owner?.user_id === userId) return;
        if (owner) throw new OidcError("in_use");
        if (byUser.get(identity.issuer, userId)) throw new OidcError("already_linked");
        insert.run(identity.issuer, identity.subject, userId, new Date().toISOString());
      })();
    },
    /** Removes identities of earlier providers too, so switching back cannot revive a disconnected login. */
    unlink(userId: number): void {
      remove.run(userId);
    },
    signIn(identity: OidcIdentity): AuthUser {
      return database.transaction(() => {
        const owner = bySubject.get(identity.issuer, identity.subject) as { user_id: number } | undefined;
        const existing = owner && users.findById(owner.user_id);
        if (existing) return existing;
        if (!getOidcSettings(database).autoCreate) throw new OidcError("unlinked");
        const user = users.createSso(identity.username);
        insert.run(identity.issuer, identity.subject, user.id, new Date().toISOString());
        return user;
      })();
    },
  };
}
