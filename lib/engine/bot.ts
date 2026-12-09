/**
 * A computer player for Zholi. It only looks at what a real player at its seat
 * could see: its own hand, the table melds, the top of the discard pile and the
 * opening threshold. It never peeks at the deck or at other hands.
 */
import type { GameConfig } from "./config";
import { handCardValue, isJoker, parseCard } from "./cards";
import { currentPlayerId, currentThreshold } from "./engine";
import { jokerSwapIndex, layOffCards, meldValue, resolveMeld, resolveMelds } from "./melds";
import type { Action, CardId, GameState, PlayerId } from "./types";

interface Candidate {
  /** Natural cards of the meld. */
  naturals: CardId[];
  /** How many jokers it needs. */
  jokers: number;
}

export interface MeldPlan {
  melds: CardId[][];
  value: number;
  cards: number;
}

const NO_PLAN: MeldPlan = { melds: [], value: 0, cards: 0 };
const MAX_NODES = 40_000;

type Natural = { id: CardId; rank: number; suit: string };

/** Every meld (run or set) that could be built from these cards, with jokers counted abstractly. */
function candidates(naturals: Natural[], jokerCount: number, config: GameConfig): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const push = (ids: CardId[], jokers: number) => {
    if (ids.length < config.minNaturalsInMeld || ids.length + jokers < 3) return;
    const key = `${[...ids].sort().join(",")}|${jokers}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ naturals: ids, jokers });
    }
  };

  // Runs: windows of positions in one suit (ace may sit at 1 or 14); gaps are filled with jokers.
  for (const suit of ["S", "H", "D", "C"]) {
    const byPos = new Map<number, CardId[]>();
    for (const n of naturals) {
      if (n.suit !== suit) continue;
      const add = (pos: number) => byPos.set(pos, [...(byPos.get(pos) ?? []), n.id]);
      add(n.rank);
      if (n.rank === 1) add(14);
    }
    if (byPos.size === 0) continue;
    for (const copy of [0, 1]) {
      for (let start = 1; start <= 12; start++) {
        for (let end = start + 2; end <= 14 && end - start + 1 <= config.maxRunLength; end++) {
          if (start === 1 && end === 14) continue;
          const ids: CardId[] = [];
          let missing = 0;
          for (let pos = start; pos <= end; pos++) {
            const at = byPos.get(pos);
            if (at) ids.push(at[Math.min(copy, at.length - 1)]);
            else missing++;
          }
          // An ace counted at both ends of one window would be the same card twice.
          if (new Set(ids).size !== ids.length) continue;
          if (missing <= jokerCount) push(ids, missing);
        }
      }
    }
  }

  // Sets: one card per suit of a rank, padded with jokers up to the max set size.
  const byRank = new Map<number, Map<string, CardId[]>>();
  for (const n of naturals) {
    const m = byRank.get(n.rank) ?? new Map<string, CardId[]>();
    m.set(n.suit, [...(m.get(n.suit) ?? []), n.id]);
    byRank.set(n.rank, m);
  }
  for (const suits of byRank.values()) {
    const keys = [...suits.keys()];
    for (const copy of [0, 1]) {
      const pick = (k: string) => {
        const ids = suits.get(k)!;
        return ids[Math.min(copy, ids.length - 1)];
      };
      for (let mask = 1; mask < 1 << keys.length; mask++) {
        const ids = keys.filter((_, i) => mask & (1 << i)).map(pick);
        for (let j = 0; j <= jokerCount && ids.length + j <= config.maxSetSize; j++) push(ids, j);
      }
    }
  }
  return out;
}

/**
 * Best set of disjoint melds in `hand`.
 * goal "value": highest point total (for an opening); "cards": get rid of the most cards.
 * `mustUse`: a card every plan has to include (the discard taken to open).
 */
export function bestMelds(hand: readonly CardId[], config: GameConfig, goal: "value" | "cards", mustUse?: CardId): MeldPlan {
  const jokers = hand.filter(isJoker);
  const naturals: Natural[] = [];
  for (const id of hand) {
    const c = parseCard(id);
    if (!c.joker) naturals.push({ id, rank: c.rank, suit: c.suit });
  }
  // Resolve each candidate once with placeholder jokers to know its real value.
  const cands = candidates(naturals, jokers.length, config)
    .map((c) => {
      const r = resolveMeld([...c.naturals, ...jokers.slice(0, c.jokers)], config);
      return r ? { ...c, value: meldValue(r) } : null;
    })
    .filter((c): c is Candidate & { value: number } => c !== null);

  const order = naturals.map((n) => n.id);
  const firstOf = new Map<CardId, (Candidate & { value: number })[]>();
  for (const c of cands) {
    const first = order.find((id) => c.naturals.includes(id))!;
    firstOf.set(first, [...(firstOf.get(first) ?? []), c]);
  }

  const better = (a: { value: number; cards: number }, b: { value: number; cards: number }) =>
    goal === "value" ? a.value > b.value || (a.value === b.value && a.cards > b.cards) : a.cards > b.cards || (a.cards === b.cards && a.value > b.value);

  let best: { chosen: (Candidate & { value: number })[]; value: number; cards: number } = { chosen: [], value: 0, cards: 0 };
  let nodes = 0;
  const used = new Set<CardId>();
  const chosen: (Candidate & { value: number })[] = [];

  function walk(i: number, jokersLeft: number, value: number, cards: number) {
    if (++nodes > MAX_NODES) return;
    if (i === order.length) {
      if (mustUse && !chosen.some((c) => c.naturals.includes(mustUse))) return;
      if (better({ value, cards }, best)) best = { chosen: [...chosen], value, cards };
      return;
    }
    const id = order[i];
    if (!used.has(id)) {
      for (const c of firstOf.get(id) ?? []) {
        if (c.jokers > jokersLeft || c.naturals.some((x) => used.has(x))) continue;
        c.naturals.forEach((x) => used.add(x));
        chosen.push(c);
        walk(i + 1, jokersLeft - c.jokers, value + c.value, cards + c.naturals.length + c.jokers);
        chosen.pop();
        c.naturals.forEach((x) => used.delete(x));
      }
    }
    walk(i + 1, jokersLeft, value, cards);
  }
  walk(0, jokers.length, 0, 0);
  if (best.chosen.length === 0) return NO_PLAN;

  // Hand out concrete joker ids and double-check with the engine's own validator.
  let j = 0;
  const melds = best.chosen.map((c) => [...c.naturals, ...jokers.slice(j, (j += c.jokers))]);
  const check = resolveMelds(melds, config);
  return check ? { melds, value: check.value, cards: best.cards } : NO_PLAN;
}

/** How much a card helps the rest of the hand (pairs for sets, neighbours for runs). */
function usefulness(id: CardId, hand: readonly CardId[]): number {
  const c = parseCard(id);
  if (c.joker) return 100;
  let score = 0;
  for (const other of hand) {
    if (other === id) continue;
    const o = parseCard(other);
    if (o.joker) continue;
    if (o.rank === c.rank && o.suit !== c.suit) score += 2;
    if (o.suit === c.suit) {
      const d = Math.min(Math.abs(o.rank - c.rank), c.rank === 1 ? Math.abs(14 - o.rank) : 99, o.rank === 1 ? Math.abs(14 - c.rank) : 99);
      if (d === 1) score += 2;
      else if (d === 2) score += 1;
    }
  }
  return score;
}

function chooseDiscard(s: GameState, pid: PlayerId): CardId {
  const hand = s.hands[pid];
  if (hand.length === 1) return hand[0]; // closing (a joker here is the −150 close)
  const opened = s.openings[pid] !== null;
  let pool = hand.filter((id) => id !== s.turn.takenDiscardId);
  const naturalPool = pool.filter((id) => !isJoker(id));
  if (naturalPool.length > 0) pool = naturalPool;
  // Keep cards that already form melds (an unopened player is collecting them).
  const keep = new Set(bestMelds(hand, s.config, opened ? "cards" : "value").melds.flat());
  const loose = pool.filter((id) => !keep.has(id));
  if (loose.length > 0) pool = loose;
  return pool.reduce((best, id) => {
    const u = usefulness(id, hand) - usefulness(best, hand);
    if (u !== 0) return u < 0 ? id : best;
    return handCardValue(id, s.config) > handCardValue(best, s.config) ? id : best;
  });
}

function canLayOffAnywhere(s: GameState, id: CardId): string | null {
  for (const m of s.melds) if (layOffCards(m, [id], s.config)) return m.id;
  return null;
}

/** The bot's next single action, or null if it is not this bot's turn. */
export function zholiBotAction(s: GameState, pid: PlayerId): Action | null {
  if (s.status !== "playing" || currentPlayerId(s) !== pid) return null;
  const hand = s.hands[pid];
  const opened = s.openings[pid] !== null;
  const threshold = currentThreshold(s);
  const top = s.discard.length > 0 ? s.discard[s.discard.length - 1] : null;

  if (s.turn.phase === "draw") {
    if (top && !opened) {
      const plan = bestMelds([...hand, top], s.config, "value", top);
      if (plan.value >= threshold) return { type: "TAKE_DISCARD_AND_OPEN", playerId: pid, melds: plan.melds };
    }
    if (top && opened) {
      const withTop = bestMelds([...hand, top], s.config, "cards");
      const without = bestMelds(hand, s.config, "cards");
      if (canLayOffAnywhere(s, top) || withTop.cards > without.cards + 1) return { type: "TAKE_DISCARD", playerId: pid };
    }
    return { type: "DRAW_DECK", playerId: pid };
  }

  if (!opened) {
    const plan = bestMelds(hand, s.config, "value");
    if (plan.value >= threshold) return { type: "OPEN", playerId: pid, melds: plan.melds };
  } else {
    // A joker on the table is worth more than the natural card it stands for: take it.
    for (const m of s.melds) {
      for (const id of hand) {
        if (jokerSwapIndex(m, id) >= 0) return { type: "SWAP_JOKER", playerId: pid, meldId: m.id, cardId: id };
      }
    }
    const plan = bestMelds(hand, s.config, "cards");
    if (plan.melds.length > 0) return { type: "MELD", playerId: pid, melds: plan.melds };
    // Lay off naturals first; a joker only when it is one of the last cards.
    for (const id of hand) {
      if (isJoker(id) && hand.length > 2) continue;
      const meldId = canLayOffAnywhere(s, id);
      if (meldId) return { type: "LAY_OFF", playerId: pid, meldId, cards: [id] };
    }
  }
  return { type: "DISCARD", playerId: pid, cardId: chooseDiscard(s, pid) };
}
