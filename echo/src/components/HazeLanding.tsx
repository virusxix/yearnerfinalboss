"use client";

import { motion } from "framer-motion";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

const RAIN_VIDEO =
  "https://assets.mixkit.co/videos/preview/mixkit-rain-falling-on-the-window-on-a-gray-afternoon-44297-large.mp4";

const LANDING_LYRIC =
  "All these distractions yet I find myself still yearning for you at the end of the day.";

function LandingInner() {
  const params = useSearchParams();
  const err = params.get("error");

  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden">
      <div className="absolute inset-0 bg-[#140c1c]" />
      <div className="absolute -left-16 top-[-8%] h-[46vh] w-[46vh] rounded-full bg-[#7a4ea8]/45 blur-3xl" />
      <div className="absolute bottom-[-12%] right-[-8%] h-[42vh] w-[42vh] rounded-full bg-[#1c4f78]/50 blur-3xl" />
      <video
        className="absolute inset-0 h-full w-full scale-105 object-cover opacity-45"
        style={{ filter: "blur(8px) saturate(0.9)" }}
        autoPlay
        loop
        muted
        playsInline
        preload="metadata"
        poster=""
      >
        <source src={RAIN_VIDEO} type="video/mp4" />
      </video>
      <div className="absolute inset-0 bg-gradient-to-b from-[#0a0610]/35 via-[#120a18]/45 to-[#08060c]/80" />

      <div className="relative z-10 flex w-full max-w-3xl flex-col items-center justify-center px-5 text-center sm:px-6">
        <h1 className="font-serif text-lg tracking-wide text-white/85">
          Echo &amp; Haze
        </h1>
        <div className="lyric-text-fade mt-8 md:mt-10">
          <motion.p
            className="lyric-text"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8, ease: [0.42, 0, 0.58, 1] }}
          >
            {LANDING_LYRIC}
          </motion.p>
        </div>
        <p className="mt-8 max-w-md font-sans text-sm leading-relaxed text-white/60 md:mt-10">
          One line at a time. Keep the moment, then come back to it later.
        </p>

        {err ? (
          <p className="mt-6 max-w-md rounded-2xl border border-rose-300/25 bg-rose-950/40 px-4 py-3 font-sans text-sm leading-relaxed text-rose-100/90">
            {decodeURIComponent(err)}
          </p>
        ) : null}

        <motion.div
          className="mt-10"
          whileHover={{ scale: 1.03 }}
          whileTap={{ scale: 0.98 }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        >
          <Link
            href="/api/auth/spotify"
            className="eh-primary px-8"
          >
            Enter the Haze
          </Link>
        </motion.div>

        <ul className="mt-10 flex flex-wrap items-center justify-center gap-2">
          {["Synced lyrics", "Playlists", "Saved lines"].map((item) => (
            <li
              key={item}
              className="rounded-full border border-white/10 bg-black/20 px-3 py-1.5 font-sans text-[11px] uppercase tracking-[0.16em] text-white/50 backdrop-blur-md"
            >
              {item}
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}

export function HazeLanding() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#08060c] text-white/40">
          …
        </div>
      }
    >
      <LandingInner />
    </Suspense>
  );
}
