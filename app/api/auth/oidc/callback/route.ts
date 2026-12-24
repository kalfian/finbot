import { authenticateSession, createSessionRepository, sessionCookie } from "@/lib/auth";
import { getDatabase } from "@/lib/db";
import { clearFlowCookie, completeOidc, createIdentityRepository, OidcError } from "@/lib/oidc";
import { publicOrigin } from "@/lib/proof-uploads";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  const database = getDatabase();
  const origin = publicOrigin(request);
  const headers = new Headers({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  headers.append("Set-Cookie", clearFlowCookie(request));
  const redirectTo = (path: string) => {
    headers.set("Location", `${origin}${path}`);
    return new Response(null, { status: 303, headers });
  };
  const current = authenticateSession(request, database);
  try {
    const { identity, linkUserId } = await completeOidc(request, database);
    const identities = createIdentityRepository(database);
    if (linkUserId !== null) {
      // The browser must still hold the session that confirmed its password to start the link.
      if (authenticateSession(request, database)?.id !== linkUserId) throw new OidcError("expired");
      identities.link(identity, linkUserId);
      return redirectTo("/account?sso=connected");
    }
    const user = identities.signIn(identity);
    const session = createSessionRepository(database).create(user.id);
    headers.append("Set-Cookie", sessionCookie(session.token, session.expiresAt, origin.startsWith("https:")));
    return redirectTo(user.mustChangePassword ? "/account" : "/");
  } catch (error) {
    if (!(error instanceof OidcError)) throw error;
    console.error("OIDC callback failed:", error.message);
    return redirectTo(`${current ? "/account?sso" : "/login?error"}=${error.code}`);
  }
}
