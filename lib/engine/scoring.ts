import type { GameConfig } from "./config";
import { handCardValue } from "./cards";
import type { CardId, GameState, PlayerId, RoundEndReason, RoundEntry, RoundResult } from "./types";

export function handPoints(hand: readonly CardId[], config: GameConfig): number {
  return hand.reduce((sum, id) => sum + handCardValue(id, config), 0);
}

export interface CloseInfo {
  reason: RoundEndReason;
  winnerId: PlayerId | null;
  han: boolean;
  jokerClose: boolean;
}

/** Points for the player who closed. Bonuses do not stack: the best one applies. */
export function winnerPoints(han: boolean, jokerClose: boolean, config: GameConfig): number {
  if (jokerClose) return config.closeJokerPoints;
  if (han) return config.closeHanPoints;
  return config.closeSimplePoints;
}

/** Points for a player who did not close the round. */
export function loserPoints(
  opened: boolean,
  hand: readonly CardId[],
  han: boolean,
  config: GameConfig,
): number {
  const base = opened ? handPoints(hand, config) : config.unopenedPenalty;
  return han ? base * config.hanLoserMultiplier : base;
}

export function scoreRound(state: GameState, info: CloseInfo): RoundResult {
  const { config } = state;
  const entries: RoundEntry[] = state.players.map((p) => {
    const hand = state.hands[p.id] ?? [];
    const opened = state.openings[p.id] !== null && state.openings[p.id] !== undefined;
    const points =
      p.id === info.winnerId
        ? winnerPoints(info.han, info.jokerClose, config)
        : loserPoints(opened, hand, info.han, config);
    return { playerId: p.id, opened, hand: hand.slice(), handPoints: handPoints(hand, config), points };
  });
  return {
    round: state.round,
    reason: info.reason,
    winnerId: info.winnerId,
    han: info.han,
    jokerClose: info.jokerClose,
    entries,
  };
}

export function totalScores(state: Pick<GameState, "players" | "results">): Record<PlayerId, number> {
  const totals: Record<PlayerId, number> = {};
  for (const p of state.players) totals[p.id] = 0;
  for (const r of state.results) {
    for (const e of r.entries) totals[e.playerId] = (totals[e.playerId] ?? 0) + e.points;
  }
  return totals;
}

/** Players sorted by total score, lowest (best) first. */
export function standings(
  state: Pick<GameState, "players" | "results">,
): { playerId: PlayerId; total: number; place: number }[] {
  const totals = totalScores(state);
  const sorted = state.players
    .map((p) => ({ playerId: p.id, total: totals[p.id] }))
    .sort((a, b) => a.total - b.total);
  let place = 0;
  return sorted.map((s, i) => {
    if (i === 0 || s.total !== sorted[i - 1].total) place = i + 1;
    return { ...s, place };
  });
}
