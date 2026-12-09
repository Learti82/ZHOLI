import { createMatch } from "../engine";
import { DEFAULT_CONFIG } from "../config";
import type { CardId, GameState, TurnPhase } from "../types";

/** "JH" → "JH#0"; ids that already contain "#" are kept as-is. */
export const c = (s: string): CardId => (s.includes("#") ? s : `${s}#0`);
export const cs = (...s: string[]): CardId[] => s.map(c);

export const NOW = 1_000_000;

export interface SetupOptions {
  players?: number;
  hands: CardId[][];
  discard?: CardId[];
  deck?: CardId[];
  current?: number;
  phase?: TurnPhase;
  openings?: (number | null)[];
  firstOpeningValue?: number | null;
  starterFirstTurn?: boolean;
}

/** Build a hand-crafted mid-round state on top of a real match. */
export function setup(o: SetupOptions): GameState {
  const n = o.players ?? o.hands.length;
  const s = createMatch({
    players: Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}` })),
    hostId: "p0",
    seed: "test",
    now: NOW,
    config: DEFAULT_CONFIG,
  });
  s.hands = Object.fromEntries(s.players.map((p, i) => [p.id, o.hands[i] ?? []]));
  s.discard = o.discard ?? [];
  s.deck = o.deck ?? cs("2C#1", "3C#1", "4C#1", "5C#1");
  s.openings = Object.fromEntries(s.players.map((p, i) => [p.id, o.openings?.[i] ?? null]));
  s.firstOpeningValue = o.firstOpeningValue ?? null;
  s.turn = {
    playerIndex: o.current ?? 0,
    phase: o.phase ?? "draw",
    isStarterFirstTurn: o.starterFirstTurn ?? false,
    drawnCardId: null,
    takenDiscardId: null,
    openedThisTurn: false,
    usedOthersMelds: false,
    deadline: NOW + 60_000,
  };
  return s;
}
