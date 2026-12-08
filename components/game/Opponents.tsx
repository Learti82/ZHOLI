"use client";
import type { PublicPlayer } from "@/lib/engine";
import { sq } from "@/lib/i18n/sq";
import { CardBack } from "./Card";

export function Opponents({ players, currentId, hostId }: { players: PublicPlayer[]; currentId: string; hostId: string }) {
  return (
    <div className="flex gap-2 overflow-x-auto px-2 pb-1 sm:justify-center">
      {players.map((p) => {
        const active = p.id === currentId;
        return (
          <div
            key={p.id}
            className={`panel flex min-w-[8.5rem] shrink-0 items-center gap-2 px-3 py-2 ${active ? "ring-2 ring-amber-300 bg-amber-300/15" : ""}`}
          >
            <div className="relative">
              <CardBack size="sm" />
              <span className="absolute -right-2 -top-2 rounded-full bg-neutral-900 px-1.5 text-xs font-bold">{p.handCount}</span>
            </div>
            <div className="min-w-0 leading-tight">
              <div className="truncate font-semibold">
                {p.id === hostId && "👑 "}
                {p.name}
              </div>
              <div className={`text-xs ${p.opened ? "text-emerald-300" : "text-white/60"}`}>
                {p.opened ? `${sq.game.opened} (${p.openingValue})` : sq.game.notOpened}
              </div>
              <div className="text-xs text-white/70">
                {sq.game.total}: <span className="font-mono">{p.totalScore}</span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
