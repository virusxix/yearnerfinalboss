"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type NormalizedTrack = {
  id: string;
  uri: string;
  name: string;
  artists: string;
  image: string | null;
  durationMs: number;
};

export type PlaybackContext = {
  uri: string;
  type: string;
} | null;

export type PlayerSnapshot = {
  track: NormalizedTrack | null;
  positionMs: number;
  isPlaying: boolean;
  context: PlaybackContext;
};

type SdkAlbumImage = { url: string };
type SdkTrack = {
  id: string;
  uri: string;
  name: string;
  duration_ms?: number;
  artists?: { name: string }[];
  album?: { images?: SdkAlbumImage[] };
};

type SdkPlayerState = {
  paused: boolean;
  position?: number;
  track_window?: { current_track?: SdkTrack | null };
  context?: { uri?: string; metadata?: { type?: string } };
};

type SpotifyPlayerHandle = {
  connect(): Promise<boolean> | void;
  disconnect(): void;
  addListener(event: string, cb: (payload: unknown) => void): boolean | void;
  togglePlay(): void;
  nextTrack(): void;
  previousTrack(): void;
  seek(position_ms: number): void;
  setVolume(value: number): Promise<void> | void;
  getVolume(): Promise<number>;
  /** Required inside a click. Browsers keep the SDK audio element silent until this runs. */
  activateElement?: () => Promise<void>;
};

type SpotifyConstructor = new (options: {
  name: string;
  getOAuthToken: (cb: (token: string) => void) => void;
  volume?: number;
}) => SpotifyPlayerHandle;

type SpotifyWindow = Window & {
  Spotify?: { Player: SpotifyConstructor };
  onSpotifyWebPlaybackSDKReady?: () => void;
};

type PlayArgs = {
  uri?: string;
  context_uri?: string;
  position_ms?: number;
  offset?: { uri?: string; position?: number };
};

async function fetchAccessToken(): Promise<string | null> {
  const r = await fetch("/api/spotify/token", { cache: "no-store" });
  if (!r.ok) return null;
  const j = (await r.json()) as { access_token?: string };
  return j.access_token ?? null;
}

function loadSdk(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  const w = window as SpotifyWindow;
  if (w.Spotify) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const finish = () => {
      if (w.Spotify) resolve();
      else reject(new Error("SDK unavailable"));
    };
    const existing = document.getElementById("spotify-web-playback-sdk");
    if (existing) {
      const timer = window.setInterval(() => {
        if (w.Spotify) {
          window.clearInterval(timer);
          resolve();
        }
      }, 40);
      window.setTimeout(() => {
        window.clearInterval(timer);
        finish();
      }, 8000);
      return;
    }
    w.onSpotifyWebPlaybackSDKReady = () => resolve();
    const s = document.createElement("script");
    s.id = "spotify-web-playback-sdk";
    s.src = "https://sdk.scdn.co/spotify-player.js";
    s.async = true;
    s.onerror = () => reject(new Error("Could not load the Spotify player."));
    document.body.appendChild(s);
  });
}

function mapState(state: SdkPlayerState | null): PlayerSnapshot {
  if (!state?.track_window?.current_track) {
    return { track: null, positionMs: 0, isPlaying: false, context: null };
  }
  const t = state.track_window.current_track;
  const img =
    t.album?.images?.[0]?.url ??
    t.album?.images?.[1]?.url ??
    null;
  const ctxUri = state.context?.uri;
  return {
    track: {
      id: t.id,
      uri: t.uri,
      name: t.name,
      artists: (t.artists || []).map((a) => a.name).join(", "),
      image: img,
      durationMs: t.duration_ms ?? 0,
    },
    positionMs: state.position ?? 0,
    isPlaying: !state.paused,
    context: ctxUri ? { uri: ctxUri, type: state.context?.metadata?.type ?? "playlist" } : null,
  };
}

function browserCannotPlaySpotify(): string | null {
  if (typeof navigator === "undefined") return null;
  const ua = navigator.userAgent;
  const ios =
    /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (ios) {
    return "Spotify’s web player has no audio on iPhone or iPad. Open Echo & Haze on a computer.";
  }
  return null;
}

function humanizeSpotifyError(message: string, status: number): string {
  const blob = message.toLowerCase();
  if (blob.includes("premium")) {
    return "Spotify Premium is required to hear audio in this browser. A Free account can sign in, but the web player stays silent.";
  }
  if (
    status === 404 ||
    blob.includes("no active device") ||
    blob.includes("device not found") ||
    blob.includes("not found")
  ) {
    return "Nothing is queued on this browser yet. Press play once more, or pick a song from Playlists.";
  }
  if (blob.includes("not registered") || blob.includes("developer dashboard")) {
    return "This Spotify app is in development mode, and this account is not on the dashboard allow list. Add the account under User Management, or sound stays off.";
  }
  if (blob.includes("restriction")) {
    return "Spotify blocked this track on the web player. Try another song.";
  }
  const compact = message.replace(/\s+/g, " ").trim();
  return compact.slice(0, 220) || "Spotify refused playback.";
}

async function control(
  body: Record<string, unknown>
): Promise<{ ok: boolean; status: number; message: string }> {
  const r = await fetch("/api/spotify/control", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (r.ok) return { ok: true, status: r.status, message: "" };
  const raw = await r.text();
  let message = raw;
  try {
    const outer = JSON.parse(raw) as { error?: unknown };
    if (typeof outer.error === "string") message = outer.error;
  } catch {
    /* keep raw */
  }
  try {
    const inner = JSON.parse(message) as {
      error?: { message?: string; reason?: string };
    };
    if (inner.error?.reason === "PREMIUM_REQUIRED") {
      message = "Premium required";
    } else if (inner.error?.message) {
      message = inner.error.message;
    }
  } catch {
    /* not nested JSON */
  }
  return { ok: false, status: r.status, message };
}

export function useSpotifyWebPlayer() {
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [sdkError, setSdkError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<PlayerSnapshot>({
    track: null,
    positionMs: 0,
    isPlaying: false,
    context: null,
  });
  const playerRef = useRef<SpotifyPlayerHandle | null>(null);
  const deviceIdRef = useRef<string | null>(null);
  const volumeRef = useRef(0.9);
  const playingRef = useRef(false);
  const sessionRef = useRef(0);
  const lastSnapshotRef = useRef<PlayerSnapshot>({
    track: null,
    positionMs: 0,
    isPlaying: false,
    context: null,
  });
  const lastSnapshotAtRef = useRef(0);

  useEffect(() => {
    const unsupported = browserCannotPlaySpotify();
    if (unsupported) setSdkError(unsupported);

    let cancelled = false;
    const generation = ++sessionRef.current;
    const owned: { player: SpotifyPlayerHandle | null } = { player: null };

    async function run() {
      const token = await fetchAccessToken();
      if (cancelled || generation !== sessionRef.current) return;
      if (!token) {
        setSdkError("Spotify session expired. Leave and sign in again.");
        return;
      }
      try {
        await loadSdk();
      } catch (e) {
        if (!cancelled) {
          setSdkError(e instanceof Error ? e.message : "SDK unavailable");
        }
        return;
      }
      if (cancelled || generation !== sessionRef.current) return;
      const w = window as SpotifyWindow;
      const Spotify = w.Spotify;
      if (!Spotify) {
        setSdkError("SDK unavailable");
        return;
      }

      const player = new Spotify.Player({
        name: "Echo & Haze",
        getOAuthToken: (cb) => {
          void fetchAccessToken().then((t) => {
            if (t) {
              cb(t);
              return;
            }
            setSdkError("Spotify session expired. Leave and sign in again.");
            cb("");
          });
        },
        volume: 0.9,
      });
      owned.player = player;

      player.addListener("ready", (payload) => {
        if (cancelled || generation !== sessionRef.current) return;
        const { device_id } = payload as { device_id: string };
        deviceIdRef.current = device_id;
        setDeviceId(device_id);
        setReady(true);
        // The constructor volume is ignored by the SDK; the device otherwise stays at 0.
        void Promise.resolve(player.setVolume(volumeRef.current)).catch(() => undefined);
      });

      player.addListener("not_ready", () => {
        if (cancelled) return;
        setReady(false);
        deviceIdRef.current = null;
        setDeviceId(null);
      });

      player.addListener("initialization_error", (payload) => {
        const { message } = payload as { message: string };
        setSdkError(message);
      });

      player.addListener("authentication_error", (payload) => {
        const { message } = payload as { message: string };
        setSdkError(message || "Spotify rejected the player login. Sign in again.");
      });

      player.addListener("account_error", (payload) => {
        const { message } = payload as { message: string };
        setSdkError(
          message ||
            "Spotify Premium is required to hear audio in this browser."
        );
      });

      player.addListener("playback_error", (payload) => {
        const { message } = payload as { message: string };
        setSdkError(message || "Spotify could not start audio in this browser.");
      });

      player.addListener("player_state_changed", (payload) => {
        const nextSnapshot = mapState(payload as SdkPlayerState);
        playingRef.current = nextSnapshot.isPlaying;
        const prevSnapshot = lastSnapshotRef.current;
        const now = Date.now();
        const sameTrack = prevSnapshot.track?.id === nextSnapshot.track?.id;
        const changed =
          !sameTrack ||
          prevSnapshot.isPlaying !== nextSnapshot.isPlaying ||
          Math.abs(prevSnapshot.positionMs - nextSnapshot.positionMs) > 950;
        if (changed || now - lastSnapshotAtRef.current > 1000) {
          lastSnapshotRef.current = nextSnapshot;
          lastSnapshotAtRef.current = now;
          setSnapshot(nextSnapshot);
        }
      });

      try {
        const result = player.connect();
        const connected = result instanceof Promise ? await result : true;
        if (cancelled || generation !== sessionRef.current) {
          player.disconnect();
          return;
        }
        if (!connected) setSdkError("Could not connect player");
      } catch {
        if (!cancelled) setSdkError("Could not connect player");
        return;
      }
      playerRef.current = player;

      try {
        const meRes = await fetch("/api/spotify/me", { cache: "no-store" });
        if (!meRes.ok || cancelled || generation !== sessionRef.current) return;
        const me = (await meRes.json()) as { product?: string };
        if (me.product && me.product !== "premium") {
          setSdkError(
            "This Spotify account is not Premium, so the browser player cannot output audio."
          );
        }
      } catch {
        /* product check is advisory */
      }
    }

    void run();
    return () => {
      cancelled = true;
      owned.player?.disconnect();
      if (playerRef.current === owned.player) playerRef.current = null;
    };
  }, []);

  const unlockAudio = useCallback(async () => {
    const player = playerRef.current;
    if (!player) return;
    const pending = player.activateElement?.();
    const volume = player.setVolume(volumeRef.current);
    await Promise.all([
      pending ? Promise.resolve(pending).catch(() => undefined) : Promise.resolve(),
      Promise.resolve(volume).catch(() => undefined),
    ]);
  }, []);

  const playOnDevice = useCallback(
    async (args: PlayArgs = {}) => {
      await unlockAudio();
      const id = deviceIdRef.current;
      if (!id) {
        setSdkError("The browser player is not ready yet. Wait a second, then try again.");
        return false;
      }
      let result = await control({ action: "play", device_id: id, ...args });
      if (!result.ok && result.status === 404) {
        await new Promise((resolve) => window.setTimeout(resolve, 450));
        result = await control({ action: "play", device_id: id, ...args });
      }
      if (!result.ok) {
        setSdkError(humanizeSpotifyError(result.message, result.status));
        return false;
      }
      setSdkError(null);
      return true;
    },
    [unlockAudio]
  );

  const togglePlay = useCallback(async () => {
    await unlockAudio();
    const id = deviceIdRef.current;
    if (!id) {
      setSdkError("The browser player is not ready yet. Wait a second, then press play.");
      return;
    }
    if (playingRef.current) {
      const paused = await control({ action: "pause", device_id: id });
      if (!paused.ok) playerRef.current?.togglePlay();
      else setSdkError(null);
      return;
    }

    // Pull whatever is already playing on another Spotify device into this tab.
    let moved = await control({ action: "transfer", device_id: id, play: true });
    if (!moved.ok && moved.status === 404) {
      await new Promise((resolve) => window.setTimeout(resolve, 450));
      moved = await control({ action: "transfer", device_id: id, play: true });
    }
    if (moved.ok) {
      setSdkError(null);
      return;
    }
    if (/premium/i.test(moved.message)) {
      setSdkError(humanizeSpotifyError(moved.message, moved.status));
      return;
    }

    const resumed = await control({ action: "play", device_id: id });
    if (resumed.ok) {
      setSdkError(null);
      return;
    }

    const track = lastSnapshotRef.current.track;
    if (track?.uri) {
      await playOnDevice({
        uri: track.uri,
        position_ms: lastSnapshotRef.current.positionMs,
      });
      return;
    }

    playerRef.current?.togglePlay();
    setSdkError(
      "No song started in this tab. Open Playlists and pick one. Spotify Premium is required for browser audio."
    );
  }, [playOnDevice, unlockAudio]);

  const next = useCallback(async () => {
    await unlockAudio();
    const id = deviceIdRef.current;
    if (id) {
      const result = await control({ action: "next", device_id: id });
      if (result.ok) return;
    }
    playerRef.current?.nextTrack();
  }, [unlockAudio]);

  const prev = useCallback(async () => {
    await unlockAudio();
    const id = deviceIdRef.current;
    if (id) {
      const result = await control({ action: "previous", device_id: id });
      if (result.ok) return;
    }
    playerRef.current?.previousTrack();
  }, [unlockAudio]);

  const seek = useCallback((ms: number) => {
    playerRef.current?.seek(ms);
  }, []);

  const [volume, setVolumeState] = useState(0.9);

  const setVolume = useCallback((v: number) => {
    const clamped = Math.max(0, Math.min(1, v));
    volumeRef.current = clamped;
    setVolumeState(clamped);
    void Promise.resolve(playerRef.current?.setVolume(clamped)).catch(() => undefined);
  }, []);

  return {
    deviceId,
    ready,
    sdkError,
    snapshot,
    togglePlay,
    playOnDevice,
    preparePlayback: unlockAudio,
    next,
    prev,
    seek,
    volume,
    setVolume,
  };
}
