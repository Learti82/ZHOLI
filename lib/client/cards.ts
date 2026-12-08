import { parseCard, rankValue, type CardId, type Rank, type Suit } from "@/lib/engine";

export const SUIT_SYMBOL: Record<Suit, string> = { S: "♠", H: "♥", D: "♦", C: "♣" };
const SUIT_ORDER: Record<Suit, number> = { S: 0, H: 1, C: 2, D: 3 };

export function rankLabel(rank: number): string {
  if (rank === 1 || rank === 14) return "A";
  if (rank === 11) return "J";
  if (rank === 12) return "Q";
  if (rank === 13) return "K";
  return String(rank);
}

export function isRed(suit: Suit): boolean {
  return suit === "H" || suit === "D";
}

/** Sort for display: by suit then rank (mode "suit") or by rank then suit (mode "rank"); jokers last. */
export function sortCards(cards: readonly CardId[], mode: "suit" | "rank"): CardId[] {
  const key = (id: CardId): [number, number] => {
    const c = parseCard(id);
    if (c.joker) return [99, 99];
    return mode === "suit" ? [SUIT_ORDER[c.suit], c.rank] : [c.rank, SUIT_ORDER[c.suit]];
  };
  return [...cards].sort((a, b) => {
    const [a1, a2] = key(a);
    const [b1, b2] = key(b);
    return a1 - b1 || a2 - b2 || a.localeCompare(b);
  });
}

/** Keep the user's arrangement; append new cards at the end; drop cards that left the hand. */
export function mergeOrder(prev: readonly CardId[], cards: readonly CardId[]): CardId[] {
  const set = new Set(cards);
  const kept = prev.filter((id) => set.has(id));
  const keptSet = new Set(kept);
  return [...kept, ...cards.filter((id) => !keptSet.has(id))];
}

export function cardRank(id: CardId): Rank | null {
  const c = parseCard(id);
  return c.joker ? null : c.rank;
}

export { rankValue };
