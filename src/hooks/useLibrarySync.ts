"use client";

import { useEffect } from "react";
import {
  useEchoStore,
  type JournalEntry,
  type Whisper,
} from "@/store/useEchoStore";

type Library = { entries: JournalEntry[]; whispers: Whisper[] };

function byNewest<T extends { id: string }>(
  local: T[],
  remote: T[],
  time: (item: T) => string
): T[] {
  const map = new Map<string, T>();
  for (const item of remote) map.set(item.id, item);
  for (const item of local) {
    if (!map.has(item.id)) map.set(item.id, item);
  }
  return Array.from(map.values()).sort((a, b) => time(b).localeCompare(time(a)));
}

async function pushLibrary(library: Library) {
  await fetch("/api/library", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(library),
  });
}

/**
 * Notes and whispers are mirrored on the server, keyed by the Spotify account.
 * Clearing site data in the browser no longer deletes them.
 */
export function useLibrarySync() {
  useEffect(() => {
    let cancelled = false;
    let started = false;
    let ready = false;
    let applying = false;
    let timer: number | undefined;
    let lastEntries = useEchoStore.getState().entries;
    let lastWhispers = useEchoStore.getState().whispers;

    async function pull() {
      const res = await fetch("/api/library", { cache: "no-store" });
      if (!res.ok || cancelled) return;
      const remote = (await res.json()) as Partial<Library>;
      if (cancelled) return;
      const current = useEchoStore.getState();
      const entries = byNewest(current.entries, remote.entries ?? [], (e) => e.capturedAt);
      const whispers = byNewest(current.whispers, remote.whispers ?? [], (w) => w.createdAt);
      const changed =
        entries.length !== (remote.entries ?? []).length ||
        whispers.length !== (remote.whispers ?? []).length;
      applying = true;
      useEchoStore.setState({ entries, whispers });
      applying = false;
      lastEntries = entries;
      lastWhispers = whispers;
      ready = true;
      if (changed) void pushLibrary({ entries, whispers });
    }

    const go = () => {
      if (started) return;
      started = true;
      void pull();
    };

    const unsubHydrate = useEchoStore.persist.onFinishHydration(go);
    if (useEchoStore.persist.hasHydrated()) go();

    const unsub = useEchoStore.subscribe((state) => {
      if (!ready || applying) return;
      if (state.entries === lastEntries && state.whispers === lastWhispers) return;
      lastEntries = state.entries;
      lastWhispers = state.whispers;
      window.clearTimeout(timer);
      const snapshot = { entries: state.entries, whispers: state.whispers };
      timer = window.setTimeout(() => {
        void pushLibrary(snapshot);
      }, 400);
    });

    const flush = () => {
      if (!ready) return;
      window.clearTimeout(timer);
      const latest = useEchoStore.getState();
      void fetch("/api/library", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entries: latest.entries, whispers: latest.whispers }),
        keepalive: true,
      });
    };
    window.addEventListener("pagehide", flush);

    return () => {
      cancelled = true;
      unsubHydrate();
      unsub();
      window.removeEventListener("pagehide", flush);
      window.clearTimeout(timer);
    };
  }, []);
}
