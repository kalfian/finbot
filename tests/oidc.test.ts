import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import Module from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import { createSessionRepository, createUserRepository, SESSION_COOKIE } from "../lib/auth";

const ORIGIN = "https://finbot.test";
const directory = mkdtempSync(join(tmpdir(), "finbot-oidc-"));
process.env.DATABASE_PATH = join(directory, "oidc.db");
process.env.PUBLIC_BASE_URL = ORIGIN;
const moduleWithResolver = Module as unknown as {
  _resolveFilename: (request: string, parent: unknown, isMain: boolean, options: unknown) => string;
};
const originalResolve = moduleWithResolver._resolveFilename;
moduleWithResolver._resolveFilename = (request, parent, isMain, options) => request === "server-only"
  ? join(process.cwd(), "node_modules/next/dist/compiled/server-only/empty.js")
  : originalResolve(request, parent, isMain, options);

let issuer = "";
let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let otherKeys: Awaited<ReturnType<typeof generateKeyPair>>;
let claims: JWTPayload = {};
let authMethods: string[] | undefined;
let signWithWrongKey = false;
let tokenRequest: { authorization?: string; form: URLSearchParams } | null = null;

const idp = createServer(async (request, response) => {
  const json = (body: unknown) => { response.setHeader("content-type", "application/json"); response.end(JSON.stringify(body)); };
  if (request.url?.endsWith("/.well-known/openid-configuration")) {
    return json({ issuer, authorization_endpoint: `${issuer}authorize`, token_endpoint: `${issuer}token`, token_endpoint_auth_methods_supported: authMethods, jwks_uri: `${issuer}jwks` });
  }
  if (request.url?.endsWith("/jwks")) return json({ keys: [{ ...await exportJWK(keys.publicKey), kid: "k", alg: "RS256" }] });
  if (request.url?.endsWith("/token")) {
    let body = "";
    for await (const chunk of request) body += chunk;
    tokenRequest = { authorization: request.headers.authorization, form: new URLSearchParams(body) };
    const now = Math.floor(Date.now() / 1000);
    const idToken = await new SignJWT({ iss: issuer, aud: "finbot-client", iat: now, exp: now + 60, ...claims })
      .setProtectedHeader({ alg: "RS256", kid: "k" })
      .sign(signWithWrongKey ? otherKeys.privateKey : keys.privateKey);
    return json({ id_token: idToken });
  }
  response.statusCode = 404;
  response.end();
});

async function routes() {
  const [db, admin, start, callback, link, username, login] = await Promise.all([
    import("../lib/db"), import("../app/api/admin/oidc/route"), import("../app/api/auth/oidc/start/route"),
    import("../app/api/auth/oidc/callback/route"), import("../app/api/auth/oidc/link/route"),
    import("../app/api/auth/username/route"), import("../app/api/auth/login/route"),
  ]);
  return { database: db.getDatabase(), admin, start, callback, link, username, login };
}

function call(path: string, method = "GET", cookie = "", body?: unknown, origin = ORIGIN): Request {
  return new Request(`${ORIGIN}${path}`, {
    method, headers: { cookie, origin, host: "finbot.test", "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const cookies = (response: Response) => response.headers.getSetCookie().map((value) => value.split(";")[0]);
const settings = (extra: object = {}) => ({
  enabled: true, issuer, clientId: "finbot-client", clientSecret: "s3cret+/", label: "", autoCreate: false, ...extra,
});

/** Plays the browser: takes the authorization URL and returns to the callback with the provider's code. */
async function returnFrom(url: string, cookie: string, tokenClaims: JWTPayload, query: Record<string, string> = {}) {
  const { callback } = await routes();
  const authorization = new URL(url);
  claims = { nonce: authorization.searchParams.get("nonce")!, ...tokenClaims };
  const params = new URLSearchParams({ code: "code", state: authorization.searchParams.get("state")!, ...query });
  return callback.GET(call(`/api/auth/oidc/callback?${params}`, "GET", cookie));
}

async function signIn(tokenClaims: JWTPayload, query?: Record<string, string>) {
  const { start } = await routes();
  const started = await start.GET(call("/api/auth/oidc/start"));
  return returnFrom(started.headers.get("location")!, cookies(started)[0], tokenClaims, query);
}

let adminCookie = "";
let userCookie = "";

before(async () => {
  [keys, otherKeys] = await Promise.all([generateKeyPair("RS256"), generateKeyPair("RS256")]);
  await new Promise<void>((resolve) => idp.listen(0, "127.0.0.1", resolve));
  issuer = `http://127.0.0.1:${(idp.address() as AddressInfo).port}/application/o/finbot/`;
  const { database } = await routes();
  const users = createUserRepository(database);
  users.changePassword(1, "123456", "adminsecure123");
  const user = users.create("siti", "temporary123");
  users.changePassword(user.id, "temporary123", "sitisecure123");
  const sessions = createSessionRepository(database);
  adminCookie = `${SESSION_COOKIE}=${sessions.create(1).token}`;
  userCookie = `${SESSION_COOKIE}=${sessions.create(user.id).token}`;
});

after(() => {
  idp.close();
  idp.closeAllConnections();
  moduleWithResolver._resolveFilename = originalResolve;
  rmSync(directory, { recursive: true, force: true });
});

test("username can be edited, stays unique ignoring case, and works for the next login", async () => {
  const { username, login } = await routes();
  const change = (value: unknown, cookie = userCookie, origin = ORIGIN) =>
    username.PUT(call("/api/auth/username", "PUT", cookie, { username: value }, origin));
  assert.equal((await change("ADMIN")).status, 409);
  assert.equal((await change("no spaces")).status, 400);
  assert.equal((await change("siti2", "")).status, 401);
  assert.equal((await change("siti2", userCookie, "https://attacker.example")).status, 403);
  assert.equal((await change("Siti")).status, 200, "changing only the case of your own name is allowed");
  const renamed = await change(" siti.new ");
  assert.equal((await renamed.json()).user.username, "siti.new");
  const attempt = (name: string) => login.POST(call("/api/auth/login", "POST", "", { username: name, password: "sitisecure123" }));
  assert.equal((await attempt("siti")).status, 401);
  assert.equal((await attempt("siti.new")).status, 200);
});

test("only an administrator can configure SSO and the secret is never returned", async () => {
  const { admin, start } = await routes();
  assert.match((await start.GET(call("/api/auth/oidc/start"))).headers.get("location")!, /\/login\?error=disabled$/);
  assert.equal(admin.GET(call("/api/admin/oidc", "GET", userCookie)).status, 403);
  const put = (body: unknown, cookie = adminCookie, origin = ORIGIN) => admin.PUT(call("/api/admin/oidc", "PUT", cookie, body, origin));
  assert.equal((await put(settings(), userCookie)).status, 403);
  assert.equal((await put(settings(), adminCookie, "https://attacker.example")).status, 403);
  assert.equal((await put(settings({ issuer: "http://idp.example/" }))).status, 400);
  assert.equal((await put(settings({ clientSecret: "" }))).status, 400);
  assert.equal((await put(settings({ issuer: "http://127.0.0.1:1/" }))).status, 400, "an unreachable provider cannot be enabled");
  const saved = await put(settings({ issuer: issuer.slice(0, -1) }));
  const text = await saved.text();
  assert.equal(saved.status, 200, text);
  assert.ok(!text.includes("s3cret"));
  assert.equal(JSON.parse(text).settings.issuer, issuer, "the provider's own issuer spelling is stored");
  assert.equal((await put(settings({ clientSecret: "" }))).status, 200, "a blank secret keeps the stored one");
  assert.equal((await put(settings({ clientSecret: "", issuer: `${issuer}other/` }))).status, 400, "a new issuer needs its own secret");
});

test("an unlinked identity is refused, then signs in after the account connects it", async () => {
  const { link, login } = await routes();
  const refused = await signIn({ sub: "siti-sub", preferred_username: "siti.new" });
  assert.equal(refused.headers.get("location"), `${ORIGIN}/login?error=unlinked`, "a matching username is not enough");
  assert.ok(!cookies(refused).some((cookie) => cookie.startsWith(SESSION_COOKIE)));

  assert.equal((await link.POST(call("/api/auth/oidc/link", "POST", userCookie, { currentPassword: "wrong" }))).status, 400);
  const started = await link.POST(call("/api/auth/oidc/link", "POST", userCookie, { currentPassword: "sitisecure123" }));
  const { authorizationUrl } = await started.json();
  const flow = cookies(started)[0];
  const stolen = await returnFrom(authorizationUrl, `${flow}; ${adminCookie}`, { sub: "siti-sub" });
  assert.match(stolen.headers.get("location")!, /sso=expired$/, "another session cannot finish the link");
  const linked = await returnFrom(authorizationUrl, `${flow}; ${userCookie}`, { sub: "siti-sub" });
  assert.equal(linked.headers.get("location"), `${ORIGIN}/account?sso=connected`);

  const done = await signIn({ sub: "siti-sub" });
  assert.equal(done.headers.get("location"), `${ORIGIN}/`);
  const session = done.headers.getSetCookie().find((cookie) => cookie.startsWith(SESSION_COOKIE))!;
  assert.match(session, /HttpOnly; SameSite=Lax.*; Secure/);
  const { database } = await routes();
  assert.equal(createSessionRepository(database).verify(session.split(";")[0].split("=")[1])?.username, "siti.new");
  assert.equal(tokenRequest!.authorization, `Basic ${Buffer.from("finbot-client:s3cret%2B%2F").toString("base64")}`);
  assert.equal(tokenRequest!.form.get("redirect_uri"), `${ORIGIN}/api/auth/oidc/callback`);

  const adminStart = await link.POST(call("/api/auth/oidc/link", "POST", adminCookie, { currentPassword: "adminsecure123" }));
  const taken = await returnFrom((await adminStart.json()).authorizationUrl, `${cookies(adminStart)[0]}; ${adminCookie}`, { sub: "siti-sub" });
  assert.match(taken.headers.get("location")!, /sso=in_use$/);

  const backup = await login.POST(call("/api/auth/login", "POST", "", { username: "siti.new", password: "sitisecure123" }));
  assert.equal(backup.status, 200, "password login keeps working while SSO is enabled");
  assert.equal(link.DELETE(call("/api/auth/oidc/link", "DELETE", userCookie)).status, 204);
  assert.match((await signIn({ sub: "siti-sub" })).headers.get("location")!, /error=unlinked$/);
});

test("the callback rejects forged, replayed, or mismatched responses", async () => {
  const { start, callback } = await routes();
  const started = await start.GET(call("/api/auth/oidc/start"));
  const url = new URL(started.headers.get("location")!);
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  const outcome = (response: Response) => new URL(response.headers.get("location")!).searchParams.get("error");
  const flow = cookies(started)[0];
  assert.equal(outcome(await callback.GET(call(`/api/auth/oidc/callback?code=x&state=${url.searchParams.get("state")}`))), "expired", "no cookie");
  assert.equal(outcome(await returnFrom(url.href, `${flow}x`.replace("=e", "=f"), { sub: "a" })), "expired", "tampered cookie");
  assert.equal(outcome(await signIn({ sub: "a" }, { state: "other" })), "expired");
  assert.equal(outcome(await signIn({ sub: "a" }, { error: "access_denied" })), "denied");
  assert.equal(outcome(await signIn({ sub: "a", nonce: "other" })), "invalid");
  assert.equal(outcome(await signIn({ sub: "a", aud: "other-client" })), "invalid");
  assert.equal(outcome(await signIn({ sub: "a", iss: "https://evil.example/" })), "invalid");
  assert.equal(outcome(await signIn({ sub: "a", exp: 1 })), "invalid");
  signWithWrongKey = true;
  assert.equal(outcome(await signIn({ sub: "a" })), "invalid");
  signWithWrongKey = false;
  const good = await start.GET(call("/api/auth/oidc/start"));
  await returnFrom(good.headers.get("location")!, cookies(good)[0], { sub: "a" });
  assert.equal(createHash("sha256").update(tokenRequest!.form.get("code_verifier")!).digest("base64url"),
    new URL(good.headers.get("location")!).searchParams.get("code_challenge"));
});

test("automatic accounts are standard, get a free username, and have no password", async () => {
  const { admin, link, login, database } = await routes();
  assert.equal((await admin.PUT(call("/api/admin/oidc", "PUT", adminCookie, settings({ autoCreate: true })))).status, 200);
  const sessionOf = (response: Response) => cookies(response).find((cookie) => cookie.startsWith(SESSION_COOKIE))!;
  const first = sessionOf(await signIn({ sub: "new-sub", preferred_username: "Admin" }));
  const user = createSessionRepository(database).verify(first.split("=")[1])!;
  assert.deepEqual([user.username, user.role, user.mustChangePassword], ["Admin-2", "user", false]);
  const again = createSessionRepository(database).verify(sessionOf(await signIn({ sub: "new-sub", preferred_username: "renamed" })).split("=")[1])!;
  assert.equal(again.id, user.id);
  assert.equal((await login.POST(call("/api/auth/login", "POST", "", { username: "Admin-2", password: "sso-only" }))).status, 401);
  assert.equal(link.DELETE(call("/api/auth/oidc/link", "DELETE", first)).status, 409);
});

test("provider changes cannot lock out SSO-only accounts, mix secrets, or revive a disconnected login", async () => {
  const { admin, link, database } = await routes();
  const put = (body: unknown) => admin.PUT(call("/api/admin/oidc", "PUT", adminCookie, body));
  const other = settings({ enabled: false, issuer: "https://other.example/", clientSecret: "other" });
  const blocked = await put(other);
  assert.equal(blocked.status, 400);
  assert.match((await blocked.json()).error, /locked out/);

  assert.equal((await put(settings({ enabled: false, issuer: issuer.slice(0, -1) }))).status, 200);
  assert.equal((await (await admin.GET(call("/api/admin/oidc", "GET", adminCookie))).json()).settings.issuer, issuer);
  database.prepare("INSERT INTO user_identities VALUES ('https://earlier.example/', 'x', 1, '')").run();
  assert.equal(link.DELETE(call("/api/auth/oidc/link", "DELETE", adminCookie)).status, 204);
  assert.equal(database.prepare("SELECT 1 FROM user_identities WHERE user_id = 1").get(), undefined);

  database.prepare("DELETE FROM user_identities").run();
  const slow = put(settings({ clientSecret: "" }));
  assert.equal((await put(other)).status, 200);
  assert.equal((await slow).status, 400, "a save overtaken by another provider is refused");
  assert.equal((await put(settings())).status, 200);
});

test("sign-in starts on the public host, posts the secret when offered, and survives malformed input", async () => {
  const { start, callback, link } = await routes();
  const lan = (query = "") => start.GET(new Request(`http://10.0.0.1:3000/api/auth/oidc/start${query}`, { headers: { host: "10.0.0.1:3000" } }));
  assert.equal((await lan()).headers.get("location"), `${ORIGIN}/api/auth/oidc/start?canonical=1`);
  assert.ok((await lan("?canonical=1")).headers.get("location")!.startsWith(issuer));
  const wrongHost = await link.POST(new Request("http://10.0.0.1:3000/api/auth/oidc/link", {
    method: "POST", headers: { host: "10.0.0.1:3000", origin: "http://10.0.0.1:3000", cookie: adminCookie }, body: "{}",
  }));
  assert.equal(wrongHost.status, 409);
  authMethods = ["client_secret_basic", "client_secret_post"];
  assert.match((await signIn({ sub: "nobody" })).headers.get("location")!, /unlinked$/);
  assert.equal(tokenRequest!.authorization, undefined);
  assert.equal(tokenRequest!.form.get("client_secret"), "s3cret+/");
  assert.match((await signIn({ sub: 5 as unknown as string })).headers.get("location")!, /invalid$/);
  assert.equal((await callback.GET(call("/api/auth/oidc/callback", "GET", `${SESSION_COOKIE}=%`))).status, 303);
});
