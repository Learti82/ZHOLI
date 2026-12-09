import type { GameConfig } from "./config";

export type Suit = "S" | "H" | "D" | "C";
export type Rank = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13;

/**
 * Card ids are self-describing: `<rank><suit>#<copy>` for natural cards
 * (e.g. "7H#0", "TS#1", "AD#0") and `JK#<n>` for jokers.
 */
export type CardId = string;
export type PlayerId = string;

export type ParsedCard =
  | { id: CardId; joker: true }
  | { id: CardId; joker: false; rank: Rank; suit: Suit };

export interface MeldCard {
  id: CardId;
  /**
   * Run: position 1..14 (1 = ace low, 14 = ace high).
   * Set: the set's rank (1..13).
   */
  pos: number;
}

export interface TableMeld {
  id: string;
  owner: PlayerId;
  kind: "run" | "set";
  /** Run: suit of the run. Set: undefined. */
  suit?: Suit;
  /** Set: rank of the set. Run: undefined. */
  rank?: Rank;
  /** Runs are stored sorted by position. */
  cards: MeldCard[];
}

export interface PlayerInfo {
  id: PlayerId;
  name: string;
}

export type TurnPhase = "draw" | "play";
export type MatchStatus = "playing" | "round_over" | "match_over";

export interface TurnState {
  playerIndex: number;
  phase: TurnPhase;
  /** First turn of the round's starting player: discard only, no draw. */
  isStarterFirstTurn: boolean;
  /** Card drawn from the deck this turn (private to the player). */
  drawnCardId: CardId | null;
  /** Card taken from the discard pile this turn (public). */
  takenDiscardId: CardId | null;
  /** Whether the player opened during this turn (needed for Han detection). */
  openedThisTurn: boolean;
  /** Whether the player put cards on another player's meld this turn (then a close is not Han). */
  usedOthersMelds: boolean;
  deadline: number;
}

export interface RoundEntry {
  playerId: PlayerId;
  opened: boolean;
  /** Cards left in hand at round end (revealed). */
  hand: CardId[];
  /** Raw sum of the cards in hand (jokers = 25). */
  handPoints: number;
  /** Points actually scored this round. */
  points: number;
}

export type RoundEndReason = "closed" | "deck_exhausted";

export interface RoundResult {
  round: number;
  reason: RoundEndReason;
  winnerId: PlayerId | null;
  han: boolean;
  jokerClose: boolean;
  entries: RoundEntry[];
}

export interface GameState {
  config: GameConfig;
  seed: string;
  hostId: PlayerId;
  players: PlayerInfo[];
  round: number;
  totalRounds: number;
  /** Index (into players) of the starter of round 1. */
  firstStarterIndex: number;
  status: MatchStatus;
  deck: CardId[];
  /** Last element is the top of the pile. */
  discard: CardId[];
  hands: Record<PlayerId, CardId[]>;
  melds: TableMeld[];
  meldSeq: number;
  /** Opening value per player for the current round; null = not opened. */
  openings: Record<PlayerId, number | null>;
  /** Value of the round's first opening; it alone sets the threshold for the others. */
  firstOpeningValue: number | null;
  reshuffles: number;
  turn: TurnState;
  results: RoundResult[];
  /** When round_over: when the next round starts automatically. */
  nextRoundAt: number | null;
}

export type MeldSpec = CardId[];

export type Action =
  | { type: "DRAW_DECK"; playerId: PlayerId }
  | { type: "TAKE_DISCARD"; playerId: PlayerId }
  | { type: "TAKE_DISCARD_AND_OPEN"; playerId: PlayerId; melds: MeldSpec[] }
  | { type: "OPEN"; playerId: PlayerId; melds: MeldSpec[] }
  | { type: "MELD"; playerId: PlayerId; melds: MeldSpec[] }
  | { type: "LAY_OFF"; playerId: PlayerId; meldId: string; cards: CardId[] }
  /** Put a natural card from the hand in place of the joker that stands for it, and take the joker. */
  | { type: "SWAP_JOKER"; playerId: PlayerId; meldId: string; cardId: CardId }
  | { type: "DISCARD"; playerId: PlayerId; cardId: CardId }
  | { type: "TIMEOUT" }
  | { type: "NEXT_ROUND"; playerId: PlayerId };

/** Public, safe-to-broadcast events describing what happened. */
export type GameEvent =
  | { type: "round_started"; round: number; starterId: PlayerId }
  | { type: "drew_deck"; playerId: PlayerId }
  | { type: "took_discard"; playerId: PlayerId; cardId: CardId }
  | { type: "opened"; playerId: PlayerId; value: number }
  | { type: "melded"; playerId: PlayerId; meldIds: string[] }
  | { type: "laid_off"; playerId: PlayerId; meldId: string; cards: CardId[] }
  | { type: "swapped_joker"; playerId: PlayerId; meldId: string; cardId: CardId; jokerId: CardId }
  | { type: "discarded"; playerId: PlayerId; cardId: CardId }
  | { type: "reshuffled" }
  | { type: "timed_out"; playerId: PlayerId }
  | { type: "round_over"; result: RoundResult }
  | { type: "match_over" };

export type ErrorCode =
  | "GAME_NOT_ACTIVE"
  | "NOT_YOUR_TURN"
  | "NOT_A_PLAYER"
  | "WRONG_PHASE"
  | "DISCARD_EMPTY"
  | "NOT_OPENED"
  | "ALREADY_OPENED"
  | "CARD_NOT_IN_HAND"
  | "DUPLICATE_CARD"
  | "INVALID_MELD"
  | "NO_MELDS"
  | "BELOW_THRESHOLD"
  | "DISCARD_CARD_NOT_USED"
  | "MELD_NOT_FOUND"
  | "INVALID_LAYOFF"
  | "INVALID_JOKER_SWAP"
  | "NOT_TIMED_OUT"
  | "NOT_HOST"
  | "ROUND_NOT_OVER";

export interface ActionContext {
  /** Current server time in ms. */
  now: number;
}

export type ApplyResult =
  | { ok: true; state: GameState; events: GameEvent[] }
  | { ok: false; error: ErrorCode };
