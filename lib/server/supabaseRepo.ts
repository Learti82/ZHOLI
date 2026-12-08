import type { SupabaseClient } from "@supabase/supabase-js";
import type { GameState } from "@/lib/engine";
import { RepoError, type CommitPayload, type Repo, type RepoErrorCode, type RoomPlayerRecord, type RoomRecord } from "./repo";

const KNOWN: RepoErrorCode[] = ["ROOM_NOT_FOUND", "ROOM_STARTED", "ROOM_FULL"];

function rethrow(error: { message: string; code?: string }): never {
  const known = KNOWN.find((k) => error.message.includes(k));
  if (known) throw new RepoError(known);
  if (error.code === "23505") throw new RepoError("CODE_TAKEN");
  throw new Error(`Supabase error: ${error.message}`);
}

export class SupabaseRepo implements Repo {
  constructor(private db: SupabaseClient) {}

  async createRoom(code: string, hostId: string, nickname: string) {
    const { data, error } = await this.db.rpc("create_room", { p_code: code, p_host: hostId, p_nickname: nickname });
    if (error) rethrow(error);
    return data as string;
  }

  async joinRoom(code: string, playerId: string, nickname: string) {
    const { data, error } = await this.db.rpc("join_room", { p_code: code, p_player: playerId, p_nickname: nickname });
    if (error) rethrow(error);
    return data as string;
  }

  async leaveRoom(roomId: string, playerId: string) {
    const { error } = await this.db.rpc("leave_room", { p_room: roomId, p_player: playerId });
    if (error) rethrow(error);
  }

  async getRoomByCode(code: string): Promise<RoomRecord | null> {
    const { data, error } = await this.db.from("rooms").select("id, code, host_id, status").eq("code", code).maybeSingle();
    if (error) rethrow(error);
    return data ? { id: data.id, code: data.code, hostId: data.host_id, status: data.status } : null;
  }

  async listPlayers(roomId: string): Promise<RoomPlayerRecord[]> {
    const { data, error } = await this.db
      .from("room_players")
      .select("player_id, nickname, seat")
      .eq("room_id", roomId)
      .order("seat");
    if (error) rethrow(error);
    return (data ?? []).map((r) => ({ playerId: r.player_id, nickname: r.nickname, seat: r.seat }));
  }

  async beginStart(roomId: string, hostId: string) {
    const { data, error } = await this.db.rpc("begin_start", { p_room: roomId, p_host: hostId });
    if (error) rethrow(error);
    return data === true;
  }

  async revertStart(roomId: string) {
    const { error } = await this.db.from("rooms").update({ status: "lobby" }).eq("id", roomId).eq("status", "playing");
    if (error) rethrow(error);
  }

  async loadGame(roomId: string) {
    const { data, error } = await this.db.from("game_secrets").select("version, state").eq("room_id", roomId).maybeSingle();
    if (error) rethrow(error);
    return data ? { version: data.version as number, state: data.state as GameState } : null;
  }

  async commitGame(roomId: string, expectedVersion: number, p: CommitPayload) {
    const { data, error } = await this.db.rpc("commit_game_state", {
      p_room_id: roomId,
      p_expected_version: expectedVersion,
      p_state: p.state,
      p_public: p.publicState,
      p_hands: p.hands.map((h) => ({ player_id: h.playerId, cards: h.cards, drawn_card: h.drawnCardId })),
      p_deadline: p.deadline === null ? null : new Date(p.deadline).toISOString(),
    });
    if (error) rethrow(error);
    return data as number;
  }
}
