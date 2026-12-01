import { cookies } from "next/headers";
import { getValidAccessToken } from "./session";

const USER = "eh_spotify_user";

function cookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  };
}

export async function getSpotifyUserId(): Promise<string | null> {
  const token = await getValidAccessToken();
  if (!token) return null;
  const store = await cookies();
  const cached = store.get(USER)?.value;
  if (cached && /^[A-Za-z0-9]+$/.test(cached)) return cached;

  const res = await fetch("https://api.spotify.com/v1/me", {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!res.ok) return null;
  const me = (await res.json()) as { id?: string };
  if (!me.id || !/^[A-Za-z0-9]+$/.test(me.id)) return null;
  store.set(USER, me.id, cookieOptions());
  return me.id;
}
