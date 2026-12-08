"use client";
import { useEffect, useRef } from "react";
import { apiPost, serverNow } from "./api";
import type { PublicGameView } from "@/lib/shared/types";

export function activeDeadline(game: PublicGameView): number | null {
  if (game.status === "playing") return game.deadline;
  if (game.status === "round_over") return game.nextRoundAt;
  return null;
}

/**
 * When the turn (or round break) deadline passes, ask the server to apply the
 * timeout. The server re-checks the clock, so this is safe to call from any
 * client; the current player and the host go first, others back off by seat.
 */
export function useAutoTick(code: string, game: PublicGameView, userId: string, onDone: () => void) {
  const last = useRef(0);
  const deadline = activeDeadline(game);
  const seat = game.players.findIndex((p) => p.id === userId);
  const first = game.currentPlayerId === userId || (game.status === "round_over" && game.hostId === userId);
  const grace = first ? 500 : 2000 + seat * 800;

  useEffect(() => {
    if (deadline === null) return;
    const timer = setInterval(async () => {
      const now = Date.now();
      if (serverNow() < deadline + grace || now - last.current < 4000) return;
      last.current = now;
      await apiPost(`/api/rooms/${code}/tick`);
      onDone();
    }, 500);
    return () => clearInterval(timer);
  }, [code, deadline, grace, onDone]);
}
