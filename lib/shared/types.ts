import type { GameEvent, PublicGameState } from "@/lib/engine";

/** The public state every member of the room sees. */
export interface PublicGameView extends PublicGameState {
  lastEvents: GameEvent[];
}

export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const ROOM_CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;
