import { describe, expect, it } from "vitest";
import { bestMelds, zholiBotAction } from "../bot";
import { DEFAULT_CONFIG } from "../config";
import { applyAction, createMatch, currentPlayerId } from "../engine";
import { resolveMelds } from "../melds";
import type { GameState } from "../types";

const cfg = DEFAULT_CONFIG;

function game(players = 2): GameState {
  return createMatch({
    players: Array.from({ length: players }, (_, i) => ({ id: `p${i}`, name: `P${i}` })),
    hostId: "p0",
    seed: "bot-test",
    now: 0,
  });
}

/** p0 to move in the given phase with exactly this hand. */
function rig(hand: string[], phase: "draw" | "play", extra: Partial<GameState> = {}): GameState {
  const s = game();
  s.turn.playerIndex = 0;
  s.turn.phase = phase;
  s.turn.isStarterFirstTurn = false;
  s.hands.p0 = hand;
  return Object.assign(s, extra);
}

describe("bestMelds", () => {
  it("finds runs and sets, using jokers to fill gaps", () => {
    const plan = bestMelds(["5H#0", "6H#0", "JK#0", "8H#0", "KS#0", "KD#0", "KC#1", "2C#0"], cfg, "cards");
    expect(plan.cards).toBe(7);
    expect(resolveMelds(plan.melds, cfg)).not.toBeNull();
    expect(plan.melds.flat()).not.toContain("2C#0");
  });

  it("goal 'value' prefers the higher opening", () => {
    // Either 3-4-5♠ (12) or a set of three queens (30) with the shared... no sharing here: both fit.
    const plan = bestMelds(["3S#0", "4S#0", "5S#0", "QH#0", "QD#0", "QC#0", "9D#0"], cfg, "value");
    expect(plan.value).toBe(42);
  });

  it("can be forced to use a given card", () => {
    const hand = ["7C#0", "7D#0", "7H#0", "8C#0", "9C#0"];
    const plan = bestMelds(hand, cfg, "value", "9C#0");
    expect(plan.melds.flat()).toContain("9C#0");
  });

  it("returns nothing when no meld exists", () => {
    expect(bestMelds(["2S#0", "9H#0", "KD#0"], cfg, "value").melds).toEqual([]);
  });
});

describe("bot decisions", () => {
  it("opens when its melds reach the threshold", () => {
    const s = rig(["QH#0", "QD#0", "QC#0", "KS#0", "KH#0", "KD#0", "2C#0", "7D#0"], "play");
    const a = zholiBotAction(s, "p0");
    expect(a?.type).toBe("OPEN");
    expect(applyAction(s, a!, { now: 1 }).ok).toBe(true);
  });

  it("does not open below the threshold and discards a loose card instead", () => {
    const s = rig(["3S#0", "4S#0", "5S#0", "9D#0", "KC#0", "2H#0"], "play");
    const a = zholiBotAction(s, "p0");
    expect(a?.type).toBe("DISCARD");
    expect(["3S#0", "4S#0", "5S#0"]).not.toContain((a as { cardId: string }).cardId);
  });

  it("takes the discard to open with it", () => {
    const s = rig(["QH#0", "QD#0", "KS#0", "KH#0", "KD#0", "AS#0", "AH#0", "AD#0", "2C#0"], "draw", { discard: ["QC#0"] });
    const a = zholiBotAction(s, "p0");
    expect(a?.type).toBe("TAKE_DISCARD_AND_OPEN");
    expect(applyAction(s, a!, { now: 1 }).ok).toBe(true);
  });

  it("never throws away a joker unless it is the last card", () => {
    const s = rig(["JK#0", "2S#0", "9H#0"], "play");
    expect((zholiBotAction(s, "p0") as { cardId: string }).cardId).not.toBe("JK#0");
    const last = rig(["JK#0"], "play", { openings: { p0: 60, p1: null } });
    expect(zholiBotAction(last, "p0")).toEqual({ type: "DISCARD", playerId: "p0", cardId: "JK#0" });
  });

  it("takes a joker from the table when it holds the card the joker stands for", () => {
    const s = rig(["9D#1", "2S#0", "KH#0"], "play", { openings: { p0: 60, p1: 55 } });
    s.melds = [{ id: "m1", owner: "p1", kind: "run", suit: "D", cards: [{ id: "8D#0", pos: 8 }, { id: "JK#0", pos: 9 }, { id: "TD#0", pos: 10 }] }];
    expect(zholiBotAction(s, "p0")).toEqual({ type: "SWAP_JOKER", playerId: "p0", meldId: "m1", cardId: "9D#1" });
  });

  it("waits when it is not its turn", () => {
    const s = rig(["2S#0"], "play");
    expect(zholiBotAction(s, "p1")).toBeNull();
  });
});

describe("bots play whole matches", () => {
  for (const players of [2, 3, 4, 6]) {
    it(`${players} bots finish a match with only legal moves`, () => {
      let s = createMatch({
        players: Array.from({ length: players }, (_, i) => ({ id: `b${i}`, name: `B${i}` })),
        hostId: "b0",
        seed: `bots-${players}`,
        now: 0,
      });
      let now = 0;
      let closed = 0;
      for (let step = 0; step < 60_000 && s.status !== "match_over"; step++) {
        now += 1000;
        if (s.status === "round_over") {
          const next = applyAction(s, { type: "NEXT_ROUND", playerId: "b0" }, { now });
          if (!next.ok) throw new Error(next.error);
          s = next.state;
          continue;
        }
        const pid = currentPlayerId(s);
        const action = zholiBotAction(s, pid);
        expect(action).not.toBeNull();
        const res = applyAction(s, action!, { now });
        if (!res.ok) throw new Error(`bot move ${JSON.stringify(action)} rejected: ${res.error}`);
        if (res.events.some((e) => e.type === "round_over" && e.result.reason === "closed")) closed++;
        s = res.state;
      }
      expect(s.status).toBe("match_over");
      expect(s.results).toHaveLength(players * 2);
      // Bots actually win rounds instead of just running the deck out.
      expect(closed).toBeGreaterThan(players);
    });
  }
});
