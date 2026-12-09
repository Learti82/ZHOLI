import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, nextThreshold, totalRoundsFor } from "../config";
import { buildShoe } from "../cards";
import { applyAction, createMatch } from "../engine";
import { toPrivateHands, toPublicState } from "../projection";
import type { Action, ApplyResult, GameState } from "../types";
import { NOW, c, cs, setup } from "./helpers";

function ok(r: ApplyResult): GameState {
  if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
  return r.state;
}
const act = (s: GameState, a: Action, now = NOW) => applyAction(s, a, { now });

// Opening melds: T♠ J♠ Q♠ = 30, 7♥ 7♦ 7♣ = 21, 5♥ 5♦ 5♣ 5♠ = 20
const RUN30 = cs("TS", "JS", "QS");
const SET21 = cs("7H", "7D", "7C");
const SET20 = cs("5H", "5D", "5C", "5S");
const FILLER = cs("2D", "4C", "9D", "KH");

describe("deal & match setup", () => {
  it("uses 108 cards from the configured deck/joker counts", () => {
    expect(buildShoe(DEFAULT_CONFIG)).toHaveLength(108);
    expect(new Set(buildShoe(DEFAULT_CONFIG)).size).toBe(108);
  });
  it("deals 14 cards, 15 to the starter, who only discards first", () => {
    const s = createMatch({
      players: ["a", "b", "c", "d"].map((id) => ({ id, name: id })),
      hostId: "a",
      seed: "x",
      now: NOW,
    });
    const starter = s.players[s.turn.playerIndex].id;
    for (const p of s.players) expect(s.hands[p.id]).toHaveLength(p.id === starter ? 15 : 14);
    expect(s.deck).toHaveLength(108 - 57);
    expect(s.turn.phase).toBe("play");
    expect(act(s, { type: "DRAW_DECK", playerId: starter })).toEqual({ ok: false, error: "WRONG_PHASE" });
  });
  it("3 players → 6 rounds, 4 players → 8 rounds", () => {
    expect(totalRoundsFor(3, DEFAULT_CONFIG)).toBe(6);
    expect(totalRoundsFor(4, DEFAULT_CONFIG)).toBe(8);
    const s = createMatch({ players: ["a", "b", "c"].map((id) => ({ id, name: id })), hostId: "a", seed: "y", now: NOW });
    expect(s.totalRounds).toBe(6);
  });
  it("is deterministic for a seed", () => {
    const mk = () => createMatch({ players: [{ id: "a", name: "a" }, { id: "b", name: "b" }], hostId: "a", seed: "same", now: NOW });
    expect(mk().hands).toEqual(mk().hands);
  });
});

describe("turn order", () => {
  it("rejects actions out of turn", () => {
    const s = setup({ hands: [FILLER, FILLER] });
    expect(act(s, { type: "DRAW_DECK", playerId: "p1" })).toEqual({ ok: false, error: "NOT_YOUR_TURN" });
  });
  it("draw → discard passes the turn", () => {
    let s = setup({ hands: [FILLER, FILLER] });
    s = ok(act(s, { type: "DRAW_DECK", playerId: "p0" }));
    expect(s.hands.p0).toHaveLength(5);
    expect(act(s, { type: "DRAW_DECK", playerId: "p0" })).toEqual({ ok: false, error: "WRONG_PHASE" });
    s = ok(act(s, { type: "DISCARD", playerId: "p0", cardId: c("KH") }));
    expect(s.turn.playerIndex).toBe(1);
    expect(s.turn.phase).toBe("draw");
    expect(s.discard.at(-1)).toBe(c("KH"));
  });
  it("cannot open or discard before drawing", () => {
    const s = setup({ hands: [[...RUN30, ...SET21, ...FILLER], FILLER] });
    expect(act(s, { type: "OPEN", playerId: "p0", melds: [RUN30, SET21] })).toEqual({ ok: false, error: "WRONG_PHASE" });
    expect(act(s, { type: "DISCARD", playerId: "p0", cardId: c("KH") })).toEqual({ ok: false, error: "WRONG_PHASE" });
  });
  it("reshuffles the discard pile (except its top) when the deck is empty", () => {
    let s = setup({ hands: [FILLER, FILLER], deck: [], discard: cs("3S", "4S", "5S") });
    s = ok(act(s, { type: "DRAW_DECK", playerId: "p0" }));
    expect(s.discard).toEqual(cs("5S"));
    expect(s.deck).toHaveLength(1);
    expect(s.hands.p0).toHaveLength(5);
  });
  it("ends the round without a winner when nothing is left to draw", () => {
    const s = ok(act(setup({ hands: [FILLER, FILLER], deck: [], discard: cs("5S") }), { type: "DRAW_DECK", playerId: "p0" }));
    expect(s.status).toBe("round_over");
    expect(s.results[0].reason).toBe("deck_exhausted");
    expect(s.results[0].entries.map((e) => e.points)).toEqual([100, 100]);
  });
});

describe("opening", () => {
  const hand = [...RUN30, ...SET21, ...SET20, ...FILLER];
  const base = () => setup({ hands: [hand, FILLER], phase: "play" });

  it("rejects 50 and accepts 51 for the first opener", () => {
    expect(act(base(), { type: "OPEN", playerId: "p0", melds: [RUN30, SET20] })).toEqual({ ok: false, error: "BELOW_THRESHOLD" });
    const s = ok(act(base(), { type: "OPEN", playerId: "p0", melds: [RUN30, SET21] }));
    expect(s.openings.p0).toBe(51);
    expect(s.melds).toHaveLength(2);
    expect(s.hands.p0).toHaveLength(hand.length - 6);
  });
  it("the next opener needs at least the first opening + 1 (52)", () => {
    expect(nextThreshold(51, DEFAULT_CONFIG)).toBe(52);
    const s = setup({ hands: [FILLER, hand], current: 1, phase: "play", openings: [51, null], firstOpeningValue: 51 });
    expect(act(s, { type: "OPEN", playerId: "p1", melds: [RUN30, SET21] })).toEqual({ ok: false, error: "BELOW_THRESHOLD" });
    const s2 = ok(act(s, { type: "OPEN", playerId: "p1", melds: [RUN30, SET21, SET20] }));
    expect(s2.openings.p1).toBe(71);
    // A bigger later opening does not raise the bar: it stays first opening + 1.
    expect(s2.firstOpeningValue).toBe(51);
    expect(toPublicState(s2).threshold).toBe(52);
  });
  it("only the first opening sets the threshold for the whole round", () => {
    // p0 opens with 80; p1 then opens with 90; p2 still only needs 81.
    const run80 = [...cs("TS", "JS", "QS", "KS", "AS"), ...cs("TH", "JH", "QH")];
    const run90 = [...cs("TD", "JD", "QD", "KD", "AD"), ...cs("TC", "JC", "QC", "KC")];
    const run81 = [...cs("TH#1", "JH#1", "QH#1"), ...cs("TD#1", "JD#1", "QD#1"), ...cs("7S", "7C", "7H")];
    let s = setup({ players: 3, hands: [[...run80, c("4D"), c("6H")], [...run90, c("4D#1"), c("6H#1")], [...run81, c("5D")]], phase: "play" });
    s = ok(act(s, { type: "OPEN", playerId: "p0", melds: [run80.slice(0, 5), run80.slice(5)] }));
    expect(toPublicState(s).threshold).toBe(81);
    s = ok(act(s, { type: "DISCARD", playerId: "p0", cardId: c("4D") }));
    s = ok(act(s, { type: "DRAW_DECK", playerId: "p1" }));
    s = ok(act(s, { type: "OPEN", playerId: "p1", melds: [run90.slice(0, 5), run90.slice(5)] }));
    expect(s.openings.p1).toBe(90);
    expect(toPublicState(s).threshold).toBe(81);
    s = ok(act(s, { type: "DISCARD", playerId: "p1", cardId: c("4D#1") }));
    s = ok(act(s, { type: "DRAW_DECK", playerId: "p2" }));
    expect(act(s, { type: "OPEN", playerId: "p2", melds: [run81.slice(0, 3), run81.slice(3, 6)] })).toEqual({ ok: false, error: "BELOW_THRESHOLD" });
    s = ok(act(s, { type: "OPEN", playerId: "p2", melds: [run81.slice(0, 3), run81.slice(3, 6), run81.slice(6)] }));
    expect(s.openings.p2).toBe(81);
  });
  it("the starter may open on the first (discard-only) turn", () => {
    const s = setup({ hands: [hand, FILLER], phase: "play", starterFirstTurn: true });
    expect(act(s, { type: "OPEN", playerId: "p0", melds: [RUN30, SET21] }).ok).toBe(true);
  });
  it("rejects invalid melds and cards not in hand", () => {
    expect(act(base(), { type: "OPEN", playerId: "p0", melds: [cs("TS", "JS", "2D")] })).toEqual({ ok: false, error: "INVALID_MELD" });
    expect(act(base(), { type: "OPEN", playerId: "p0", melds: [cs("8S", "8H", "8D")] })).toEqual({ ok: false, error: "CARD_NOT_IN_HAND" });
  });
  it("cannot meld or lay off before opening", () => {
    expect(act(base(), { type: "MELD", playerId: "p0", melds: [RUN30] })).toEqual({ ok: false, error: "NOT_OPENED" });
  });
  it("after opening can meld and lay off on any meld", () => {
    let s = setup({ hands: [[...SET20, c("8C"), ...FILLER], FILLER], phase: "play", openings: [60, 55] });
    s.melds = [{ id: "m1", owner: "p1", kind: "set", rank: 8, cards: cs("8S", "8H", "8D").map((id) => ({ id, pos: 8 })) }];
    s = ok(act(s, { type: "MELD", playerId: "p0", melds: [SET20] }));
    s = ok(act(s, { type: "LAY_OFF", playerId: "p0", meldId: "m1", cards: cs("8C") }));
    expect(s.melds[0].cards).toHaveLength(4);
    expect(s.hands.p0).toEqual(FILLER);
  });
});

describe("swapping a joker on the table", () => {
  const REST = cs("2D", "4C", "KH");
  const run = (owner: string) => ({
    id: "m1",
    owner,
    kind: "run" as const,
    suit: "D" as const,
    cards: [{ id: c("8D"), pos: 8 }, { id: "JK#0", pos: 9 }, { id: c("TD"), pos: 10 }],
  });
  it("puts the natural card in the joker's place and gives the joker to the player", () => {
    const s = setup({ hands: [[c("9D"), ...REST], FILLER], phase: "play", openings: [60, 55] });
    s.melds = [run("p1")];
    const r = ok(act(s, { type: "SWAP_JOKER", playerId: "p0", meldId: "m1", cardId: c("9D") }));
    expect(r.melds[0].cards).toEqual([{ id: c("8D"), pos: 8 }, { id: c("9D"), pos: 9 }, { id: c("TD"), pos: 10 }]);
    expect(r.hands.p0).toEqual([...REST, "JK#0"]);
    expect(r.turn.phase).toBe("play");
  });
  it("works with the second copy of the card and for sets (any missing suit)", () => {
    const s = setup({ hands: [[c("9D#1"), c("7S"), ...REST], FILLER], phase: "play", openings: [60, 55] });
    s.melds = [run("p1"), { id: "m2", owner: "p1", kind: "set", rank: 7, cards: [c("7H"), c("7D"), "JK#1"].map((id) => ({ id, pos: 7 })) }];
    let r = ok(act(s, { type: "SWAP_JOKER", playerId: "p0", meldId: "m1", cardId: c("9D#1") }));
    r = ok(act(r, { type: "SWAP_JOKER", playerId: "p0", meldId: "m2", cardId: c("7S") }));
    expect(r.hands.p0).toEqual([...REST, "JK#0", "JK#1"]);
    expect(r.melds[1].cards.map((x) => x.id)).toEqual([c("7H"), c("7D"), c("7S")]);
  });
  it("rejects a card the joker does not stand for, and players who have not opened", () => {
    const s = setup({ hands: [[c("9H"), c("TD#1"), c("9D")], FILLER], phase: "play", openings: [60, 55] });
    s.melds = [run("p1"), { id: "m2", owner: "p1", kind: "set", rank: 7, cards: [c("7H"), c("7D"), "JK#1"].map((id) => ({ id, pos: 7 })) }];
    expect(act(s, { type: "SWAP_JOKER", playerId: "p0", meldId: "m1", cardId: c("9H") })).toEqual({ ok: false, error: "INVALID_JOKER_SWAP" });
    expect(act(s, { type: "SWAP_JOKER", playerId: "p0", meldId: "m1", cardId: c("TD#1") })).toEqual({ ok: false, error: "INVALID_JOKER_SWAP" });
    expect(act(s, { type: "SWAP_JOKER", playerId: "p0", meldId: "m2", cardId: c("9D") })).toEqual({ ok: false, error: "INVALID_JOKER_SWAP" });
    const unopened = setup({ hands: [[c("9D")], FILLER], phase: "play", openings: [null, 55] });
    unopened.melds = [run("p1")];
    expect(act(unopened, { type: "SWAP_JOKER", playerId: "p0", meldId: "m1", cardId: c("9D") })).toEqual({ ok: false, error: "NOT_OPENED" });
  });
  it("an ace takes a joker standing at either end of a run", () => {
    const s = setup({ hands: [[c("AD"), ...REST], FILLER], phase: "play", openings: [60, 55] });
    s.melds = [{ id: "m1", owner: "p1", kind: "run", suit: "D", cards: [{ id: c("QD"), pos: 12 }, { id: c("KD"), pos: 13 }, { id: "JK#0", pos: 14 }] }];
    const r = ok(act(s, { type: "SWAP_JOKER", playerId: "p0", meldId: "m1", cardId: c("AD") }));
    expect(r.melds[0].cards[2]).toEqual({ id: c("AD"), pos: 14 });
  });
});

describe("taking the discard", () => {
  it("is rejected while not opened", () => {
    const s = setup({ hands: [FILLER, FILLER], discard: cs("QD") });
    expect(act(s, { type: "TAKE_DISCARD", playerId: "p0" })).toEqual({ ok: false, error: "NOT_OPENED" });
  });
  it("is allowed after opening; the card is then yours and any card may be discarded", () => {
    let s = setup({ hands: [FILLER, FILLER], discard: cs("QD"), openings: [55, null] });
    s = ok(act(s, { type: "TAKE_DISCARD", playerId: "p0" }));
    expect(s.hands.p0).toContain(c("QD"));
    const back = ok(act(s, { type: "DISCARD", playerId: "p0", cardId: c("QD") }));
    expect(back.discard.at(-1)).toBe(c("QD"));
    const other = ok(act(s, { type: "DISCARD", playerId: "p0", cardId: FILLER[0] }));
    expect(other.hands.p0).toContain(c("QD"));
  });
  it("allows an unopened player to take it if they open with it in the same turn", () => {
    const hand = [...cs("TS", "JS"), ...SET21, ...FILLER];
    const s = setup({ hands: [hand, FILLER], discard: cs("QS") });
    const s2 = ok(act(s, { type: "TAKE_DISCARD_AND_OPEN", playerId: "p0", melds: [cs("TS", "JS", "QS"), SET21] }));
    expect(s2.openings.p0).toBe(51);
    expect(s2.discard).toHaveLength(0);
    expect(s2.turn.phase).toBe("play");
  });
  it("rejects take-and-open when the taken card is not used", () => {
    const hand = [...RUN30, ...SET21, ...FILLER];
    const s = setup({ hands: [hand, FILLER], discard: cs("3H") });
    expect(act(s, { type: "TAKE_DISCARD_AND_OPEN", playerId: "p0", melds: [RUN30, SET21] })).toEqual({
      ok: false,
      error: "DISCARD_CARD_NOT_USED",
    });
  });
});

describe("closing & scoring", () => {
  it("simple close: winner −50, opened loser pays hand, unopened loser +100", () => {
    const s = setup({
      players: 3,
      hands: [cs("KH"), cs("9D", "AS", "JK#1"), cs("2C", "3D")],
      phase: "play",
      openings: [60, 70, null],
    });
    const r = ok(act(s, { type: "DISCARD", playerId: "p0", cardId: c("KH") }));
    expect(r.status).toBe("round_over");
    const res = r.results[0];
    expect(res).toMatchObject({ winnerId: "p0", han: false, jokerClose: false });
    expect(res.entries.map((e) => e.points)).toEqual([-50, 9 + 10 + 25, 100]);
  });
  it("closing by melding everything (no discard) also ends the round", () => {
    const s = setup({ hands: [SET21, FILLER], phase: "play", openings: [60, null] });
    const r = ok(act(s, { type: "MELD", playerId: "p0", melds: [SET21] }));
    expect(r.results[0].winnerId).toBe("p0");
    expect(r.results[0].entries[0].points).toBe(-50);
  });
  it("Han close: −100 for the winner, losers' points doubled", () => {
    const s = setup({
      players: 3,
      hands: [[...RUN30, ...SET21, c("4H")], cs("9D", "AS", "JK#1"), cs("2C", "3D")],
      phase: "play",
      openings: [null, 70, null],
      firstOpeningValue: 50,
    });
    let r = ok(act(s, { type: "OPEN", playerId: "p0", melds: [RUN30, SET21] }));
    r = ok(act(r, { type: "DISCARD", playerId: "p0", cardId: c("4H") }));
    const res = r.results[0];
    expect(res.han).toBe(true);
    expect(res.entries.map((e) => e.points)).toEqual([-100, 2 * 44, 200]);
  });
  it("no Han when cards went onto another player's meld that turn: a normal −50 close", () => {
    const s = setup({
      players: 3,
      hands: [[...RUN30, ...SET21, c("8C"), c("4H")], cs("9D", "AS", "JK#1"), cs("2C", "3D")],
      phase: "play",
      openings: [null, 70, null],
      firstOpeningValue: 50,
    });
    s.melds = [{ id: "m9", owner: "p1", kind: "set", rank: 8, cards: cs("8S", "8H", "8D").map((id) => ({ id, pos: 8 })) }];
    let r = ok(act(s, { type: "OPEN", playerId: "p0", melds: [RUN30, SET21] }));
    r = ok(act(r, { type: "LAY_OFF", playerId: "p0", meldId: "m9", cards: cs("8C") }));
    r = ok(act(r, { type: "DISCARD", playerId: "p0", cardId: c("4H") }));
    const res = r.results[0];
    expect(res.han).toBe(false);
    expect(res.entries.map((e) => e.points)).toEqual([-50, 44, 100]);
  });
  it("no Han when the closing move itself is a lay-off on the opponent's meld", () => {
    const s = setup({ hands: [[...RUN30, ...SET21, c("8C")], cs("9D", "AS")], phase: "play", openings: [null, 70], firstOpeningValue: 50 });
    s.melds = [{ id: "m9", owner: "p1", kind: "set", rank: 8, cards: cs("8S", "8H", "8D").map((id) => ({ id, pos: 8 })) }];
    let r = ok(act(s, { type: "OPEN", playerId: "p0", melds: [RUN30, SET21] }));
    r = ok(act(r, { type: "LAY_OFF", playerId: "p0", meldId: "m9", cards: cs("8C") }));
    expect(r.status).toBe("round_over");
    expect(r.results[0].han).toBe(false);
    expect(r.results[0].entries.map((e) => e.points)).toEqual([-50, 19]);
  });
  it("no Han after taking the discard to open, then selling a card to the opponent", () => {
    const s = setup({ hands: [[...cs("TS", "JS"), ...SET21, c("8C")], cs("9D", "AS")], discard: cs("QS"), openings: [null, 70], firstOpeningValue: 50 });
    s.melds = [{ id: "m9", owner: "p1", kind: "set", rank: 8, cards: cs("8S", "8H", "8D").map((id) => ({ id, pos: 8 })) }];
    let r = ok(act(s, { type: "TAKE_DISCARD_AND_OPEN", playerId: "p0", melds: [cs("TS", "JS", "QS"), SET21] }));
    r = ok(act(r, { type: "LAY_OFF", playerId: "p0", meldId: "m9", cards: cs("8C") }));
    expect(r.results[0]).toMatchObject({ winnerId: "p0", han: false });
    expect(r.results[0].entries[0].points).toBe(-50);
  });
  it("a player who opened on an earlier turn does not get Han", () => {
    const s = setup({ hands: [cs("4H"), FILLER], phase: "play", openings: [55, null] });
    const r = ok(act(s, { type: "DISCARD", playerId: "p0", cardId: c("4H") }));
    expect(r.results[0].han).toBe(false);
  });
  it("Joker close gives −150", () => {
    const s = setup({ hands: [cs("JK#2"), cs("5D")], phase: "play", openings: [55, 60] });
    const r = ok(act(s, { type: "DISCARD", playerId: "p0", cardId: "JK#2" }));
    expect(r.results[0]).toMatchObject({ jokerClose: true });
    expect(r.results[0].entries.map((e) => e.points)).toEqual([-150, 5]);
  });
  it("Han + Joker close: −150 and losers doubled", () => {
    const s = setup({ hands: [[...RUN30, ...SET21, "JK#0"], cs("5D")], phase: "play", openings: [null, 60] });
    let r = ok(act(s, { type: "OPEN", playerId: "p0", melds: [RUN30, SET21] }));
    r = ok(act(r, { type: "DISCARD", playerId: "p0", cardId: "JK#0" }));
    expect(r.results[0].entries.map((e) => e.points)).toEqual([-150, 10]);
  });
});

describe("timeouts", () => {
  it("auto-draws and discards the drawn card", () => {
    const s = setup({ hands: [FILLER, FILLER], deck: cs("6S") });
    expect(act(s, { type: "TIMEOUT" })).toEqual({ ok: false, error: "NOT_TIMED_OUT" });
    const r = ok(act(s, { type: "TIMEOUT" }, NOW + 60_000));
    expect(r.hands.p0).toEqual(FILLER);
    expect(r.discard.at(-1)).toBe(c("6S"));
    expect(r.turn.playerIndex).toBe(1);
  });
  it("discards the highest non-joker when the player already acted", () => {
    const s = setup({ hands: [[...FILLER, "JK#0"], FILLER], phase: "play", starterFirstTurn: true });
    const r = ok(act(s, { type: "TIMEOUT" }, NOW + 60_000));
    expect(r.discard.at(-1)).toBe(c("KH"));
  });
  it("starts the next round after the break; host may start it early", () => {
    const s = setup({ hands: [cs("KH"), FILLER], phase: "play", openings: [55, null] });
    const over = ok(act(s, { type: "DISCARD", playerId: "p0", cardId: c("KH") }));
    expect(act(over, { type: "NEXT_ROUND", playerId: "p1" })).toEqual({ ok: false, error: "NOT_HOST" });
    expect(act(over, { type: "TIMEOUT" })).toEqual({ ok: false, error: "NOT_TIMED_OUT" });
    const next = ok(act(over, { type: "TIMEOUT" }, NOW + 30_000));
    expect(next.round).toBe(2);
    const early = ok(act(over, { type: "NEXT_ROUND", playerId: "p0" }));
    expect(early.round).toBe(2);
    // starter rotates clockwise
    expect(early.turn.playerIndex).toBe((over.firstStarterIndex + 1) % 2);
  });
});

describe("projection hides private information", () => {
  it("public state contains no hand cards or deck order", () => {
    const s = createMatch({ players: [{ id: "a", name: "A" }, { id: "b", name: "B" }], hostId: "a", seed: "z", now: NOW });
    const pub = JSON.stringify(toPublicState(s));
    for (const id of [...s.hands.a, ...s.hands.b, ...s.deck]) expect(pub).not.toContain(`"${id}"`);
    expect(toPrivateHands(s).find((h) => h.playerId === "a")!.cards).toEqual(s.hands.a);
  });
  it("does not mutate the input state", () => {
    const s = setup({ hands: [FILLER, FILLER] });
    const before = JSON.stringify(s);
    act(s, { type: "DRAW_DECK", playerId: "p0" });
    expect(JSON.stringify(s)).toBe(before);
  });
});
