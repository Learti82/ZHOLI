import {
  applyAction,
  createMatch,
  nextDeadline,
  toPrivateHands,
  toPublicState,
  zholiBotAction,
  currentPlayerId,
  DEFAULT_CONFIG,
  type GameEvent,
  type GameState,
} from "@/lib/engine";
import type { Bus, BusFactory, Msg } from "./bus";
import { deriveShared, importPrivate, randomId, seal, unseal, type StoredKeys } from "./crypto";
import {
  topics,
  type ActRequest,
  type ClientAction,
  type PrivateBody,
  type PublicMember,
  type RoomMsg,
  type RoomStatus,
  type RoomView,
} from "./protocol";
import { normalizeNickname, parseClientAction } from "./validate";

export const AWAY_MS = 25_000;
/** Pause before each computer move, so people can follow what the bot does. */
export const BOT_DELAY_MS = 1_100;
const BOT_NAMES = ["Drini", "Era", "Genti", "Lira", "Toni", "Vesa"];
const HEARTBEAT_MS = 8_000;
const DEV_RE = /^[a-z0-9]{6,32}$/;

export interface HostMember {
  /** Stable player id used inside the game engine. */
  pid: string;
  /** Device id: where private messages are sent. Changes if a player rejoins from a new device. */
  dev: string;
  name: string;
  /** The device's public key (ECDH). */
  pub: string;
  lastSeen: number;
  /** A computer player run by the host (no device, no key). */
  bot?: boolean;
}

/** Everything the host needs to resume after a page reload (kept in localStorage). */
export interface HostRecord {
  v: 1;
  code: string;
  hostPid: string;
  hostDev: string;
  keys: StoredKeys;
  members: HostMember[];
  status: RoomStatus;
  version: number;
  game: GameState | null;
  lastEvents: GameEvent[];
}

export interface HostDeps {
  bus: BusFactory;
  now: () => number;
  save: (rec: HostRecord | null) => void;
  onView: (view: RoomView) => void;
  seed?: () => string;
}

export type ActResult = { ok: true } | { ok: false; error: string };

export function newHostRecord(code: string, hostName: string, hostDev: string, keys: StoredKeys): HostRecord {
  const hostPid = randomId(10);
  return {
    v: 1,
    code,
    hostPid,
    hostDev,
    keys,
    members: [{ pid: hostPid, dev: hostDev, name: hostName, pub: keys.pub, lastSeen: 0 }],
    status: "lobby",
    version: 0,
    game: null,
    lastEvents: [],
  };
}

/** Adds a computer player to a lobby record (no-op when the room is full). Returns its id. */
export function addBotMember(rec: HostRecord): string | null {
  if (rec.status !== "lobby" || rec.members.length >= DEFAULT_CONFIG.maxPlayers) return null;
  const taken = new Set(rec.members.map((m) => m.name.toLowerCase()));
  const base = BOT_NAMES.find((n) => !taken.has(`🤖 ${n}`.toLowerCase())) ?? `Bot ${rec.members.length}`;
  const pid = randomId(10);
  rec.members.push({ pid, dev: "", name: `🤖 ${base}`, pub: "", lastSeen: 0, bot: true });
  return pid;
}

/**
 * Runs the room on the host's device: the authoritative copy of the game lives here,
 * every player action is validated by the pure engine, and each player only ever
 * receives the public state plus their own hand (encrypted for them).
 */
export class HostController {
  private bus: Bus | null = null;
  private priv: CryptoKey | null = null;
  private keys = new Map<string, { pub: string; key: CryptoKey }>();
  private recentAids = new Map<string, string[]>();
  private queue: Promise<void> = Promise.resolve();
  private timers: ReturnType<typeof setInterval>[] = [];
  private connected = 0;
  private stopped = false;
  private lastChangeAt = 0;

  constructor(
    private rec: HostRecord,
    private deps: HostDeps,
  ) {}

  get record(): HostRecord {
    return this.rec;
  }

  async start(): Promise<void> {
    this.priv = await importPrivate(this.rec.keys);
    if (this.stopped) return;
    const bus = await this.deps.bus([topics.toHost(this.rec.code)], {
      onMessage: (_topic, msg) => !this.stopped && this.enqueue(() => this.onMessage(msg)),
      onStatus: (n) => {
        if (this.stopped) return;
        this.connected = n;
        if (n > 0) this.publishRoom();
        this.emit();
      },
    });
    // stop() may have run while we were connecting: never leave a second host running.
    if (this.stopped) return bus.close();
    this.bus = bus;
    this.timers.push(setInterval(() => this.enqueue(async () => this.tick()), 500));
    this.timers.push(setInterval(() => this.publishRoom(), HEARTBEAT_MS));
    this.publishRoom();
    this.emit();
  }

  stop(): void {
    this.stopped = true;
    this.timers.forEach(clearInterval);
    this.bus?.close();
  }

  /** Serialize all state changes so messages never interleave. */
  private enqueue(fn: () => Promise<void> | void): Promise<void> {
    this.queue = this.queue.then(fn).catch((e) => console.error("host", e));
    return this.queue;
  }

  // ───────────── view ─────────────

  private publicMembers(): PublicMember[] {
    const now = this.deps.now();
    return this.rec.members.map((m) => ({
      pid: m.pid,
      name: m.name,
      isHost: m.pid === this.rec.hostPid,
      away: !m.bot && m.pid !== this.rec.hostPid && now - m.lastSeen > AWAY_MS,
      bot: !!m.bot,
    }));
  }

  private publicGame() {
    return this.rec.game ? { ...toPublicState(this.rec.game), lastEvents: this.rec.lastEvents } : null;
  }

  view(): RoomView {
    const g = this.rec.game;
    const myHand = g ? toPrivateHands(g).find((h) => h.playerId === this.rec.hostPid) : null;
    return {
      code: this.rec.code,
      role: "host",
      connection: this.connected > 0 ? "online" : "connecting",
      error: null,
      status: this.rec.status,
      members: this.publicMembers(),
      me: this.rec.hostPid,
      version: this.rec.version,
      game: this.publicGame(),
      hand: myHand ? { cards: myHand.cards, drawnCardId: myHand.drawnCardId, version: this.rec.version } : null,
    };
  }

  private emit() {
    if (!this.stopped) this.deps.onView(this.view());
  }

  // ───────────── outgoing ─────────────

  private publishRoom() {
    if (!this.bus || this.stopped) return;
    const msg: RoomMsg = {
      t: "room",
      hostPub: this.rec.keys.pub,
      hostNow: this.deps.now(),
      status: this.rec.status,
      members: this.publicMembers(),
      version: this.rec.version,
      game: this.publicGame(),
    };
    this.bus.publish(topics.room(this.rec.code), msg as unknown as Msg);
  }

  private async keyFor(m: HostMember): Promise<CryptoKey> {
    const cached = this.keys.get(m.dev);
    if (cached && cached.pub === m.pub) return cached.key;
    const key = await deriveShared(this.priv!, m.pub);
    this.keys.set(m.dev, { pub: m.pub, key });
    return key;
  }

  private async sendPrivate(m: HostMember, body: PrivateBody) {
    if (!this.bus) return;
    const box = await seal(await this.keyFor(m), body);
    this.bus.publish(topics.toDevice(this.rec.code, m.dev), { t: "sec", hostPub: this.rec.keys.pub, ...box });
  }

  private async sendHand(m: HostMember) {
    const g = this.rec.game;
    if (!g || m.pid === this.rec.hostPid || m.bot) return;
    const h = toPrivateHands(g).find((x) => x.playerId === m.pid);
    if (h) await this.sendPrivate(m, { k: "hand", version: this.rec.version, cards: h.cards, drawnCardId: h.drawnCardId });
  }

  private async changed() {
    this.lastChangeAt = this.deps.now();
    this.rec.version += 1;
    this.deps.save(this.rec);
    this.publishRoom();
    await Promise.all(this.rec.members.map((m) => this.sendHand(m)));
    this.emit();
  }

  // ───────────── incoming ─────────────

  private async onMessage(msg: Msg) {
    const from = typeof msg.from === "string" && DEV_RE.test(msg.from) ? msg.from : null;
    if (!from || from === this.rec.hostDev) return;
    const member = this.rec.members.find((m) => m.dev === from);
    if (msg.t === "hello") return this.onHello(from, member, msg);
    if (!member) return;
    if (msg.t === "ping") {
      const wasAway = this.deps.now() - member.lastSeen > AWAY_MS;
      member.lastSeen = this.deps.now();
      if (wasAway) this.publishRoom();
      return;
    }
    if (msg.t === "bye") {
      if (this.rec.status === "lobby") {
        this.rec.members = this.rec.members.filter((m) => m !== member);
        await this.changed();
      }
      return;
    }
    if (msg.t === "sec" && typeof msg.iv === "string" && typeof msg.ct === "string") {
      // Only the real device can produce a message that decrypts with its key.
      const body = await unseal<ActRequest>(await this.keyFor(member), { iv: msg.iv, ct: msg.ct });
      if (!body || body.k !== "act" || typeof body.aid !== "string") return;
      member.lastSeen = this.deps.now();
      const seen = this.recentAids.get(member.pid) ?? [];
      if (seen.includes(body.aid)) return; // replayed message
      this.recentAids.set(member.pid, [...seen, body.aid].slice(-100));
      const res = await this.applyFor(member.pid, body.action);
      await this.sendPrivate(member, { k: "ack", aid: body.aid, ...res });
    }
  }

  private async onHello(from: string, existing: HostMember | undefined, msg: Msg) {
    const name = normalizeNickname(msg.name);
    const pub = typeof msg.pub === "string" && msg.pub.length < 200 ? msg.pub : null;
    if (!name || !pub) return;
    const now = this.deps.now();
    const reject = (error: string) => this.bus?.publish(topics.toDevice(this.rec.code, from), { t: "reject", error });

    let member = existing;
    if (member) {
      // Same device must keep the same key; otherwise someone is spoofing its id.
      if (member.pub !== pub) return;
      if (this.rec.status === "lobby" && member.name !== name) {
        member.name = this.uniqueName(name, member);
        member.lastSeen = now;
        await this.changed();
      }
    } else if (this.rec.status === "lobby") {
      if (this.rec.members.length >= DEFAULT_CONFIG.maxPlayers) return reject("ROOM_FULL");
      member = { pid: randomId(10), dev: from, name: this.uniqueName(name), pub, lastSeen: now };
      this.rec.members.push(member);
      await this.changed();
    } else {
      // Game running: a player who lost their device/browser data may take back
      // their seat by name, but only while that seat is away.
      const seat = this.rec.members.find(
        (m) => !m.bot && m.pid !== this.rec.hostPid && m.name.toLowerCase() === name.toLowerCase() && now - m.lastSeen > AWAY_MS,
      );
      if (!seat) {
        reject("ROOM_STARTED");
        this.publishRoom(); // spectators can still watch the public table
        return;
      }
      seat.dev = from;
      seat.pub = pub;
      member = seat;
      this.deps.save(this.rec);
    }
    member.lastSeen = now;
    await this.sendPrivate(member, { k: "you", pid: member.pid });
    await this.sendHand(member);
    this.publishRoom();
    this.emit();
  }

  private uniqueName(name: string, self?: HostMember): string {
    let candidate = name;
    let k = 2;
    while (this.rec.members.some((m) => m !== self && m.name.toLowerCase() === candidate.toLowerCase())) {
      candidate = `${name.slice(0, 17)} ${k++}`;
    }
    return candidate;
  }

  // ───────────── game ─────────────

  private async applyFor(pid: string, raw: unknown): Promise<ActResult> {
    if (!this.rec.game) return { ok: false, error: "GAME_NOT_STARTED" };
    const action = parseClientAction(raw, pid);
    if (!action) return { ok: false, error: "BAD_REQUEST" };
    const res = applyAction(this.rec.game, action, { now: this.deps.now() });
    if (!res.ok) return { ok: false, error: res.error };
    this.rec.game = res.state;
    this.rec.lastEvents = res.events;
    if (res.state.status === "match_over") this.rec.status = "finished";
    await this.changed();
    return { ok: true };
  }

  private async tick() {
    const g = this.rec.game;
    if (!g) return;
    if (await this.botMove(g)) return;
    const deadline = nextDeadline(g);
    if (deadline === null || this.deps.now() < deadline) return;
    const res = applyAction(g, { type: "TIMEOUT" }, { now: this.deps.now() });
    if (!res.ok) return;
    this.rec.game = res.state;
    this.rec.lastEvents = res.events;
    if (res.state.status === "match_over") this.rec.status = "finished";
    await this.changed();
  }

  /** If a computer player is to move and has waited long enough, make one move. */
  private async botMove(g: GameState): Promise<boolean> {
    if (g.status !== "playing" || this.deps.now() - this.lastChangeAt < BOT_DELAY_MS) return false;
    const pid = currentPlayerId(g);
    if (!this.rec.members.some((m) => m.pid === pid && m.bot)) return false;
    const action = zholiBotAction(g, pid);
    if (!action) return false;
    // Goes through the same validation as a person's move (the id is taken from `pid`).
    const res = await this.applyFor(pid, action);
    return res.ok;
  }

  /** Lobby only: add a computer player. */
  addBot(): Promise<ActResult> {
    let result: ActResult = { ok: false, error: "SERVER_ERROR" };
    return this.enqueue(async () => {
      if (this.rec.status !== "lobby") result = { ok: false, error: "ROOM_STARTED" };
      else if (!addBotMember(this.rec)) result = { ok: false, error: "ROOM_FULL" };
      else {
        await this.changed();
        result = { ok: true };
      }
    }).then(() => result);
  }

  /** Lobby only: take a computer player out. */
  removeBot(pid: string): Promise<ActResult> {
    let result: ActResult = { ok: false, error: "SERVER_ERROR" };
    return this.enqueue(async () => {
      const bot = this.rec.members.find((m) => m.pid === pid && m.bot);
      if (this.rec.status !== "lobby") result = { ok: false, error: "ROOM_STARTED" };
      else if (!bot) result = { ok: false, error: "NOT_A_PLAYER" };
      else {
        this.rec.members = this.rec.members.filter((m) => m !== bot);
        await this.changed();
        result = { ok: true };
      }
    }).then(() => result);
  }

  /** The host's own moves (from the host's UI). */
  act(action: ClientAction): Promise<ActResult> {
    let result: ActResult = { ok: false, error: "SERVER_ERROR" };
    return this.enqueue(async () => {
      result = await this.applyFor(this.rec.hostPid, action);
    }).then(() => result);
  }

  startGame(): Promise<ActResult> {
    let result: ActResult = { ok: false, error: "SERVER_ERROR" };
    return this.enqueue(async () => {
      const n = this.rec.members.length;
      if (this.rec.status !== "lobby") result = { ok: false, error: "ROOM_STARTED" };
      else if (n < DEFAULT_CONFIG.minPlayers || n > DEFAULT_CONFIG.maxPlayers) result = { ok: false, error: "NOT_ENOUGH_PLAYERS" };
      else {
        const game = createMatch({
          players: this.rec.members.map((m) => ({ id: m.pid, name: m.name })),
          hostId: this.rec.hostPid,
          seed: this.deps.seed?.() ?? `${randomId(16)}${randomId(16)}`,
          now: this.deps.now(),
        });
        this.rec.game = game;
        this.rec.status = "playing";
        this.rec.lastEvents = [{ type: "round_started", round: 1, starterId: game.players[game.turn.playerIndex].id }];
        await this.changed();
        result = { ok: true };
      }
    }).then(() => result);
  }

  /** Host leaves: tell everyone the room is closed and forget it. */
  async close(): Promise<void> {
    await this.enqueue(() => {
      this.bus?.publish(topics.room(this.rec.code), { t: "closed" });
      this.deps.save(null);
    });
    this.stop();
  }
}
