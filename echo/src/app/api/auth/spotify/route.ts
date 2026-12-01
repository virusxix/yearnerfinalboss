import { NextResponse } from "next/server";
import { buildAuthorizeUrl } from "@/lib/spotify";
import { cookies } from "next/headers";
import { requestOrigin, spotifyCallbackUrl } from "@/lib/requestOrigin";

export const dynamic = "force-dynamic";

const cookieBase = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: 600,
};

export async function GET(req: Request) {
  const origin = requestOrigin(req);

  if (!process.env.SPOTIFY_CLIENT_ID || !process.env.SPOTIFY_CLIENT_SECRET) {
    const msg = encodeURIComponent(
      "Spotify credentials are not configured. Add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET to your .env.local file."
    );
    return NextResponse.redirect(`${origin}/?error=${msg}`);
  }

  const state = crypto.randomUUID();
  const redirectUri = spotifyCallbackUrl(origin);
  const store = await cookies();
  store.set("eh_oauth_state", state, cookieBase);
  store.set("eh_oauth_redirect", redirectUri, cookieBase);
  const url = buildAuthorizeUrl(state, redirectUri);
  return NextResponse.redirect(url);
}
