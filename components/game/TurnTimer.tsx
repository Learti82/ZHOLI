"use client";
import { useEffect, useState } from "react";
import { hostNow } from "@/lib/net/clock";

export function useSecondsLeft(deadline: number | null): number | null {
  const [now, setNow] = useState(() => hostNow());
  useEffect(() => {
    const t = setInterval(() => setNow(hostNow()), 250);
    return () => clearInterval(t);
  }, []);
  if (deadline === null) return null;
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

export function TurnTimer({ deadline, total }: { deadline: number; total: number }) {
  const left = Math.min(total, useSecondsLeft(deadline) ?? 0);
  const pct = Math.min(100, (left / total) * 100);
  const color = left <= 10 ? "bg-red-500" : left <= 25 ? "bg-amber-400" : "bg-emerald-400";
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 w-24 overflow-hidden rounded-full bg-white/15 sm:w-40">
        <div className={`h-full ${color} transition-[width] duration-200`} style={{ width: `${pct}%` }} />
      </div>
      <span className={`w-8 text-right font-mono text-sm tabular-nums ${left <= 10 ? "text-red-300" : ""}`}>{left}s</span>
    </div>
  );
}
