import type { GameState } from "@/lib/engine";
import { RepoError, type CommitPayload, type Repo, type RoomPlayerRecord, type RoomRecord } from "./repo";

/** In-memory Repo with the same semantics as the SQL functions. Used in tests. */
export class MemoryRepo implements Repo {
  rooms = new Map<string, RoomRecord>();
  players = new Map<string, RoomPlayerRecord[]>();
  secrets = new Map<string, { version: number; state: GameState }>();
  published = new Map<string, CommitPayload & { version: number }>();
  private seq = 0;

  async createRoom(code: string, hostId: string, nickname: string) {
    if ([...this.rooms.values()].some((r) => r.code === code)) throw new RepoError("CODE_TAKEN");
    const id = `room-${++this.seq}`;
    this.rooms.set(id, { id, code, hostId, status: "lobby" });
    this.players.set(id, [{ playerId: hostId, nickname, seat: 0 }]);
    return id;
  }

  async joinRoom(code: string, playerId: string, nickname: string) {
    const room = [...this.rooms.values()].find((r) => r.code === code);
    if (!room) throw new RepoError("ROOM_NOT_FOUND");
    const list = this.players.get(room.id)!;
    const me = list.find((p) => p.playerId === playerId);
    if (me) {
      if (room.status === "lobby") me.nickname = nickname;
      return room.id;
    }
    if (room.status !== "lobby") throw new RepoError("ROOM_STARTED");
    const seat = [0, 1, 2, 3, 4, 5].find((s) => !list.some((p) => p.seat === s));
    if (seat === undefined) throw new RepoError("ROOM_FULL");
    list.push({ playerId, nickname, seat });
    return room.id;
  }

  async leaveRoom(roomId: string, playerId: string) {
    const room = this.rooms.get(roomId);
    if (!room) return;
    if (room.status !== "lobby") throw new RepoError("ROOM_STARTED");
    const list = this.players.get(roomId)!.filter((p) => p.playerId !== playerId);
    if (list.length === 0) {
      this.rooms.delete(roomId);
      this.players.delete(roomId);
      return;
    }
    this.players.set(roomId, list);
    if (room.hostId === playerId) room.hostId = [...list].sort((a, b) => a.seat - b.seat)[0].playerId;
  }

  async getRoomByCode(code: string) {
    const r = [...this.rooms.values()].find((x) => x.code === code);
    return r ? { ...r } : null;
  }

  async listPlayers(roomId: string) {
    return [...(this.players.get(roomId) ?? [])].sort((a, b) => a.seat - b.seat).map((p) => ({ ...p }));
  }

  async beginStart(roomId: string, hostId: string) {
    const room = this.rooms.get(roomId);
    if (!room || room.hostId !== hostId || room.status !== "lobby") return false;
    room.status = "playing";
    return true;
  }

  async revertStart(roomId: string) {
    const room = this.rooms.get(roomId);
    if (room?.status === "playing") room.status = "lobby";
  }

  async loadGame(roomId: string) {
    const s = this.secrets.get(roomId);
    return s ? { version: s.version, state: structuredClone(s.state) } : null;
  }

  async commitGame(roomId: string, expectedVersion: number, p: CommitPayload) {
    const cur = this.secrets.get(roomId);
    if ((cur?.version ?? 0) !== expectedVersion) return -1;
    const version = expectedVersion + 1;
    this.secrets.set(roomId, { version, state: structuredClone(p.state) });
    this.published.set(roomId, { ...structuredClone(p), version });
    const room = this.rooms.get(roomId)!;
    room.status = p.publicState.status === "match_over" ? "finished" : "playing";
    return version;
  }
}
