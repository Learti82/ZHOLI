/**
 * All tunable rule constants live here so variants can be configured
 * without touching the engine logic.
 */
export interface GameConfig {
  /** Number of standard 52-card decks shuffled together. */
  deckCount: number;
  /** Number of jokers added to the shoe. */
  jokerCount: number;
  minPlayers: number;
  maxPlayers: number;
  /** Cards dealt to every player. */
  handSize: number;
  /** Extra cards dealt to the round's starting player. */
  starterExtraCards: number;
  /** Opening threshold for the first opener of a round. */
  firstOpeningThreshold: number;
  /** After the round's first opening, everyone else needs firstOpeningValue + openingIncrement. */
  openingIncrement: number;
  /** Minimum non-joker cards a meld must contain. */
  minNaturalsInMeld: number;
  maxSetSize: number;
  maxRunLength: number;
  /** Penalty for a joker left in hand at round end. */
  jokerHandPoints: number;
  /** Flat penalty for a player who never opened in the round. */
  unopenedPenalty: number;
  closeSimplePoints: number;
  closeHanPoints: number;
  closeJokerPoints: number;
  /** Multiplier applied to losers' points when the round was closed with Han. */
  hanLoserMultiplier: number;
  /** Rounds in a match = roundsPerPlayer × number of players. */
  roundsPerPlayer: number;
  turnSeconds: number;
  /** Pause between rounds before the next one starts automatically. */
  roundBreakSeconds: number;
}

export const DEFAULT_CONFIG: GameConfig = {
  deckCount: 2,
  jokerCount: 4,
  minPlayers: 2,
  maxPlayers: 6,
  handSize: 14,
  starterExtraCards: 1,
  firstOpeningThreshold: 51,
  openingIncrement: 1,
  minNaturalsInMeld: 2,
  maxSetSize: 4,
  maxRunLength: 13,
  jokerHandPoints: 25,
  unopenedPenalty: 100,
  closeSimplePoints: -50,
  closeHanPoints: -100,
  closeJokerPoints: -150,
  hanLoserMultiplier: 2,
  roundsPerPlayer: 2,
  turnSeconds: 60,
  roundBreakSeconds: 30,
};

/**
 * Opening threshold: 51 until someone opens; then the first opening + 1 for everyone
 * else, for the rest of the round (later, bigger openings don't raise it).
 */
export function nextThreshold(firstOpeningValue: number | null, config: GameConfig): number {
  if (firstOpeningValue === null) return config.firstOpeningThreshold;
  return firstOpeningValue + config.openingIncrement;
}

export function totalRoundsFor(playerCount: number, config: GameConfig): number {
  return config.roundsPerPlayer * playerCount;
}
