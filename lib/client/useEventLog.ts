"use client";
import { useEffect, useState } from "react";
import type { GameEvent } from "@/lib/engine";
import { sq } from "@/lib/i18n/sq";
import type { PublicGameView } from "@/lib/shared/types";

export function describeEvent(e: GameEvent, name: (id: string) => string): string | null {
  switch (e.type) {
    case "round_started":
      return sq.events.round_started(e.round, name(e.starterId));
    case "drew_deck":
      return sq.events.drew_deck(name(e.playerId));
    case "took_discard":
      return sq.events.took_discard(name(e.playerId));
    case "opened":
      return sq.events.opened(name(e.playerId), e.value);
    case "melded":
      return null; // "opened" already covers the opening melds; plain melds are visible on the table
    case "laid_off":
      return sq.events.laid_off(name(e.playerId));
    case "swapped_joker":
      return sq.events.swapped_joker(name(e.playerId));
    case "discarded":
      return sq.events.discarded(name(e.playerId));
    case "reshuffled":
      return sq.events.reshuffled;
    case "timed_out":
      return sq.events.timed_out(name(e.playerId));
    case "round_over":
      return sq.events.round_over;
    case "match_over":
      return sq.events.match_over;
  }
}

/** Short rolling log of what happened, built from each version's public events. */
export function useEventLog(game: PublicGameView, version: number): string[] {
  const [log, setLog] = useState<{ version: number; lines: string[] }>({ version: 0, lines: [] });
  useEffect(() => {
    if (version <= log.version) return;
    const name = (id: string) => game.players.find((p) => p.id === id)?.name ?? "?";
    const lines = game.lastEvents.map((e) => describeEvent(e, name)).filter((x): x is string => !!x);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- append on new server version
    setLog((l) => ({ version, lines: [...l.lines, ...lines].slice(-6) }));
  }, [version, game, log.version]);
  return log.lines;
}
