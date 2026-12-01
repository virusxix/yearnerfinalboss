import { NextRequest, NextResponse } from "next/server";
import { getValidAccessToken } from "@/lib/session";

export const dynamic = "force-dynamic";

type CacheEntry = { url: string | null; at: number };
const cache = new Map<string, CacheEntry>();
const TTL_MS = 60 * 60 * 1000;

function norm(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function close(a: string, b: string): boolean {
  if (!a || !b) return false;
  return a === b || a.includes(b) || b.includes(a);
}

function https(url: string | undefined | null): string | null {
  if (!url) return null;
  return url.replace(/^http:\/\//i, "https://");
}

async function fromDeezer(artist: string, track: string): Promise<string | null> {
  const query = `artist:"${artist}" track:"${track}"`;
  const res = await fetch(
    `https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=8`,
    { next: { revalidate: 3600 } }
  );
  if (!res.ok) return null;
  const data = (await res.json()) as {
    data?: { title?: string; preview?: string; artist?: { name?: string } }[];
  };
  const wantArtist = norm(artist.split(",")[0] ?? artist);
  const wantTrack = norm(track);
  for (const hit of data.data ?? []) {
    if (!close(norm(hit.artist?.name ?? ""), wantArtist)) continue;
    if (!close(norm(hit.title ?? ""), wantTrack)) continue;
    const url = https(hit.preview);
    if (url) return url;
  }
  return null;
}

async function fromItunes(artist: string, track: string): Promise<string | null> {
  const term = `${artist.split(",")[0] ?? artist} ${track}`;
  const res = await fetch(
    `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=song&limit=8`,
    { next: { revalidate: 3600 } }
  );
  if (!res.ok) return null;
  const data = (await res.json()) as {
    results?: { artistName?: string; trackName?: string; previewUrl?: string }[];
  };
  const wantArtist = norm(artist.split(",")[0] ?? artist);
  const wantTrack = norm(track);
  for (const hit of data.results ?? []) {
    if (!close(norm(hit.artistName ?? ""), wantArtist)) continue;
    if (!close(norm(hit.trackName ?? ""), wantTrack)) continue;
    const url = https(hit.previewUrl);
    if (url) return url;
  }
  return null;
}

export async function GET(req: NextRequest) {
  const token = await getValidAccessToken();
  if (!token) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const artist = (req.nextUrl.searchParams.get("artist") || "").trim().slice(0, 300);
  const track = (req.nextUrl.searchParams.get("track") || "").trim().slice(0, 300);
  if (!artist || !track) {
    return NextResponse.json({ previewUrl: null });
  }

  const key = `${norm(artist)}|${norm(track)}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < TTL_MS) {
    return NextResponse.json({ previewUrl: cached.url });
  }

  let url: string | null = null;
  try {
    url = (await fromDeezer(artist, track)) ?? (await fromItunes(artist, track));
  } catch {
    url = null;
  }
  cache.set(key, { url, at: Date.now() });
  if (cache.size > 500) {
    const first = cache.keys().next().value;
    if (first) cache.delete(first);
  }
  return NextResponse.json({ previewUrl: url });
}
