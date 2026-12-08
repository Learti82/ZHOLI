import type { GameConfig } from "./config";
import type { CardId, ParsedCard, Rank, Suit } from "./types";

export const SUITS: readonly Suit[] = ["S", "H", "D", "C"];
const RANK_CHARS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K"] as const;

export function rankChar(rank: Rank): string {
  return RANK_CHARS[rank - 1];
}

export function makeCardId(rank: Rank, suit: Suit, copy: number): CardId {
  return `${rankChar(rank)}${suit}#${copy}`;
}

export function makeJokerId(n: number): CardId {
  return `JK#${n}`;
}

export function parseCard(id: CardId): ParsedCard {
  if (id.startsWith("JK#")) return { id, joker: true };
  const rankIdx = RANK_CHARS.indexOf(id[0] as (typeof RANK_CHARS)[number]);
  const suit = id[1] as Suit;
  if (rankIdx < 0 || !SUITS.includes(suit) || id[2] !== "#") {
    throw new Error(`Invalid card id: ${id}`);
  }
  return { id, joker: false, rank: (rankIdx + 1) as Rank, suit };
}

export function isJoker(id: CardId): boolean {
  return id.startsWith("JK#");
}

/** Identity ignoring the deck copy, e.g. "JH#0" and "JH#1" are the same face. */
export function faceKey(id: CardId): string {
  return isJoker(id) ? "JK" : id.slice(0, 2);
}

/** Point value of a natural rank when held in hand or used in a set (ace = 10). */
export function rankValue(rank: Rank): number {
  if (rank === 1) return 10;
  if (rank >= 10) return 10;
  return rank;
}

/** Point value of a position inside a run (1 = ace low = 1 point, 14 = ace high). */
export function runPositionValue(pos: number): number {
  if (pos === 1) return 1;
  if (pos >= 10) return 10;
  return pos;
}

/** Penalty value of a card left in hand at round end. */
export function handCardValue(id: CardId, config: GameConfig): number {
  const c = parseCard(id);
  return c.joker ? config.jokerHandPoints : rankValue(c.rank);
}

export function buildShoe(config: GameConfig): CardId[] {
  const cards: CardId[] = [];
  for (let copy = 0; copy < config.deckCount; copy++) {
    for (const suit of SUITS) {
      for (let r = 1; r <= 13; r++) cards.push(makeCardId(r as Rank, suit, copy));
    }
  }
  for (let j = 0; j < config.jokerCount; j++) cards.push(makeJokerId(j));
  return cards;
}
