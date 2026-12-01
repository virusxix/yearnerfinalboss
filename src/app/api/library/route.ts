import { NextResponse } from "next/server";
import { readLibrary, sanitizeLibrary, writeLibrary } from "@/lib/libraryStore";
import { getSpotifyUserId } from "@/lib/spotifyUser";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const userId = await getSpotifyUserId();
  if (!userId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const library = await readLibrary(userId);
  return NextResponse.json(library);
}

export async function PUT(req: Request) {
  const userId = await getSpotifyUserId();
  if (!userId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  const library = sanitizeLibrary(body);
  if (!library) {
    return NextResponse.json({ error: "invalid library" }, { status: 400 });
  }
  await writeLibrary(userId, library);
  return NextResponse.json({ ok: true });
}
