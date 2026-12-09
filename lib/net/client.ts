import type { Bus, BusFactory, Msg } from "./bus";
import { setHostClock } from "./clock";
import { deriveShared, importPrivate, randomId, seal, unseal, type StoredKeys } from "./crypto";
import type { ActResult } from "./host";
import { topics, type ActRequest, type ClientAction, type PrivateBody, type RoomMsg, type RoomView } from "./protocol";

export interface DeviceIdentity {
  dev: string;
  keys: StoredKeys;
}

export interface ClientDeps {
  bus: BusFactory;
  now: () => number;
  onView: (view: RoomView) => void;
}

const HOST_SILENT_MS = 20_000;
const ACK_TIMEOUT_MS = 10_000;

/** A player's side of a room: sends intents to the host and shows what the host publishes. */
export class ClientController {
  private bus: Bus | null = null;
  private priv: CryptoKey | null = null;
  private hostPub: string | null = null;
  private shared: Promise<CryptoKey> | null = null;
  private pending = new Map<string, (r: ActResult) => void>();
  private timers: ReturnType<typeof setInterval>[] = [];
  private lastRoomAt = 0;
  private lastHelloAt = 0;
  private stopped = false;
  private state: RoomView;

  constructor(
    code: string,
    private id: DeviceIdentity,
    private name: string,
    private deps: ClientDeps,
  ) {
    this.state = {
      code,
      role: "player",
      connection: "connecting",
      error: null,
      status: "lobby",
      members: [],
      me: null,
      version: 0,
      game: null,
      hand: null,
    };
  }

  private get code() {
    return this.state.code;
  }

  async start(): Promise<void> {
    this.priv = await importPrivate(this.id.keys);
    if (this.stopped) return;
    const bus = await this.deps.bus([topics.room(this.code), topics.toDevice(this.code, this.id.dev)], {
      onMessage: (topic, msg) => void (!this.stopped && this.onMessage(topic, msg)),
      onStatus: (n) => n > 0 && !this.stopped && this.hello(),
    });
    // stop() may have run while we were connecting: don't leave a stray connection behind.
    if (this.stopped) return bus.close();
    this.bus = bus;
    this.hello();
    this.timers.push(setInterval(() => this.watchdog(), 2_000));
    this.timers.push(setInterval(() => this.bus?.publish(topics.toHost(this.code), { t: "ping", from: this.id.dev }), 8_000));
    this.emit();
  }

  stop(): void {
    this.stopped = true;
    this.timers.forEach(clearInterval);
    this.bus?.close();
    for (const resolve of this.pending.values()) resolve({ ok: false, error: "NETWORK" });
    this.pending.clear();
  }

  private hello() {
    this.lastHelloAt = this.deps.now();
    this.bus?.publish(topics.toHost(this.code), { t: "hello", from: this.id.dev, name: this.name, pub: this.id.keys.pub });
  }

  private watchdog() {
    const now = this.deps.now();
    const s = this.state;
    if (s.connection === "closed" || s.connection === "rejected") return;
    if (this.lastRoomAt && now - this.lastRoomAt > HOST_SILENT_MS && s.connection !== "host_offline") {
      this.update({ connection: "host_offline" });
    }
    // Missing our seat confirmation or a hand update (messages can be lost): ask again.
    const needsSync =
      !this.lastRoomAt ||
      (s.role === "player" && !s.me) ||
      (s.role === "player" && s.status !== "lobby" && (s.hand?.version ?? 0) < s.version);
    if (needsSync && now - this.lastHelloAt > 4_000) this.hello();
  }

  private update(patch: Partial<RoomView>) {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  private emit() {
    if (!this.stopped) this.deps.onView(this.state);
  }

  private async useHostKey(pub: unknown) {
    if (typeof pub !== "string") return;
    if (this.hostPub && this.hostPub !== pub) return; // pinned: ignore impostors
    if (!this.hostPub) {
      this.hostPub = pub;
      this.shared = deriveShared(this.priv!, pub);
    }
  }

  private async onMessage(topic: string, msg: Msg) {
    if (topic === topics.room(this.code)) {
      if (msg.t === "closed") return this.update({ connection: "closed" });
      if (msg.t !== "room") return;
      const room = msg as unknown as RoomMsg;
      if (this.hostPub && room.hostPub !== this.hostPub) return;
      await this.useHostKey(room.hostPub);
      if (room.version < this.state.version) return; // stale copy from a slower broker
      this.lastRoomAt = this.deps.now();
      setHostClock(room.hostNow);
      const iAmSeated = !!this.state.me && room.members.some((m) => m.pid === this.state.me);
      this.update({
        connection: "online",
        status: room.status,
        members: room.members,
        version: room.version,
        game: room.game,
        role: this.state.role === "spectator" && !iAmSeated ? "spectator" : "player",
      });
      return;
    }
    if (msg.t === "reject") {
      if (msg.error === "ROOM_STARTED") return this.update({ role: "spectator" });
      return this.update({ connection: "rejected", error: String(msg.error) });
    }
    if (msg.t === "sec" && typeof msg.iv === "string" && typeof msg.ct === "string") {
      await this.useHostKey(msg.hostPub);
      if (!this.shared) return;
      const body = await unseal<PrivateBody>(await this.shared, { iv: msg.iv, ct: msg.ct });
      if (!body) return;
      if (body.k === "you") this.update({ me: body.pid, role: "player" });
      else if (body.k === "hand") {
        if (!this.state.hand || body.version >= this.state.hand.version) {
          this.update({ hand: { cards: body.cards, drawnCardId: body.drawnCardId, version: body.version } });
        }
      } else if (body.k === "ack") {
        const resolve = this.pending.get(body.aid);
        this.pending.delete(body.aid);
        resolve?.(body.ok ? { ok: true } : { ok: false, error: body.error ?? "SERVER_ERROR" });
      }
    }
  }

  async act(action: ClientAction): Promise<ActResult> {
    if (!this.shared || !this.bus) return { ok: false, error: "NETWORK" };
    const req: ActRequest = { k: "act", aid: randomId(12), action };
    const box = await seal(await this.shared, req);
    return new Promise<ActResult>((resolve) => {
      this.pending.set(req.aid, resolve);
      this.bus!.publish(topics.toHost(this.code), { t: "sec", from: this.id.dev, ...box });
      setTimeout(() => {
        if (this.pending.delete(req.aid)) resolve({ ok: false, error: "TIMEOUT" });
      }, ACK_TIMEOUT_MS);
    });
  }

  leave(): void {
    this.bus?.publish(topics.toHost(this.code), { t: "bye", from: this.id.dev });
    this.stop();
  }
}
