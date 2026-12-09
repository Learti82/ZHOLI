"use client";
import { useEffect, useState } from "react";
import { sq } from "@/lib/i18n/sq";

const BUILD = process.env.ZHOLI_BUILD ?? "dev";
const CHECK_MS = 60_000;

/**
 * Tells the player when a newer version of the game has been deployed. The host's
 * browser runs the rules, so a tab left open from before an update must be reloaded
 * to play by the new rules. Reloading is safe mid-game: the host's game is saved on the
 * device and players reconnect to their seat.
 */
export function UpdateBanner() {
  const [stale, setStale] = useState(false);

  useEffect(() => {
    if (BUILD === "dev") return;
    let stop = false;
    const check = async () => {
      try {
        const res = await fetch(`/version.json?t=${Date.now()}`, { cache: "no-store" });
        const { id } = (await res.json()) as { id?: string };
        if (!stop && id && id !== BUILD) setStale(true);
      } catch {}
    };
    void check();
    const timer = setInterval(check, CHECK_MS);
    const onVisible = () => document.visibilityState === "visible" && void check();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stop = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  if (!stale) return null;
  return (
    <div className="fixed inset-x-0 top-0 z-[60] flex flex-wrap items-center justify-center gap-2 bg-sky-600 px-3 py-2 text-sm font-semibold shadow-lg" role="status">
      <span>{sq.update.text}</span>
      <button className="rounded-lg bg-white px-3 py-1 font-bold text-sky-700" onClick={() => location.reload()}>
        {sq.update.reload}
      </button>
    </div>
  );
}
