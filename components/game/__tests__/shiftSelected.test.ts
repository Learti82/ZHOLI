import { describe, expect, it } from "vitest";
import { shiftSelected } from "../Hand";

describe("shiftSelected", () => {
  const order = ["a", "b", "c", "d", "e"];
  it("moves one card left and right", () => {
    expect(shiftSelected(order, new Set(["c"]), -1)).toEqual(["a", "c", "b", "d", "e"]);
    expect(shiftSelected(order, new Set(["c"]), 1)).toEqual(["a", "b", "d", "c", "e"]);
  });
  it("moves a group together and stops at the edges", () => {
    expect(shiftSelected(order, new Set(["b", "c"]), -1)).toEqual(["b", "c", "a", "d", "e"]);
    expect(shiftSelected(order, new Set(["a", "b"]), -1)).toEqual(order);
    expect(shiftSelected(order, new Set(["d", "e"]), 1)).toEqual(order);
    expect(shiftSelected(order, new Set(["a", "c"]), 1)).toEqual(["b", "a", "d", "c", "e"]);
  });
});
