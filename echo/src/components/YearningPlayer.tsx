"use client";

import dynamic from "next/dynamic";
import { AnimatePresence, motion } from "framer-motion";
import { useCallback, useEffect, useRef, useState, memo } from "react";
import { useRouter } from "next/navigation";
import { extractDominantColors } from "@/lib/extractColors";
import { lineIndexAtTime, type LyricLine } from "@/lib/lyricSync";
import {
  useSpotifyWebPlayer,
  type PlayerSnapshot,
  type PlaybackContext,
} from "@/hooks/useSpotifyWebPlayer";
import { useEchoStore, type JournalEntry } from "@/store/useEchoStore";
import { useLibrarySync } from "@/hooks/useLibrarySync";
import { FilmGrain } from "./FilmGrain";
import { LivingAlbumArt } from "./LivingAlbumArt";
import { DualLyric } from "./DualLyric";
import {
  CaptureModal,
  type LyricCaptureContext,
  type PendingCapture,
} from "./CaptureModal";
import { NoteRecall } from "./NoteRecall";

const MeshGradient = dynamic(
  () => import("./MeshGradient").then((m) => m.MeshGradient),
  { ssr: false, loading: () => null }
);
const JournalPanel = dynamic(
  () => import("./JournalPanel").then((m) => m.JournalPanel),
  { ssr: false, loading: () => null }
);
const PlaylistPanel = dynamic<{
  deviceId: string | null;
  performanceMode?: boolean;
  preparePlayback?: () => Promise<void>;
}>(
  () => import("./PlaylistPanel").then((m) => m.PlaylistPanel),
  { ssr: false, loading: () => null }
);

const NO_LYRICS: LyricLine[] = [
  { time: 0, text: "No lyrics available for this track." },
];

function mapApiToSnapshot(data: {
  is_playing?: boolean;
  progress_ms?: number;
  context?: { uri?: string; type?: string } | null;
  item?: {
    id: string;
    uri: string;
    name: string;
    duration_ms?: number;
    artists?: { name: string }[];
    album?: { images?: { url: string }[] };
  } | null;
}): PlayerSnapshot | null {
  const item = data.item;
  if (!item) return null;
  const img =
    item.album?.images?.[0]?.url ?? item.album?.images?.[1]?.url ?? null;
  const ctx: PlaybackContext = data.context?.uri
    ? { uri: data.context.uri, type: data.context.type ?? "playlist" }
    : null;
  return {
    track: {
      id: item.id,
      uri: item.uri,
      name: item.name,
      artists: (item.artists || []).map((a) => a.name).join(", "),
      image: img,
      durationMs: item.duration_ms ?? 0,
    },
    positionMs: data.progress_ms ?? 0,
    isPlaying: Boolean(data.is_playing),
    context: ctx,
  };
}

function snapshotsEqual(a: PlayerSnapshot | null, b: PlayerSnapshot | null) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.track?.id === b.track?.id &&
    a.positionMs === b.positionMs &&
    a.isPlaying === b.isPlaying
  );
}

async function fetchWeatherSummary(): Promise<string | undefined> {
  try {
    const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error("no_geo"));
        return;
      }
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        timeout: 5000,
        maximumAge: 600_000,
      });
    });
    const r = await fetch(
      `/api/weather?lat=${pos.coords.latitude}&lon=${pos.coords.longitude}`
    );
    const j = (await r.json()) as { summary?: string };
    return j.summary;
  } catch {
    const r = await fetch("/api/weather");
    const j = (await r.json()) as { summary?: string };
    return j.summary;
  }
}

function formatMs(ms: number) {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, "0")}`;
}

/* ── Progress bar ── */
const ProgressBar = memo(function ProgressBar({
  posRef,
  durationMs,
  onSeek,
}: {
  posRef: React.RefObject<number>;
  durationMs: number;
  onSeek: (ms: number) => void;
}) {
  const rangeRef = useRef<HTMLInputElement>(null);
  const startRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (durationMs <= 0) return;
    let raf: number;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const pos = posRef.current ?? 0;
      const pct = Math.min(100, (pos / durationMs) * 100);
      if (rangeRef.current) {
        rangeRef.current.value = String(pct);
        rangeRef.current.style.setProperty("--p", `${pct}%`);
      }
      if (startRef.current) startRef.current.textContent = formatMs(pos);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [durationMs, posRef]);

  const onChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const ms = (Number(e.target.value) / 100) * durationMs;
      onSeek(ms);
    },
    [durationMs, onSeek]
  );

  return (
    <div className="flex w-full items-center gap-3 font-sans text-[11px] tabular-nums text-white/50">
      <span ref={startRef} className="w-8 text-left">
        0:00
      </span>
      <input
        ref={rangeRef}
        type="range"
        min={0}
        max={100}
        step={0.2}
        defaultValue={0}
        onChange={onChange}
        aria-label="Seek"
        className="eh-range flex-1"
      />
      <span className="w-8 text-right">{formatMs(durationMs)}</span>
    </div>
  );
});

/* ── Main player ── */
export function YearningPlayer() {
  const router = useRouter();
  const addEntry = useEchoStore((s) => s.addEntry);
  const performanceMode = useEchoStore((s) => s.performanceMode);
  useLibrarySync();

  const {
    deviceId,
    ready,
    sdkError,
    snapshot,
    togglePlay,
    playOnDevice,
    preparePlayback,
    next,
    prev,
    seek,
    volume,
    setVolume,
  } = useSpotifyWebPlayer();

  const [remote, setRemote] = useState<PlayerSnapshot | null>(null);
  const [colors, setColors] = useState<string[]>([
    "#1a1025",
    "#2d1f3d",
    "#0d1a2b",
    "#3d2438",
  ]);
  const [lyricsOn, setLyricsOn] = useState(true);
  const [lines, setLines] = useState<LyricLine[]>([]);
  const [lineIdx, setLineIdx] = useState(-1);
  const displayPosRef = useRef(0);
  const lastTick = useRef(Date.now());

  const active = snapshot.track ? snapshot : remote;

  const [contextName, setContextName] = useState<string | null>(null);
  const contextCacheRef = useRef<Map<string, string>>(new Map());

  const contextUri = active?.context?.uri ?? null;
  useEffect(() => {
    if (!contextUri) { setContextName(null); return; }

    const cached = contextCacheRef.current.get(contextUri);
    if (cached) { setContextName(cached); return; }

    if (!contextUri.startsWith("spotify:playlist:")) {
      const type = contextUri.split(":")[1] ?? "context";
      setContextName(type.charAt(0).toUpperCase() + type.slice(1));
      return;
    }

    const playlistId = contextUri.split(":")[2];
    if (!playlistId) return;

    let cancelled = false;
    (async () => {
      try {
        const r = await fetch("/api/spotify/playlists", { cache: "no-store" });
        if (!r.ok) return;
        const data = (await r.json()) as { playlists: { id: string; name: string; uri: string }[] };
        for (const p of data.playlists) {
          contextCacheRef.current.set(p.uri, p.name);
        }
        if (!cancelled) {
          setContextName(contextCacheRef.current.get(contextUri) ?? "Playlist");
        }
      } catch { /* ignore */ }
    })();
    return () => { cancelled = true; };
  }, [contextUri]);

  const lastRemoteRef = useRef<PlayerSnapshot | null>(null);
  useEffect(() => {
    let mounted = true;
    let abortCtrl: AbortController | null = null;
    const poll = async () => {
      try {
        abortCtrl?.abort();
        abortCtrl = new AbortController();
        const r = await fetch("/api/spotify/current", {
          cache: "no-store",
          signal: abortCtrl.signal,
        });
        if (!r.ok) return;
        const data = await r.json();
        const mapped = mapApiToSnapshot(data);
        if (!snapshotsEqual(lastRemoteRef.current, mapped)) {
          lastRemoteRef.current = mapped;
          if (mounted) setRemote(mapped);
        }
      } catch {
        /* ignore */
      }
    };
    void poll();
    const id = window.setInterval(
      () => void poll(),
      snapshot.track ? 9000 : 3500
    );
    return () => {
      mounted = false;
      clearInterval(id);
      abortCtrl?.abort();
    };
  }, [snapshot.track]);

  useEffect(() => {
    displayPosRef.current = active?.positionMs ?? 0;
    lastTick.current = Date.now();
  }, [active?.positionMs, active?.track?.id]);

  useEffect(() => {
    const durationMs = active?.track?.durationMs ?? 0;
    const trackId = active?.track?.id;
    if (!trackId || durationMs <= 0) return;

    let raf: number;
    let prevIdx = -1;

    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (active?.isPlaying) {
        const now = Date.now();
        const dt = now - lastTick.current;
        lastTick.current = now;
        displayPosRef.current = Math.min(
          displayPosRef.current + dt,
          durationMs
        );
      }
      const tSec = displayPosRef.current / 1000;
      const idx = lineIndexAtTime(lines, tSec);
      if (idx !== prevIdx) {
        prevIdx = idx;
        setLineIdx(idx);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active?.isPlaying, active?.track?.id, active?.track?.durationMs, lines]);

  useEffect(() => {
    const trackId = active?.track?.id;
    const trackName = active?.track?.name;
    const trackArtists = active?.track?.artists;
    if (!trackId || !trackName) {
      setLines([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const r = await fetch(
        `/api/lyrics?artist=${encodeURIComponent(trackArtists ?? "")}&track=${encodeURIComponent(trackName)}&trackId=${encodeURIComponent(trackId)}`
      );
      const j = (await r.json()) as {
        lines?: LyricLine[];
      };
      if (cancelled) return;
      setLines(j.lines?.length ? j.lines : NO_LYRICS);
    })();
    return () => {
      cancelled = true;
    };
  }, [active?.track?.id, active?.track?.name, active?.track?.artists]);

  useEffect(() => {
    const url = active?.track?.image;
    if (!url) return;
    let cancelled = false;
    void extractDominantColors(url).then((c) => {
      if (!cancelled) setColors(c);
    });
    return () => {
      cancelled = true;
    };
  }, [active?.track?.image]);

  const prevLine =
    lineIdx > 0 && lines[lineIdx - 1] ? lines[lineIdx - 1]!.text : null;
  const currentLine =
    lineIdx >= 0 && lines[lineIdx] ? lines[lineIdx]!.text : null;
  const nextLine =
    lineIdx >= 0 && lines[lineIdx + 1] ? lines[lineIdx + 1]!.text : null;
  const afterNextLine =
    lineIdx >= 0 && lines[lineIdx + 2] ? lines[lineIdx + 2]!.text : null;

  const onSeek = useCallback(
    (ms: number) => {
      displayPosRef.current = ms;
      seek(ms);
      void fetch("/api/spotify/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "seek",
          position_ms: ms,
          device_id: deviceId,
        }),
      });
    },
    [seek, deviceId]
  );

  const [pendingCapture, setPendingCapture] = useState<PendingCapture | null>(null);

  const captureLine = useCallback(async (ctx: LyricCaptureContext) => {
    const line = ctx.line?.trim();
    if (!active?.track || !line) return;
    let weather: string | undefined;
    try {
      weather = await fetchWeatherSummary();
    } catch {
      weather = undefined;
    }
    setPendingCapture({
      lyricLine: line,
      adjacentPrevLine: ctx.prevLine?.trim() || undefined,
      adjacentNextLine: ctx.nextLine?.trim() || undefined,
      songTitle: active.track.name,
      artist: active.track.artists,
      trackUri: active.track.uri,
      positionMs: Math.floor(displayPosRef.current),
      weather,
    });
  }, [active?.track]);

  const handleCaptureSave = useCallback(
    (data: PendingCapture & { forWhom?: string; feeling?: string }) => {
      addEntry({
        songTitle: data.songTitle,
        artist: data.artist,
        lyricLine: data.lyricLine,
        positionMs: data.positionMs,
        trackUri: data.trackUri,
        capturedAt: new Date().toISOString(),
        weather: data.weather,
        forWhom: data.forWhom,
        feeling: data.feeling,
      });
    },
    [addEntry]
  );

  const handleCaptureClose = useCallback(() => {
    setPendingCapture(null);
  }, []);

  const onJournalReplay = useCallback(
    async (entry: JournalEntry) => {
      await playOnDevice({
        uri: entry.trackUri,
        position_ms: entry.positionMs,
      });
    },
    [playOnDevice]
  );

  const onSeekReplay = useCallback(
    async (trackUri: string, positionMs: number) => {
      await playOnDevice({
        uri: trackUri,
        position_ms: positionMs,
      });
    },
    [playOnDevice]
  );

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/");
    router.refresh();
  };

  const trackImage = active?.track?.image ?? null;
  const durationMs = active?.track?.durationMs ?? 0;

  return (
    <motion.div
      className="relative min-h-screen overflow-x-hidden"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 1.1, ease: [0.22, 1, 0.36, 1] }}
    >
      <MeshGradient colors={colors} reducedMotion={performanceMode} />
      <FilmGrain staticOnly={performanceMode} />

      {/* Note Recall — resurfaces captured journal notes for the current song */}
      <NoteRecall
        songId={active?.track?.id ?? null}
        currentPosMs={displayPosRef}
        onSeek={onSeekReplay}
      />

      <header className="fixed inset-x-0 top-0 z-40 flex items-center justify-between gap-3 px-4 pt-[max(0.9rem,env(safe-area-inset-top))] sm:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <p className="hidden pr-1 font-serif text-[15px] tracking-wide text-white/80 sm:block">
            Echo &amp; Haze
          </p>
          <button type="button" onClick={() => void logout()} className="eh-chip">
            Leave
          </button>
          <PlaylistPanel
            deviceId={deviceId}
            performanceMode={performanceMode}
            preparePlayback={preparePlayback}
          />
        </div>
        <JournalPanel deviceId={deviceId} onReplay={onJournalReplay} />
      </header>

      {/* Main content area */}
      <div className="relative z-10 flex w-full flex-col items-center px-5 pb-64 pt-24 sm:min-h-screen sm:justify-center sm:px-6 sm:pb-52">
        {!active?.track ? (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8 }}
            className="w-full max-w-md rounded-[1.75rem] border border-white/10 bg-white/[0.05] px-6 py-8 text-center shadow-[0_24px_80px_rgba(0,0,0,0.28)] backdrop-blur-xl sm:px-8"
          >
            <p className="font-sans text-[11px] uppercase tracking-[0.28em] text-white/40">
              This tab
            </p>
            <p className="mt-3 font-serif text-3xl leading-tight text-white/90">
              Nothing is playing yet.
            </p>
            <p className="mt-4 font-sans text-sm leading-relaxed text-white/55">
              Start audio in this browser, or open Playlists and choose a song.
              Full playback needs Spotify Premium on a computer, in Chrome, Edge,
              or Firefox.
            </p>
            <button
              type="button"
              onClick={() => void togglePlay()}
              className="eh-primary mt-7"
            >
              Play here
            </button>
            {!sdkError && !ready ? (
              <p className="mt-4 flex items-center justify-center gap-2 font-sans text-xs text-white/40">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-violet-200/80" />
                Waking the web player
              </p>
            ) : null}
          </motion.div>
        ) : (
          <>
            {trackImage ? (
              <LivingAlbumArt
                image={trackImage}
                colors={colors}
                lyricsAmbient={lyricsOn}
              />
            ) : null}

            {trackImage && lyricsOn ? (
              <div
                className="pointer-events-none fixed inset-0 -z-[6]"
                style={{
                  background: `radial-gradient(ellipse 95% 72% at 50% 36%, ${colors[0] ?? "#1a1025"}26, transparent 58%)`,
                }}
                aria-hidden
              />
            ) : null}

            <AnimatePresence mode="wait">
              {contextName ? (
                <motion.p
                  key={contextName}
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 4 }}
                  transition={{ duration: 0.6 }}
                  className="mb-4 font-sans text-[11px] uppercase tracking-[0.28em] text-violet-100/55"
                >
                  Playing from <span className="text-violet-100/80">{contextName}</span>
                </motion.p>
              ) : null}
            </AnimatePresence>

            <p className="mb-2 max-w-xl text-center font-sans text-[11px] uppercase tracking-[0.28em] text-white/45">
              {active.track.artists}
            </p>
            <h2 className="mb-7 max-w-xl text-balance text-center font-serif text-2xl leading-tight text-white/90 sm:text-3xl">
              {active.track.name}
            </h2>

            {lyricsOn && (
              <DualLyric
                lineIdx={lineIdx}
                prevText={prevLine}
                text={currentLine}
                nextText={nextLine}
                afterNextText={afterNextLine}
                trackId={active.track.id}
                reducedMotion={performanceMode}
                onCapture={(ctx) => void captureLine(ctx)}
              />
            )}
          </>
        )}
      </div>

      <div className="fixed inset-x-0 bottom-0 z-30 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
        <div className="eh-dock mx-auto flex w-full max-w-xl flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <p className="min-w-0 truncate font-sans text-xs text-white/45">
              {active?.track ? active.track.artists : ready ? "Ready in this tab" : "Connecting"}
            </p>
            <button
              type="button"
              onClick={() => setLyricsOn((v) => !v)}
              aria-pressed={lyricsOn}
              className={`eh-chip shrink-0 ${lyricsOn ? "" : "text-white/45"}`}
            >
              {lyricsOn ? "Lyrics" : "Lyrics off"}
            </button>
          </div>

          {active?.track ? (
            <ProgressBar
              posRef={displayPosRef}
              durationMs={durationMs}
              onSeek={onSeek}
            />
          ) : null}
          {sdkError ? (
            <p className="rounded-2xl border border-amber-200/20 bg-amber-200/10 px-3 py-2 text-center font-sans text-xs leading-relaxed text-amber-100/90">
              {sdkError}
            </p>
          ) : null}
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
            <label className="flex min-w-0 items-center gap-2 text-white/55">
              <span className="sr-only">Volume</span>
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4 shrink-0" aria-hidden>
                <path d="M13.5 4.06c0-1.336-1.616-2.005-2.56-1.06l-4.5 4.5H4.508c-1.141 0-2.318.664-2.66 1.905A9.76 9.76 0 0 0 1.5 12c0 .898.121 1.768.35 2.595.341 1.24 1.518 1.905 2.659 1.905h1.93l4.5 4.5c.945.945 2.561.276 2.561-1.06V4.06Z" />
              </svg>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={Math.round(volume * 100)}
                aria-label="Volume"
                onChange={(e) => setVolume(Number(e.target.value) / 100)}
                className="eh-range w-full max-w-28"
                style={{ ["--p" as string]: `${Math.round(volume * 100)}%` }}
              />
            </label>

            <div className="flex items-center gap-1 sm:gap-2">
              <button
                type="button"
                aria-label="Previous"
                onClick={() => void prev()}
                className="eh-icon"
              >
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5">
                  <path d="M9.195 18.44c1.25.714 2.805-.189 2.805-1.629v-2.34l6.945 3.968c1.25.715 2.805-.188 2.805-1.628V7.19c0-1.44-1.555-2.343-2.805-1.628L12 9.54V7.19c0-1.44-1.555-2.343-2.805-1.628l-7.108 4.061c-1.26.72-1.26 2.536 0 3.256l7.108 4.061Z" />
                </svg>
              </button>
              <button
                type="button"
                aria-label={snapshot.isPlaying ? "Pause" : "Play here"}
                onClick={() => void togglePlay()}
                className="eh-play"
              >
                {snapshot.isPlaying ? (
                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5">
                    <path fillRule="evenodd" d="M6.75 5.25a.75.75 0 0 1 .75-.75H9a.75.75 0 0 1 .75.75v13.5a.75.75 0 0 1-.75.75H7.5a.75.75 0 0 1-.75-.75V5.25Zm7.5 0A.75.75 0 0 1 15 4.5h1.5a.75.75 0 0 1 .75.75v13.5a.75.75 0 0 1-.75.75H15a.75.75 0 0 1-.75-.75V5.25Z" clipRule="evenodd" />
                  </svg>
                ) : (
                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="ml-0.5 h-5 w-5">
                    <path fillRule="evenodd" d="M4.5 5.653c0-1.427 1.529-2.33 2.779-1.643l11.54 6.347c1.295.712 1.295 2.573 0 3.286L7.28 19.99c-1.25.687-2.779-.217-2.779-1.643V5.653Z" clipRule="evenodd" />
                  </svg>
                )}
              </button>
              <button
                type="button"
                aria-label="Next"
                onClick={() => void next()}
                className="eh-icon"
              >
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5">
                  <path d="M5.055 7.06C3.805 6.347 2.25 7.25 2.25 8.69v6.622c0 1.44 1.555 2.343 2.805 1.628L12 12.872v2.128c0 1.44 1.555 2.343 2.805 1.628l7.108-4.061c1.26-.72 1.26-2.536 0-3.256l-7.108-4.06C13.555 4.846 12 5.75 12 7.19v2.13L5.055 5.432a.187.187 0 0 0 0 1.628Z" />
                </svg>
              </button>
            </div>
            <span aria-hidden className="hidden sm:block" />
          </div>
        </div>
      </div>

      {/* Capture modal — shown when a lyric is tapped */}
      <CaptureModal
        pending={pendingCapture}
        onSave={handleCaptureSave}
        onClose={handleCaptureClose}
      />
    </motion.div>
  );
}
