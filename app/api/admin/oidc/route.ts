import { requireSameOrigin, requireSession } from "@/lib/auth";
import { getDatabase } from "@/lib/db";
import { getOidcSettings, saveOidcSettings } from "@/lib/oidc";

export const runtime = "nodejs";

/** The client secret is write-only: responses only say whether one is stored. */
export function GET(request: Request): Response {
  const database = getDatabase();
  const auth = requireSession(request, database, { admin: true });
  if ("response" in auth) return auth.response;
  return Response.json({ settings: getOidcSettings(database) }, { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(request: Request): Promise<Response> {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const database = getDatabase();
  const auth = requireSession(request, database, { admin: true });
  if ("response" in auth) return auth.response;
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "Valid JSON is required." }, { status: 400 }); }
  try {
    return Response.json({ settings: await saveOidcSettings(database, body) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "SSO settings could not be saved." }, { status: 400 });
  }
}
