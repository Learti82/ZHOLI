import type { GameConfig } from "./config";
import { isJoker, parseCard, rankValue, runPositionValue } from "./cards";
import type { CardId, MeldCard, Rank, Suit, TableMeld } from "./types";

export type ResolvedMeld =
  | { kind: "run"; suit: Suit; cards: MeldCard[] }
  | { kind: "set"; rank: Rank; cards: MeldCard[] };

interface Natural {
  id: CardId;
  rank: Rank;
  suit: Suit;
}

function split(ids: readonly CardId[]): { naturals: Natural[]; jokers: CardId[] } {
  const naturals: Natural[] = [];
  const jokers: CardId[] = [];
  for (const id of ids) {
    const c = parseCard(id);
    if (c.joker) jokers.push(id);
    else naturals.push({ id, rank: c.rank, suit: c.suit });
  }
  return { naturals, jokers };
}

/**
 * Find the best placement of cards in a run. When `fixed` is given (laying off
 * onto an existing run), existing cards keep their positions and the new
 * window must contain them. Jokers fill gaps first; leftover jokers go to the
 * end that yields the highest value (ties: the higher end).
 */
function placeRun(
  naturals: Natural[],
  jokers: CardId[],
  fixed: MeldCard[] | null,
  config: GameConfig,
): MeldCard[] | null {
  const fixedCards = fixed ?? [];
  const total = fixedCards.length + naturals.length + jokers.length;
  if (total < 3 || total > config.maxRunLength) return null;
  const fixedMin = fixedCards.length ? Math.min(...fixedCards.map((c) => c.pos)) : null;
  const fixedMax = fixedCards.length ? Math.max(...fixedCards.map((c) => c.pos)) : null;

  let best: { cards: MeldCard[]; value: number; start: number } | null = null;
  for (let start = 1; start + total - 1 <= 14; start++) {
    const end = start + total - 1;
    // Ace cannot be both low and high (no wrap-around).
    if (start === 1 && end === 14) continue;
    if (fixedMin !== null && fixedMax !== null && (start > fixedMin || end < fixedMax)) continue;

    const occupied = new Map<number, CardId>();
    for (const c of fixedCards) occupied.set(c.pos, c.id);
    let ok = true;
    for (const n of naturals) {
      let pos: number = n.rank;
      if (n.rank === 1) pos = start === 1 ? 1 : end === 14 ? 14 : -1;
      if (pos < start || pos > end || occupied.has(pos)) {
        ok = false;
        break;
      }
      occupied.set(pos, n.id);
    }
    if (!ok) continue;
    const free: number[] = [];
    for (let p = start; p <= end; p++) if (!occupied.has(p)) free.push(p);
    if (free.length !== jokers.length) continue;
    free.forEach((p, i) => occupied.set(p, jokers[i]));

    const cards: MeldCard[] = [];
    let value = 0;
    for (let p = start; p <= end; p++) {
      cards.push({ id: occupied.get(p)!, pos: p });
      value += runPositionValue(p);
    }
    if (!best || value > best.value || (value === best.value && start > best.start)) {
      best = { cards, value, start };
    }
  }
  return best?.cards ?? null;
}

function hasDuplicateIds(ids: readonly CardId[]): boolean {
  return new Set(ids).size !== ids.length;
}

/** Validate a new meld and determine its type and joker positions. */
export function resolveMeld(ids: readonly CardId[], config: GameConfig): ResolvedMeld | null {
  if (ids.length < 3 || hasDuplicateIds(ids)) return null;
  const { naturals, jokers } = split(ids);
  if (naturals.length < config.minNaturalsInMeld) return null;

  // Set: same rank, all different suits (so two identical cards are rejected).
  const rank = naturals[0].rank;
  if (naturals.every((n) => n.rank === rank)) {
    const suits = new Set(naturals.map((n) => n.suit));
    if (suits.size !== naturals.length) return null;
    if (ids.length > config.maxSetSize) return null;
    return { kind: "set", rank, cards: ids.map((id) => ({ id, pos: rank })) };
  }

  // Run: same suit, consecutive.
  const suit = naturals[0].suit;
  if (!naturals.every((n) => n.suit === suit)) return null;
  const cards = placeRun(naturals, jokers, null, config);
  return cards ? { kind: "run", suit, cards } : null;
}

/** Try to add cards to an existing table meld. Returns the new card list or null. */
export function layOffCards(
  meld: TableMeld,
  ids: readonly CardId[],
  config: GameConfig,
): MeldCard[] | null {
  if (ids.length === 0 || hasDuplicateIds(ids)) return null;
  const { naturals, jokers } = split(ids);

  if (meld.kind === "set") {
    const rank = meld.rank!;
    if (meld.cards.length + ids.length > config.maxSetSize) return null;
    const suits = new Set(
      meld.cards.filter((c) => !isJoker(c.id)).map((c) => (parseCard(c.id) as Natural).suit),
    );
    for (const n of naturals) {
      if (n.rank !== rank || suits.has(n.suit)) return null;
      suits.add(n.suit);
    }
    return [...meld.cards, ...ids.map((id) => ({ id, pos: rank }))];
  }

  if (!naturals.every((n) => n.suit === meld.suit)) return null;
  return placeRun(naturals, jokers, meld.cards, config);
}

/**
 * Index of the joker in `meld` that the natural card `cardId` can replace, or -1.
 * Run: the joker standing at that card's position (an ace fits at 1 or 14).
 * Set: any joker, if the card has the set's rank and a suit not already in it.
 */
export function jokerSwapIndex(meld: Pick<TableMeld, "kind" | "suit" | "rank" | "cards">, cardId: CardId): number {
  const c = parseCard(cardId);
  if (c.joker) return -1;
  if (meld.kind === "set") {
    if (c.rank !== meld.rank) return -1;
    const suits = meld.cards.filter((m) => !isJoker(m.id)).map((m) => (parseCard(m.id) as Natural).suit);
    if (suits.includes(c.suit)) return -1;
    return meld.cards.findIndex((m) => isJoker(m.id));
  }
  if (c.suit !== meld.suit) return -1;
  return meld.cards.findIndex((m) => isJoker(m.id) && (m.pos === c.rank || (c.rank === 1 && m.pos === 14)));
}

export function meldCardsValue(kind: "run" | "set", cards: readonly MeldCard[], rank?: Rank): number {
  if (kind === "set") return cards.length * rankValue(rank!);
  return cards.reduce((sum, c) => sum + runPositionValue(c.pos), 0);
}

export function meldValue(meld: TableMeld | ResolvedMeld): number {
  return meldCardsValue(meld.kind, meld.cards, meld.kind === "set" ? meld.rank : undefined);
}

/** Validate several new melds at once (e.g. an opening) and return their total value. */
export function resolveMelds(
  specs: readonly (readonly CardId[])[],
  config: GameConfig,
): { melds: ResolvedMeld[]; value: number } | null {
  const all = specs.flat();
  if (specs.length === 0 || hasDuplicateIds(all)) return null;
  const melds: ResolvedMeld[] = [];
  let value = 0;
  for (const spec of specs) {
    const m = resolveMeld(spec, config);
    if (!m) return null;
    melds.push(m);
    value += meldValue(m);
  }
  return { melds, value };
}
