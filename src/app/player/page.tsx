"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { YearningPlayer } from "@/components/YearningPlayer";

export default function PlayerPage() {
  const router = useRouter();
  const [ok, setOk] = useState<boolean | null>(null);

  useEffect(() => {
    void (async () => {
      const r = await fetch("/api/auth/session", { cache: "no-store" });
      const j = (await r.json()) as { authenticated?: boolean };
      if (!j.authenticated) {
        router.replace("/");
        return;
      }
      setOk(true);
    })();
  }, [router]);

  if (ok !== true) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#08060c] font-sans text-sm text-white/50">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-violet-200/80" />
        Crossing the threshold
      </div>
    );
  }

  return <YearningPlayer />;
}
