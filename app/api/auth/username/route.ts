import { requireApiAuth } from "@/lib/api-auth";
import { createUserRepository } from "@/lib/auth";
import { getDatabase } from "@/lib/db";

export const runtime = "nodejs";

export async function PUT(request: Request): Promise<Response> {
  const database = getDatabase();
  const auth = requireApiAuth(request, database, { write: true });
  if ("response" in auth) return auth.response;
  if (auth.credential === "generated") {
    return Response.json({ error: "Username changes require a login JWT." }, { status: 403 });
  }
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "Valid JSON is required." }, { status: 400 }); }
  const username = body && typeof body === "object" && "username" in body ? body.username : null;
  if (typeof username !== "string") return Response.json({ error: "Username is required." }, { status: 400 });
  try {
    const user = createUserRepository(database).changeUsername(auth.user.id, username);
    return Response.json({ user }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Username could not be changed.";
    return Response.json({ error: message }, { status: message.includes("already in use") ? 409 : 400 });
  }
}
