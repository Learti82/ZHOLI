import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG as cfg } from "../config";
import { layOffCards, meldValue, resolveMeld, resolveMelds } from "../melds";
import type { TableMeld } from "../types";
import { cs } from "./helpers";

const value = (ids: string[]) => {
  const m = resolveMeld(cs(...ids), cfg);
  return m ? meldValue(m) : null;
};

describe("sets", () => {
  it("accepts 3 or 4 of a rank in different suits", () => {
    expect(resolveMeld(cs("8S", "8H", "8D"), cfg)?.kind).toBe("set");
    expect(value(["8S", "8H", "8D", "8C"])).toBe(32);
  });
  it("rejects a duplicate card (J♥ J♥ J♠)", () => {
    expect(resolveMeld(cs("JH#0", "JH#1", "JS#0"), cfg)).toBeNull();
  });
  it("rejects more than 4 cards", () => {
    expect(resolveMeld(cs("8S", "8H", "8D", "8C", "JK#0"), cfg)).toBeNull();
  });
  it("values aces at 10 in a set", () => {
    expect(value(["AS", "AH", "AD"])).toBe(30);
  });
  it("joker fills a set at the set's rank", () => {
    expect(value(["8S", "8H", "JK#0"])).toBe(24);
  });
  it("requires at least two natural cards", () => {
    expect(resolveMeld(cs("8S", "JK#0", "JK#1"), cfg)).toBeNull();
  });
});

describe("runs", () => {
  it("accepts consecutive same-suit cards", () => {
    expect(value(["7H", "8H", "9H"])).toBe(24);
    expect(value(["JS", "QS", "KS", "AS"])).toBe(40);
  });
  it("A-2-3 counts the ace as 1", () => {
    expect(value(["AH", "2H", "3H"])).toBe(6);
  });
  it("Q-K-A counts the ace as 10", () => {
    expect(value(["QH", "KH", "AH"])).toBe(30);
  });
  it("rejects K-A-2 (no wrap-around)", () => {
    expect(resolveMeld(cs("KH", "AH", "2H"), cfg)).toBeNull();
  });
  it("rejects mixed suits, gaps and duplicates", () => {
    expect(resolveMeld(cs("7H", "8S", "9H"), cfg)).toBeNull();
    expect(resolveMeld(cs("7H", "8H", "TH"), cfg)).toBeNull();
    expect(resolveMeld(cs("7H#0", "7H#1", "8H"), cfg)).toBeNull();
  });
  it("rejects a run using the ace both low and high", () => {
    const all = ["AH#0", "2H", "3H", "4H", "5H", "6H", "7H", "8H", "9H", "TH", "JH", "QH", "KH", "AH#1"];
    expect(resolveMeld(cs(...all), cfg)).toBeNull();
    // A..K of one suit is also 2..A with the ace high, which scores more
    expect(value(all.slice(0, 13))).toBe(44 + 40 + 10);
  });
  it("joker fills an internal gap with that card's value", () => {
    const m = resolveMeld(cs("7H", "JK#0", "9H"), cfg)!;
    expect(m.cards.map((x) => x.pos)).toEqual([7, 8, 9]);
    expect(meldValue(m)).toBe(24);
  });
  it("end joker goes to the higher-value end", () => {
    const m = resolveMeld(cs("7H", "8H", "JK#0"), cfg)!;
    expect(m.cards.find((x) => x.id === "JK#0")!.pos).toBe(9);
    // Cannot go past the ace: K-A + joker → Q-K-A
    const m2 = resolveMeld(cs("KH", "AH", "JK#0"), cfg)!;
    expect(m2.cards.map((x) => x.pos)).toEqual([12, 13, 14]);
    // A-2 + joker → A-2-3
    const m3 = resolveMeld(cs("AH", "2H", "JK#0"), cfg)!;
    expect(m3.cards.map((x) => x.pos)).toEqual([1, 2, 3]);
    expect(meldValue(m3)).toBe(6);
  });
  it("resolveMelds rejects the same card used twice", () => {
    expect(resolveMelds([cs("7H", "8H", "9H"), cs("9H", "9S", "9D")], cfg)).toBeNull();
  });
});

describe("laying off", () => {
  const run: TableMeld = {
    id: "m1",
    owner: "p0",
    kind: "run",
    suit: "H",
    cards: [
      { id: "7H#0", pos: 7 },
      { id: "JK#0", pos: 8 },
      { id: "9H#0", pos: 9 },
    ],
  };
  it("extends a run at either end", () => {
    expect(layOffCards(run, cs("6H"), cfg)!.map((x) => x.pos)).toEqual([6, 7, 8, 9]);
    expect(layOffCards(run, cs("TH", "JH"), cfg)!.map((x) => x.pos)).toEqual([7, 8, 9, 10, 11]);
  });
  it("cannot replace a joker already on the table", () => {
    expect(layOffCards(run, cs("8H"), cfg)).toBeNull();
  });
  it("rejects wrong suit or non-adjacent card", () => {
    expect(layOffCards(run, cs("TS"), cfg)).toBeNull();
    expect(layOffCards(run, cs("QH"), cfg)).toBeNull();
  });
  it("adds an ace high only after K", () => {
    const top: TableMeld = { ...run, cards: [{ id: "JH#0", pos: 11 }, { id: "QH#0", pos: 12 }, { id: "KH#0", pos: 13 }] };
    expect(layOffCards(top, cs("AH"), cfg)!.map((x) => x.pos)).toEqual([11, 12, 13, 14]);
  });
  it("fills a set up to 4 with distinct suits", () => {
    const set: TableMeld = { id: "m2", owner: "p0", kind: "set", rank: 8, cards: cs("8S", "8H", "8D").map((id) => ({ id, pos: 8 })) };
    expect(layOffCards(set, cs("8C"), cfg)).toHaveLength(4);
    expect(layOffCards(set, cs("8H#1"), cfg)).toBeNull();
    expect(layOffCards(set, cs("8C", "JK#0"), cfg)).toBeNull();
  });
});
