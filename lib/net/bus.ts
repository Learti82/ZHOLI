/**
 * Message bus over public MQTT brokers (same approach as "Pronat e Kosovës"):
 * every device connects OUT over secure WebSockets, so it works on any network.
 * The same message is sent to several brokers at once; duplicates are dropped by id.
 */
export const TOPIC_PREFIX = "zholi/v1/";

export const DEFAULT_BROKERS = [
  "wss://broker.emqx.io:8084/mqtt",
  "wss://broker.hivemq.com:8884/mqtt",
  "wss://mqtt.eclipseprojects.io:443/mqtt",
];

export function brokerList(): string[] {
  const env = process.env.NEXT_PUBLIC_MQTT_BROKERS;
  return env ? env.split(",").map((s) => s.trim()).filter(Boolean) : DEFAULT_BROKERS;
}

export type Msg = Record<string, unknown> & { mid?: string };

export interface Bus {
  publish(topic: string, msg: Msg): void;
  close(): void;
  /** Number of brokers currently connected. */
  connected(): number;
}

export interface BusHandlers {
  onMessage: (topic: string, msg: Msg) => void;
  onStatus?: (connected: number) => void;
}

export type BusFactory = (topics: string[], handlers: BusHandlers) => Promise<Bus>;

/** Drops messages already seen (the same message arrives once per broker). */
export function makeDeduper(max = 500) {
  const seen = new Set<string>();
  const order: string[] = [];
  return (mid: unknown): boolean => {
    if (typeof mid !== "string") return true;
    if (seen.has(mid)) return false;
    seen.add(mid);
    order.push(mid);
    if (order.length > max) seen.delete(order.shift()!);
    return true;
  };
}

function rid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-5);
}

export const mqttBus: BusFactory = async (topics, handlers) => {
  const mqtt = (await import("mqtt")).default;
  const fresh = makeDeduper();
  const clients = brokerList().map((url) => {
    const c = mqtt.connect(url, {
      clientId: `zh${rid()}`,
      clean: true,
      connectTimeout: 10_000,
      reconnectPeriod: 2_000,
      keepalive: 20,
      protocolVersion: 4,
    });
    const status = () => handlers.onStatus?.(clients.filter((x) => x.connected).length);
    c.on("connect", () => {
      // Report "connected" only once the subscription is active, so replies to
      // the first message we send can't arrive before we listen for them.
      c.subscribe(topics.map((t) => TOPIC_PREFIX + t), { qos: 0 }, () => status());
    });
    c.on("close", status);
    c.on("offline", status);
    c.on("error", () => {});
    c.on("message", (topic, payload) => {
      if (!payload?.length) return;
      let msg: Msg;
      try {
        msg = JSON.parse(new TextDecoder().decode(payload));
      } catch {
        return;
      }
      if (!msg || typeof msg !== "object" || !fresh(msg.mid)) return;
      handlers.onMessage(topic.slice(TOPIC_PREFIX.length), msg);
    });
    return c;
  });
  return {
    publish(topic, msg) {
      const body = JSON.stringify({ ...msg, mid: msg.mid ?? rid() });
      for (const c of clients) if (c.connected) c.publish(TOPIC_PREFIX + topic, body, { qos: 0 });
    },
    close() {
      for (const c of clients) c.end(true);
    },
    connected: () => clients.filter((c) => c.connected).length,
  };
};

/** In-memory hub for tests: delivers to every subscriber of a topic, asynchronously. */
export class MemoryHub {
  private subs: { topics: Set<string>; handlers: BusHandlers; closed: boolean }[] = [];
  /** Every message ever published, for eavesdropping assertions. */
  wire: { topic: string; body: string }[] = [];

  factory: BusFactory = async (topics, handlers) => {
    const sub = { topics: new Set(topics), handlers, closed: false };
    this.subs.push(sub);
    queueMicrotask(() => handlers.onStatus?.(1));
    return {
      publish: (topic, msg) => {
        const body = JSON.stringify({ ...msg, mid: msg.mid ?? rid() });
        this.wire.push({ topic, body });
        for (const s of this.subs) {
          if (!s.closed && s.topics.has(topic)) setTimeout(() => !s.closed && s.handlers.onMessage(topic, JSON.parse(body)), 0);
        }
      },
      close: () => {
        sub.closed = true;
      },
      connected: () => 1,
    };
  };
}
