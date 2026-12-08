import type { GameEvent, PublicGameState } from "@/lib/engine";

/** What is stored in games.public_state and shown to every member of the room. */
export interface PublicGameView extends PublicGameState {
  lastEvents: GameEvent[];
}

export type RoomStatus = "lobby" | "playing" | "finished";

export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const ROOM_CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;
