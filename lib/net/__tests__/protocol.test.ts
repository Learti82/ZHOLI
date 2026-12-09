import { afterEach, describe, expect, it } from "vitest";
import { MemoryHub } from "../bus";
import { ClientController } from "../client";
import { deriveShared, generateKeys, importPrivate, randomId, seal, unseal } from "../crypto";
import { HostController, newHostRecord, AWAY_MS, type HostRecord } from "../host";
import { topics, type ClientAction, type RoomView } from "../protocol";
import type { GameState } from "@/lib/engine";

const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 3000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error("timeout waiting for condition");
    await wait(10);
  }
}

let clock = 1_000_000;
const now = () => clock;
const stoppers: (() => void)[] = [];
afterEach(() => {
  stoppers.splice(0).forEach((s) => s());
});

async function setupHost(hub: MemoryHub, saved: { rec: HostRecord | null }, rec?: HostRecord) {
  const keys = await generateKeys();
  const record = rec ?? newHostRecord("ABC234", "Ana", randomId(12), keys);
  const views: RoomView[] = [];
  const host = new HostController(record, {
    bus: hub.factory,
    now,
    save: (r) => (saved.rec = r ? structuredClone(r) : null),
    onView: (v) => views.push(v),
    seed: () => "fixed-seed",
  });
  await host.start();
  stoppers.push(() => host.stop());
  return { host, views, last: () => views[views.length - 1] };
}

async function setupClient(hub: MemoryHub, name: string, dev = randomId(12), keys?: Awaited<ReturnType<typeof generateKeys>>) {
  const k = keys ?? (await generateKeys());
  const views: RoomView[] = [];
  const c = new ClientController("ABC234", { dev, keys: k }, name, { bus: hub.factory, now, onView: (v) => views.push(v) });
  await c.start();
  stoppers.push(() => c.stop());
  return { c, dev, keys: k, last: () => views[views.length - 1] };
}

async function lobbyOf3() {
  const hub = new MemoryHub();
  const saved = { rec: null as HostRecord | null };
  const h = await setupHost(hub, saved);
  const b = await setupClient(hub, "Besi");
  const c = await setupClient(hub, "Cimi");
  await until(() => h.last().members.length === 3 && !!b.last().me && !!c.last().me);
  return { hub, saved, h, b, c };
}

describe("serverless rooms over a relay", () => {
  it("players join the host's lobby and see each other", async () => {
    const { b, c } = await lobbyOf3();
    await until(() => c.last().members.length === 3);
    expect(c.last().members.map((m) => m.name)).toEqual(["Ana", "Besi", "Cimi"]);
    expect(b.last().members[0].isHost).toBe(true);
  });

  it("start deals 15/14/14 and each player gets only their own hand", async () => {
    const { hub, h, b, c } = await lobbyOf3();
    expect((await h.host.startGame()).ok).toBe(true);
    await until(() => !!b.last().hand && !!c.last().hand && b.last().game !== null);
    const sizes = [h.last().hand!.cards.length, b.last().hand!.cards.length, c.last().hand!.cards.length].sort();
    expect(sizes).toEqual([14, 14, 15]);

    // Nothing on the wire reveals a hand in plain text.
    const secret = h.host.record.game!;
    const plain = hub.wire.map((w) => w.body).join("\n");
    for (const id of [...Object.values(secret.hands).flat(), ...secret.deck]) expect(plain).not.toContain(`"${id}"`);
    expect(plain).not.toContain("fixed-seed");
  });

  it("an eavesdropper cannot read another player's hand", async () => {
    const { hub, h, b } = await lobbyOf3();
    await h.host.startGame();
    await until(() => !!b.last().hand);
    const spy = await generateKeys();
    const spyKey = await deriveShared(await importPrivate(spy), h.host.record.keys.pub);
    const toB = hub.wire.filter((w) => w.topic === topics.toDevice("ABC234", b.dev)).map((w) => JSON.parse(w.body));
    expect(toB.length).toBeGreaterThan(0);
    for (const m of toB) expect(await unseal(spyKey, m)).toBeNull();
  });

  it("validates moves on the host: out-of-turn rejected, valid discard applied", async () => {
    const { h, b, c } = await lobbyOf3();
    await h.host.startGame();
    await until(() => !!b.last().hand && !!c.last().hand);
    const g = h.host.record.game!;
    const starterPid = g.players[g.turn.playerIndex].id;
    const players = [
      { pid: h.host.record.hostPid, act: (a: Parameters<typeof h.host.act>[0]) => h.host.act(a), hand: () => h.last().hand! },
      { pid: b.last().me!, act: (a: Parameters<typeof h.host.act>[0]) => b.c.act(a), hand: () => b.last().hand! },
      { pid: c.last().me!, act: (a: Parameters<typeof h.host.act>[0]) => c.c.act(a), hand: () => c.last().hand! },
    ];
    const starter = players.find((p) => p.pid === starterPid)!;
    const other = players.find((p) => p.pid !== starterPid)!;
    expect(await other.act({ type: "DISCARD", cardId: other.hand().cards[0] })).toEqual({ ok: false, error: "NOT_YOUR_TURN" });
    const card = starter.hand().cards[0];
    expect(await starter.act({ type: "DISCARD", cardId: card })).toEqual({ ok: true });
    await until(() => b.last().game?.discardTop === card && c.last().game?.discardTop === card);
    expect(starter.hand().cards).not.toContain(card);
  });

  it("rejects actions forged with someone else's device id", async () => {
    const { hub, h, b } = await lobbyOf3();
    await h.host.startGame();
    await until(() => !!b.last().hand);
    const before = h.host.record.version;
    const spy = await generateKeys();
    const spyKey = await deriveShared(await importPrivate(spy), h.host.record.keys.pub);
    const box = await seal(spyKey, { k: "act", aid: "x1", action: { type: "DRAW_DECK" } });
    const bus = await hub.factory([], { onMessage: () => {} });
    bus.publish(topics.toHost("ABC234"), { t: "sec", from: b.dev, ...box });
    await wait(100);
    expect(h.host.record.version).toBe(before);
  });

  it("host applies the 60s timeout on its own clock", async () => {
    const { h, b } = await lobbyOf3();
    await h.host.startGame();
    await until(() => !!b.last().hand);
    const turn = h.host.record.game!.turn.playerIndex;
    clock += 61_000;
    await until(() => h.host.record.game!.turn.playerIndex !== turn, 3000);
  });

  it("a refreshed player gets their seat and hand back; a lost device can reclaim an away seat by name", async () => {
    const { hub, h, b } = await lobbyOf3();
    await h.host.startGame();
    await until(() => !!b.last().hand);
    const pid = b.last().me;
    const cards = b.last().hand!.cards;
    b.c.stop();
    // Same device (same id + keys) after a refresh
    const b2 = await setupClient(hub, "Besi", b.dev, b.keys);
    await until(() => b2.last().me === pid && b2.last().hand?.cards.length === cards.length);
    b2.c.stop();
    // New device, same name, after the seat went away
    clock += AWAY_MS + 1_000;
    const b3 = await setupClient(hub, "besi");
    await until(() => b3.last().me === pid && !!b3.last().hand);
    expect(b3.last().hand!.cards).toEqual(h.host.record.game!.hands[pid!]);
  });

  it("late joiners become spectators; a 7th lobby player is refused", async () => {
    const { hub, h } = await lobbyOf3();
    for (const n of ["D", "E", "F"]) await setupClient(hub, n);
    await until(() => h.last().members.length === 6);
    const g = await setupClient(hub, "G");
    await until(() => g.last().connection === "rejected");
    expect(g.last().error).toBe("ROOM_FULL");
    await h.host.startGame();
    const late = await setupClient(hub, "Late");
    await until(() => late.last().role === "spectator" && !!late.last().game);
    expect(late.last().hand).toBeNull();
  });

  it("the host can reload and resume from its saved record", async () => {
    const { hub, saved, h, b } = await lobbyOf3();
    await h.host.startGame();
    await until(() => !!b.last().hand);
    h.host.stop();
    const h2 = await setupHost(hub, saved, structuredClone(saved.rec!));
    expect(h2.host.record.game!.hands).toEqual(h.host.record.game!.hands);
    const g = h2.host.record.game!;
    const starter = g.players[g.turn.playerIndex].id;
    const bPid = b.last().me!;
    if (starter === bPid) {
      expect(await b.c.act({ type: "DISCARD", cardId: b.last().hand!.cards[0] })).toEqual({ ok: true });
    } else {
      expect(await b.c.act({ type: "DRAW_DECK" })).toEqual({ ok: false, error: "NOT_YOUR_TURN" });
    }
  });

  it("the host adds bots that count as seats, play their own turns and keep their cards secret", async () => {
    const hub = new MemoryHub();
    const saved = { rec: null as HostRecord | null };
    const h = await setupHost(hub, saved);
    expect((await h.host.addBot()).ok).toBe(true);
    expect((await h.host.addBot()).ok).toBe(true);
    const b = await setupClient(hub, "Besi");
    await until(() => b.last().members.length === 4 && !!b.last().me);
    const bots = b.last().members.filter((m) => m.bot);
    expect(bots.map((m) => m.name)).toEqual(["🤖 Drini", "🤖 Era"]);
    expect(bots.every((m) => !m.away)).toBe(true);

    // Remove one, add it back; bots fill seats like people do.
    expect((await h.host.removeBot(bots[1].pid)).ok).toBe(true);
    expect((await h.host.removeBot(b.last().me!)).ok).toBe(false);
    await h.host.addBot();
    for (let i = 0; i < 2; i++) await h.host.addBot();
    expect(h.last().members.length).toBe(6);
    expect(await h.host.addBot()).toEqual({ ok: false, error: "ROOM_FULL" });
    const late = await setupClient(hub, "Late");
    await until(() => late.last().connection === "rejected");

    hub.wire.length = 0;
    expect((await h.host.startGame()).ok).toBe(true);
    await until(() => !!b.last().hand);
    const botIds = new Set(h.last().members.filter((m) => m.bot).map((m) => m.pid));
    const game = () => h.host.record.game as GameState;

    // Drive the match forward: people discard, bots move on their own once the clock moves on.
    let botMoves = 0;
    for (let step = 0; step < 24 && game().status === "playing"; step++) {
      const g = game();
      const pid = g.players[g.turn.playerIndex].id;
      const version = h.host.record.version;
      if (botIds.has(pid)) {
        clock += 1_200;
        await until(() => h.host.record.version > version);
        botMoves++;
      } else {
        const actor = pid === h.last().me ? (a: ClientAction) => h.host.act(a) : (a: ClientAction) => b.c.act(a);
        const hand = g.hands[pid];
        if (g.turn.phase === "draw") expect(await actor({ type: "DRAW_DECK" })).toEqual({ ok: true });
        else expect(await actor({ type: "DISCARD", cardId: hand[hand.length - 1] })).toEqual({ ok: true });
      }
    }
    expect(botMoves).toBeGreaterThan(8);
    // A bot's cards are never sent anywhere.
    const plain = hub.wire.map((w) => w.body).join("\n");
    for (const id of botIds) for (const card of game().hands[id] ?? []) expect(plain).not.toContain(`"${card}"`);
  }, 20_000);
});
