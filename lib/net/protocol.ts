import type { Action, CardId } from "@/lib/engine";
import type { PublicGameView } from "@/lib/shared/types";
import type { Sealed } from "./crypto";

/** Topics (all under TOPIC_PREFIX): */
export const topics = {
  /** client → host */
  toHost: (code: string) => `${code}/h`,
  /** host → everyone (public state) */
  room: (code: string) => `${code}/g`,
  /** host → one device (encrypted) */
  toDevice: (code: string, dev: string) => `${code}/p/${dev}`,
};

export type PlayerAction = Extract<Action, { playerId: string }>;
/** An action as sent by a player: the host fills in playerId from the authenticated sender. */
export type ClientAction = PlayerAction extends infer A ? (A extends PlayerAction ? Omit<A, "playerId"> : never) : never;

export interface PublicMember {
  pid: string;
  name: string;
  isHost: boolean;
  away: boolean;
  /** Computer player run by the host. */
  bot?: boolean;
}

export type RoomStatus = "lobby" | "playing" | "finished";

// ── client → host ──
export interface HelloMsg {
  t: "hello";
  from: string;
  name: string;
  pub: string;
}
export interface PingMsg {
  t: "ping";
  from: string;
}
export interface ByeMsg {
  t: "bye";
  from: string;
}
export interface SecureToHost extends Sealed {
  t: "sec";
  from: string;
}
/** Decrypted body of SecureToHost. */
export interface ActRequest {
  k: "act";
  aid: string;
  action: ClientAction;
}

// ── host → everyone ──
export interface RoomMsg {
  t: "room";
  hostPub: string;
  hostNow: number;
  status: RoomStatus;
  members: PublicMember[];
  version: number;
  game: PublicGameView | null;
}
export interface ClosedMsg {
  t: "closed";
}

// ── host → one device ──
export interface RejectMsg {
  t: "reject";
  error: string;
}
export interface SecureToDevice extends Sealed {
  t: "sec";
}
export type PrivateBody =
  | { k: "you"; pid: string }
  | { k: "hand"; version: number; cards: CardId[]; drawnCardId: CardId | null }
  | { k: "ack"; aid: string; ok: boolean; error?: string };

/** What the UI renders, identical for host and players. */
export interface RoomView {
  code: string;
  role: "host" | "player" | "spectator";
  connection: "connecting" | "online" | "host_offline" | "closed" | "rejected";
  error: string | null;
  status: RoomStatus;
  members: PublicMember[];
  me: string | null;
  version: number;
  game: PublicGameView | null;
  hand: { cards: CardId[]; drawnCardId: CardId | null; version: number } | null;
}
