import { createUserRepository, requireSameOrigin, requireSession } from "@/lib/auth";
import { getDatabase } from "@/lib/db";
import { beginOidc, createIdentityRepository, OidcError } from "@/lib/oidc";
import { publicOrigin } from "@/lib/proof-uploads";

export const runtime = "nodejs";

/** Starts connecting the signed-in account; the password is confirmed so a stolen session cannot add a login method. */
export async function POST(request: Request): Promise<Response> {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const database = getDatabase();
  const auth = requireSession(request, database);
  if ("response" in auth) return auth.response;
  const origin = request.headers.get("origin");
  if (origin && origin !== publicOrigin(request)) {
    return Response.json({ error: `Open Finbot at ${publicOrigin(request)} to connect SSO.` }, { status: 409 });
  }
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "Valid JSON is required." }, { status: 400 }); }
  const password = body && typeof body === "object" && "currentPassword" in body ? body.currentPassword : null;
  if (typeof password !== "string" || createUserRepository(database).authenticate(auth.user.username, password)?.id !== auth.user.id) {
    return Response.json({ error: "Current password is incorrect." }, { status: 400 });
  }
  try {
    const { url, cookie } = await beginOidc(request, database, auth.user.id);
    return Response.json({ authorizationUrl: url }, { headers: { "Cache-Control": "no-store", "Set-Cookie": cookie } });
  } catch (error) {
    if (!(error instanceof OidcError)) throw error;
    return Response.json({ error: error.message }, { status: error.code === "disabled" ? 409 : 502 });
  }
}

export function DELETE(request: Request): Response {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const database = getDatabase();
  const auth = requireSession(request, database);
  if ("response" in auth) return auth.response;
  if (!createUserRepository(database).hasPassword(auth.user.id)) {
    return Response.json({ error: "SSO is this account's only login method." }, { status: 409 });
  }
  createIdentityRepository(database).unlink(auth.user.id);
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
