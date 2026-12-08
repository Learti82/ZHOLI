import { describe, expect, it } from "vitest";
import { MemoryRepo } from "../memoryRepo";
import { createRoom, joinRoom, leaveRoom, performAction, startGame, tick, ServiceError } from "../service";
import { normalizeNickname, normalizeRoomCode, parseClientAction } from "../validate";

const T0 = 1_000_000;

async function lobby(n: number) {
  const repo = new MemoryRepo();
  const { code } = await createRoom(repo, "u0", "Ana");
  for (let i = 1; i < n; i++) await joinRoom(repo, code, `u${i}`, `P${i}`);
  return { repo, code };
}

async function expectError(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toSatisfy((e) => e instanceof ServiceError && e.code === code);
}

describe("lobby", () => {
  it("creates a 6-char room code and seats players in join order", async () => {
    const { repo, code } = await lobby(3);
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    const room = (await repo.getRoomByCode(code))!;
    expect((await repo.listPlayers(room.id)).map((p) => p.playerId)).toEqual(["u0", "u1", "u2"]);
  });
  it("rejects a 7th player and unknown codes", async () => {
    const { repo, code } = await lobby(6);
    await expectError(joinRoom(repo, code, "u6", "X"), "ROOM_FULL");
    await expectError(joinRoom(repo, "ZZZZZZ", "u7", "X"), "ROOM_NOT_FOUND");
  });
  it("only the host can start, and needs 2+ players", async () => {
    const solo = await lobby(1);
    await expectError(startGame(solo.repo, solo.code, "u0", T0), "NOT_ENOUGH_PLAYERS");
    const { repo, code } = await lobby(2);
    await expectError(startGame(repo, code, "u1", T0), "NOT_HOST");
    await startGame(repo, code, "u0", T0);
    await expectError(joinRoom(repo, code, "u9", "Late"), "ROOM_STARTED");
    await expectError(startGame(repo, code, "u0", T0), "ROOM_STARTED");
  });
  it("a player who rejoins after refresh keeps their seat", async () => {
    const { repo, code } = await lobby(2);
    await startGame(repo, code, "u0", T0);
    const { roomId } = (await joinRoom(repo, code, "u1", "P1"))!;
    expect(roomId).toBeTruthy();
  });
  it("host leaving the lobby hands over to the next seat", async () => {
    const { repo, code } = await lobby(3);
    await leaveRoom(repo, code, "u0");
    expect((await repo.getRoomByCode(code))!.hostId).toBe("u1");
  });
});

describe("game actions", () => {
  it("publishes only public info, private hands per player", async () => {
    const { repo, code } = await lobby(3);
    await startGame(repo, code, "u0", T0);
    const room = (await repo.getRoomByCode(code))!;
    const pub = repo.published.get(room.id)!;
    const secret = (await repo.loadGame(room.id))!.state;
    const json = JSON.stringify(pub.publicState);
    for (const id of [...Object.values(secret.hands).flat(), ...secret.deck]) expect(json).not.toContain(`"${id}"`);
    expect(json).not.toContain(secret.seed);
    expect(pub.hands.map((h) => h.cards.length).sort()).toEqual([14, 14, 15]);
  });
  it("rejects actions by non-members and out-of-turn players", async () => {
    const { repo, code } = await lobby(2);
    await startGame(repo, code, "u0", T0);
    const room = (await repo.getRoomByCode(code))!;
    const s = (await repo.loadGame(room.id))!.state;
    const other = s.players[(s.turn.playerIndex + 1) % 2].id;
    await expectError(performAction(repo, code, "stranger", { type: "DRAW_DECK", playerId: "stranger" }), "NOT_IN_ROOM");
    await expectError(
      performAction(repo, code, other, { type: "DISCARD", playerId: other, cardId: s.hands[other][0] }),
      "NOT_YOUR_TURN",
    );
  });
  it("applies a valid discard and bumps the version", async () => {
    const { repo, code } = await lobby(2);
    await startGame(repo, code, "u0", T0);
    const room = (await repo.getRoomByCode(code))!;
    const s = (await repo.loadGame(room.id))!.state;
    const me = s.players[s.turn.playerIndex].id;
    const res = await performAction(repo, code, me, { type: "DISCARD", playerId: me, cardId: s.hands[me][0] });
    expect(res.version).toBe(2);
    expect(repo.published.get(room.id)!.publicState.discardTop).toBe(s.hands[me][0]);
  });
  it("retries when a concurrent write wins the race", async () => {
    const { repo, code } = await lobby(2);
    await startGame(repo, code, "u0", T0);
    const room = (await repo.getRoomByCode(code))!;
    const s = (await repo.loadGame(room.id))!.state;
    const me = s.players[s.turn.playerIndex].id;
    // Simulate a stale read on the first attempt.
    const original = repo.commitGame.bind(repo);
    let calls = 0;
    repo.commitGame = async (id, v, p) => (++calls === 1 ? -1 : original(id, v, p));
    await performAction(repo, code, me, { type: "DISCARD", playerId: me, cardId: s.hands[me][0] });
    expect(calls).toBe(2);
  });
  it("tick applies TIMEOUT only after the deadline", async () => {
    const { repo, code } = await lobby(2);
    await startGame(repo, code, "u0", T0);
    expect(await tick(repo, code, "u1", () => T0 + 1000)).toEqual({ changed: false });
    const res = await tick(repo, code, "u1", () => T0 + 61_000);
    expect(res.changed).toBe(true);
  });
});

describe("validation", () => {
  it("normalizes nicknames and codes", () => {
    expect(normalizeNickname("  Ana   Maria ")).toBe("Ana Maria");
    expect(normalizeNickname("")).toBeNull();
    expect(normalizeNickname("x".repeat(21))).toBeNull();
    expect(normalizeRoomCode(" abc234 ")).toBe("ABC234");
    expect(normalizeRoomCode("ABCD10")).toBeNull();
  });
  it("forces the player id from the session and rejects junk", () => {
    expect(parseClientAction({ type: "DRAW_DECK", playerId: "evil" }, "me")).toEqual({ type: "DRAW_DECK", playerId: "me" });
    expect(parseClientAction({ type: "TIMEOUT" }, "me")).toBeNull();
    expect(parseClientAction({ type: "DISCARD", cardId: "ZZ#0" }, "me")).toBeNull();
    expect(parseClientAction({ type: "OPEN", melds: [["7H#0", "8H#0"]] }, "me")).toBeNull();
    expect(parseClientAction({ type: "LAY_OFF", meldId: "m3", cards: ["JK#1"] }, "me")).toEqual({
      type: "LAY_OFF",
      playerId: "me",
      meldId: "m3",
      cards: ["JK#1"],
    });
  });
});
