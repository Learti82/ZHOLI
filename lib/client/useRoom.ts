"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { getBrowserSupabase } from "@/lib/supabase/browser";
import type { CardId } from "@/lib/engine";
import type { PublicGameView, RoomStatus } from "@/lib/shared/types";

export interface RoomInfo {
  id: string;
  code: string;
  hostId: string;
  status: RoomStatus;
}
export interface LobbyPlayer {
  playerId: string;
  nickname: string;
  seat: number;
}
export interface MyHand {
  cards: CardId[];
  drawnCardId: CardId | null;
  version: number;
}

export type RoomData =
  | { status: "loading" }
  | { status: "not_member" }
  | { status: "error"; error: string }
  | {
      status: "ready";
      room: RoomInfo;
      players: LobbyPlayer[];
      game: PublicGameView | null;
      gameVersion: number;
      hand: MyHand | null;
    };

/**
 * Reads the room through Supabase (RLS only shows rooms the user belongs to)
 * and keeps it fresh with Realtime + a slow polling fallback.
 */
export function useRoom(code: string, userId: string | null) {
  const [data, setData] = useState<RoomData>({ status: "loading" });
  const roomIdRef = useRef<string | null>(null);
  const inflight = useRef(false);
  const again = useRef(false);
  const refreshRef = useRef<() => void>(() => {});

  const refresh = useCallback(async () => {
    if (!userId) return;
    if (inflight.current) {
      again.current = true;
      return;
    }
    inflight.current = true;
    try {
      const db = getBrowserSupabase();
      const { data: room, error } = await db.from("rooms").select("id, code, host_id, status").eq("code", code).maybeSingle();
      if (error) throw error;
      if (!room) {
        roomIdRef.current = null;
        setData({ status: "not_member" });
        return;
      }
      roomIdRef.current = room.id;
      const [players, game, hand] = await Promise.all([
        db.from("room_players").select("player_id, nickname, seat").eq("room_id", room.id).order("seat"),
        db.from("games").select("version, public_state").eq("room_id", room.id).maybeSingle(),
        db.from("hands").select("cards, drawn_card, version").eq("room_id", room.id).eq("player_id", userId).maybeSingle(),
      ]);
      if (players.error || game.error || hand.error) throw players.error ?? game.error ?? hand.error;
      const gameVersion = game.data?.version ?? 0;
      // Hands and game are committed together; if we caught them mid-flight, read again.
      if (hand.data && hand.data.version !== gameVersion) again.current = true;
      setData({
        status: "ready",
        room: { id: room.id, code: room.code, hostId: room.host_id, status: room.status },
        players: (players.data ?? []).map((p) => ({ playerId: p.player_id, nickname: p.nickname, seat: p.seat })),
        game: (game.data?.public_state as PublicGameView) ?? null,
        gameVersion,
        hand: hand.data ? { cards: hand.data.cards as CardId[], drawnCardId: hand.data.drawn_card, version: hand.data.version } : null,
      });
    } catch {
      setData((d) => (d.status === "ready" ? d : { status: "error", error: "NETWORK" }));
    } finally {
      inflight.current = false;
      if (again.current) {
        again.current = false;
        setTimeout(() => refreshRef.current(), 150);
      }
    }
  }, [code, userId]);

  useEffect(() => {
    refreshRef.current = () => void refresh();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load from Supabase (external system)
    void refresh();
  }, [refresh]);

  const roomId = data.status === "ready" ? data.room.id : null;
  useEffect(() => {
    if (!roomId) return;
    const db = getBrowserSupabase();
    const channel = db
      .channel(`room-${roomId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "rooms", filter: `id=eq.${roomId}` }, () => void refresh())
      .on("postgres_changes", { event: "*", schema: "public", table: "games", filter: `room_id=eq.${roomId}` }, () => void refresh())
      .subscribe();
    const poll = setInterval(() => void refresh(), 10_000);
    const onVisible = () => document.visibilityState === "visible" && void refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
      void db.removeChannel(channel);
    };
  }, [roomId, refresh]);

  return { data, refresh };
}
