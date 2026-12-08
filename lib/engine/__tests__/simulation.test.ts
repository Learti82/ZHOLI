import { describe, expect, it } from "vitest";
import { handCardValue, isJoker, parseCard } from "../cards";
import { applyAction, createMatch, currentPlayerId, currentThreshold } from "../engine";
import { resolveMelds } from "../melds";
import { totalScores } from "../scoring";
import type { Action, CardId, GameState } from "../types";

/** Very simple greedy meld finder used by the test bot. */
function findMelds(hand: CardId[]): CardId[][] {
  const left = new Set(hand.filter((id) => !isJoker(id)));
  const melds: CardId[][] = [];
  // runs
  for (const suit of ["S", "H", "D", "C"]) {
    const byPos = new Map<number, CardId>();
    for (const id of left) {
      const p = parseCard(id);
      if (p.joker || p.suit !== suit) continue;
      byPos.set(p.rank, id);
      if (p.rank === 1) byPos.set(14, id);
    }
    let seq: CardId[] = [];
    for (let pos = 1; pos <= 15; pos++) {
      const id = byPos.get(pos);
      if (id && !seq.includes(id)) seq.push(id);
      else {
        if (seq.length >= 3) {
          melds.push(seq);
          seq.forEach((x) => left.delete(x));
        }
        seq = id ? [id] : [];
      }
    }
  }
  // sets
  const byRank = new Map<number, Map<string, CardId>>();
  for (const id of left) {
    const p = parseCard(id);
    if (p.joker) continue;
    const m = byRank.get(p.rank) ?? new Map();
    m.set(p.suit, id);
    byRank.set(p.rank, m);
  }
  for (const m of byRank.values()) if (m.size >= 3) melds.push([...m.values()]);
  // attach jokers to any meld with room
  const jokers = hand.filter(isJoker);
  for (const j of jokers) {
    const target = melds.find((m) => m.length < 4);
    if (target) target.push(j);
  }
  return melds.filter((m) => resolveMelds([m], { ...STATE_CFG }) !== null);
}
let STATE_CFG: GameState["config"];

function countCards(s: GameState): number {
  const all = [...s.deck, ...s.discard, ...Object.values(s.hands).flat(), ...s.melds.flatMap((m) => m.cards.map((c) => c.id))];
  expect(new Set(all).size).toBe(all.length);
  return all.length;
}

function botStep(s: GameState, rnd: () => number): { s: GameState; action: Action } {
  if (s.status === "round_over") {
    return { s, action: rnd() < 0.5 ? { type: "NEXT_ROUND", playerId: s.hostId } : { type: "TIMEOUT" } };
  }
  const pid = currentPlayerId(s);
  if (rnd() < 0.03) return { s, action: { type: "TIMEOUT" } };
  if (s.turn.phase === "draw") {
    const opened = s.openings[pid] !== null;
    if (opened && s.discard.length && rnd() < 0.3) return { s, action: { type: "TAKE_DISCARD", playerId: pid } };
    return { s, action: { type: "DRAW_DECK", playerId: pid } };
  }
  const hand = s.hands[pid];
  const melds = findMelds(hand);
  if (s.openings[pid] === null) {
    const r = resolveMelds(melds, s.config);
    if (r && r.value >= currentThreshold(s)) return { s, action: { type: "OPEN", playerId: pid, melds } };
  } else {
    if (melds.length) return { s, action: { type: "MELD", playerId: pid, melds } };
    for (const id of hand) {
      for (const m of s.melds) {
        const res = applyAction(s, { type: "LAY_OFF", playerId: pid, meldId: m.id, cards: [id] }, { now: 0 });
        if (res.ok) return { s, action: { type: "LAY_OFF", playerId: pid, meldId: m.id, cards: [id] } };
      }
    }
  }
  // Keep cards that are part of melds and jokers; unopened bots keep high cards to reach the threshold.
  const inMelds = new Set(melds.flat());
  let candidates = hand.filter((id) => id !== s.turn.takenDiscardId || hand.length === 1);
  const loose = candidates.filter((id) => !inMelds.has(id) && !isJoker(id));
  if (loose.length) candidates = loose;
  const opened = s.openings[pid] !== null;
  const v = (id: CardId) => handCardValue(id, s.config);
  const worst = candidates.reduce((a, b) => (opened ? v(b) > v(a) : v(b) < v(a)) ? b : a);
  return { s, action: { type: "DISCARD", playerId: pid, cardId: worst } };
}

describe("full match simulation", () => {
  for (const players of [2, 3, 4, 5, 6]) {
    it(`${players} players play a complete match with card conservation`, () => {
      let seedN = players * 7919;
      const rnd = () => ((seedN = (seedN * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
      let s = createMatch({
        players: Array.from({ length: players }, (_, i) => ({ id: `p${i}`, name: `P${i}` })),
        hostId: "p0",
        seed: `sim-${players}`,
        now: 0,
      });
      STATE_CFG = s.config;
      let now = 0;
      for (let step = 0; step < 50_000 && s.status !== "match_over"; step++) {
        const { action } = botStep(s, rnd);
        now += action.type === "TIMEOUT" ? 61_000 : 1_000;
        const res = applyAction(s, action, { now });
        if (!res.ok) throw new Error(`bot action ${JSON.stringify(action)} failed: ${res.error}`);
        s = res.state;
        expect(countCards(s)).toBe(108);
      }
      expect(s.status).toBe("match_over");
      expect(s.results).toHaveLength(players * 2);
      const totals = totalScores(s);
      const sum = s.results.flatMap((r) => r.entries).reduce((a, e) => a + e.points, 0);
      expect(Object.values(totals).reduce((a, b) => a + b, 0)).toBe(sum);
    });
  }
});
