import { currentPlayerId, currentThreshold, starterIndexForRound } from "./engine";
import { totalScores } from "./scoring";
import type {
  CardId,
  GameState,
  MatchStatus,
  PlayerId,
  RoundResult,
  TableMeld,
  TurnPhase,
} from "./types";

export interface PublicPlayer {
  id: PlayerId;
  name: string;
  handCount: number;
  opened: boolean;
  openingValue: number | null;
  totalScore: number;
}

/** Everything every player in the room may see. Never contains hands or deck order. */
export interface PublicGameState {
  round: number;
  totalRounds: number;
  status: MatchStatus;
  hostId: PlayerId;
  players: PublicPlayer[];
  starterId: PlayerId;
  currentPlayerId: PlayerId;
  phase: TurnPhase;
  isStarterFirstTurn: boolean;
  takenDiscardId: CardId | null;
  deadline: number;
  deckCount: number;
  discardTop: CardId | null;
  discardCount: number;
  melds: TableMeld[];
  threshold: number;
  firstOpeningValue: number | null;
  results: RoundResult[];
  nextRoundAt: number | null;
  turnSeconds: number;
}

export interface PrivateHand {
  playerId: PlayerId;
  cards: CardId[];
  /** Card just drawn from the deck (only for the player whose turn it is). */
  drawnCardId: CardId | null;
}

export function toPublicState(s: GameState): PublicGameState {
  const totals = totalScores(s);
  return {
    round: s.round,
    totalRounds: s.totalRounds,
    status: s.status,
    hostId: s.hostId,
    players: s.players.map((p) => ({
      id: p.id,
      name: p.name,
      handCount: s.hands[p.id]?.length ?? 0,
      opened: s.openings[p.id] !== null && s.openings[p.id] !== undefined,
      openingValue: s.openings[p.id] ?? null,
      totalScore: totals[p.id],
    })),
    starterId: s.players[starterIndexForRound(s, s.round)].id,
    currentPlayerId: currentPlayerId(s),
    phase: s.turn.phase,
    isStarterFirstTurn: s.turn.isStarterFirstTurn,
    takenDiscardId: s.turn.takenDiscardId,
    deadline: s.turn.deadline,
    deckCount: s.deck.length,
    discardTop: s.discard.length ? s.discard[s.discard.length - 1] : null,
    discardCount: s.discard.length,
    melds: s.melds,
    threshold: currentThreshold(s),
    firstOpeningValue: s.firstOpeningValue,
    results: s.results,
    nextRoundAt: s.nextRoundAt,
    turnSeconds: s.config.turnSeconds,
  };
}

export function toPrivateHands(s: GameState): PrivateHand[] {
  const current = currentPlayerId(s);
  return s.players.map((p) => ({
    playerId: p.id,
    cards: (s.hands[p.id] ?? []).slice(),
    drawnCardId: p.id === current && s.status === "playing" ? s.turn.drawnCardId : null,
  }));
}

/** Deadline the server tracks for automatic progression (turn timeout or next round). */
export function nextDeadline(s: GameState): number | null {
  if (s.status === "playing") return s.turn.deadline;
  if (s.status === "round_over") return s.nextRoundAt;
  return null;
}
