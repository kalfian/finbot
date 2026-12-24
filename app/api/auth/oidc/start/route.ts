import { getDatabase } from "@/lib/db";
import { beginOidc, OidcError } from "@/lib/oidc";
import { publicOrigin } from "@/lib/proof-uploads";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  // The flow cookie must be set on the host that receives the callback. `canonical` prevents a loop behind a Host-rewriting proxy.
  const origin = publicOrigin(request);
  const url = new URL(request.url);
  if ((request.headers.get("host") ?? url.host) !== new URL(origin).host && !url.searchParams.has("canonical")) {
    return new Response(null, { status: 303, headers: {
      Location: `${origin}/api/auth/oidc/start?canonical=1`, "Cache-Control": "no-store",
    } });
  }
  try {
    const { url, cookie } = await beginOidc(request, getDatabase());
    return new Response(null, { status: 303, headers: { Location: url, "Cache-Control": "no-store", "Set-Cookie": cookie } });
  } catch (error) {
    if (!(error instanceof OidcError)) throw error;
    console.error("OIDC start failed:", error.message);
    return new Response(null, { status: 303, headers: {
      Location: `${origin}/login?error=${error.code}`, "Cache-Control": "no-store",
    } });
  }
}
