import { mkdir, readFile, rename, writeFile } from "fs/promises";
import path from "path";
import type { JournalEntry, Whisper } from "@/store/useEchoStore";

export type UserLibrary = {
  entries: JournalEntry[];
  whispers: Whisper[];
};

const EMPTY: UserLibrary = { entries: [], whispers: [] };
const MAX_ITEMS = 400;

function libraryPath(userId: string) {
  if (!/^[A-Za-z0-9]+$/.test(userId)) {
    throw new Error("bad user id");
  }
  return path.join(process.cwd(), "data", "libraries", `${userId}.json`);
}

export async function readLibrary(userId: string): Promise<UserLibrary> {
  try {
    const raw = await readFile(libraryPath(userId), "utf8");
    const parsed = JSON.parse(raw) as Partial<UserLibrary>;
    return {
      entries: Array.isArray(parsed.entries) ? parsed.entries.slice(0, MAX_ITEMS) : [],
      whispers: Array.isArray(parsed.whispers) ? parsed.whispers.slice(0, MAX_ITEMS) : [],
    };
  } catch {
    return EMPTY;
  }
}

export async function writeLibrary(userId: string, library: UserLibrary): Promise<void> {
  const file = libraryPath(userId);
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  const body = JSON.stringify({
    entries: library.entries.slice(0, MAX_ITEMS),
    whispers: library.whispers.slice(0, MAX_ITEMS),
  });
  await writeFile(tmp, body, "utf8");
  await rename(tmp, file);
}

function clip(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function optional(value: unknown, max: number): string | undefined {
  const text = clip(value, max);
  return text || undefined;
}

export function sanitizeLibrary(input: unknown): UserLibrary | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as { entries?: unknown; whispers?: unknown };
  if (!Array.isArray(raw.entries) || !Array.isArray(raw.whispers)) return null;
  if (raw.entries.length > MAX_ITEMS || raw.whispers.length > MAX_ITEMS) return null;

  const entries: JournalEntry[] = [];
  for (const item of raw.entries) {
    if (!item || typeof item !== "object") return null;
    const row = item as Record<string, unknown>;
    const id = clip(row.id, 80);
    const songTitle = clip(row.songTitle, 300);
    const artist = clip(row.artist, 300);
    const lyricLine = clip(row.lyricLine, 2000);
    const trackUri = clip(row.trackUri, 200);
    const capturedAt = clip(row.capturedAt, 40);
    const positionMs = typeof row.positionMs === "number" && Number.isFinite(row.positionMs)
      ? Math.max(0, Math.floor(row.positionMs))
      : 0;
    if (!id || !songTitle || !trackUri || !capturedAt) return null;
    entries.push({
      id,
      songTitle,
      artist,
      lyricLine,
      positionMs,
      trackUri,
      capturedAt,
      weather: optional(row.weather, 120),
      forWhom: optional(row.forWhom, 200),
      feeling: optional(row.feeling, 500),
    });
  }

  const whispers: Whisper[] = [];
  for (const item of raw.whispers) {
    if (!item || typeof item !== "object") return null;
    const row = item as Record<string, unknown>;
    const id = clip(row.id, 80);
    const songId = clip(row.songId, 80);
    const songTitle = clip(row.songTitle, 300);
    const artist = clip(row.artist, 300);
    const trackUri = clip(row.trackUri, 200);
    const forWhom = clip(row.forWhom, 200);
    const note = clip(row.note, 2000);
    const createdAt = clip(row.createdAt, 40);
    const positionMs = typeof row.positionMs === "number" && Number.isFinite(row.positionMs)
      ? Math.max(0, Math.floor(row.positionMs))
      : 0;
    if (!id || !songId || !songTitle || !trackUri || !createdAt) return null;
    whispers.push({
      id,
      songId,
      songTitle,
      artist,
      trackUri,
      forWhom,
      note,
      lyricLine: optional(row.lyricLine, 2000),
      positionMs,
      createdAt,
    });
  }

  return { entries, whispers };
}
