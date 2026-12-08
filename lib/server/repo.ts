import type { GameState, PrivateHand } from "@/lib/engine";
import type { PublicGameView, RoomStatus } from "@/lib/shared/types";

export interface RoomRecord {
  id: string;
  code: string;
  hostId: string;
  status: RoomStatus;
}

export interface RoomPlayerRecord {
  playerId: string;
  nickname: string;
  seat: number;
}

export interface CommitPayload {
  state: GameState;
  publicState: PublicGameView;
  hands: PrivateHand[];
  deadline: number | null;
}

export type RepoErrorCode = "ROOM_NOT_FOUND" | "ROOM_STARTED" | "ROOM_FULL" | "CODE_TAKEN";

export class RepoError extends Error {
  constructor(public code: RepoErrorCode) {
    super(code);
  }
}

/** Persistence boundary. Implemented by Supabase in production and in memory for tests. */
export interface Repo {
  createRoom(code: string, hostId: string, nickname: string): Promise<string>;
  joinRoom(code: string, playerId: string, nickname: string): Promise<string>;
  leaveRoom(roomId: string, playerId: string): Promise<void>;
  getRoomByCode(code: string): Promise<RoomRecord | null>;
  listPlayers(roomId: string): Promise<RoomPlayerRecord[]>;
  beginStart(roomId: string, hostId: string): Promise<boolean>;
  revertStart(roomId: string): Promise<void>;
  loadGame(roomId: string): Promise<{ version: number; state: GameState } | null>;
  /** Returns the new version, or -1 if expectedVersion is stale. */
  commitGame(roomId: string, expectedVersion: number, payload: CommitPayload): Promise<number>;
}
