"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiPost } from "@/lib/client/api";
import type { LobbyPlayer, RoomInfo } from "@/lib/client/useRoom";
import { DEFAULT_CONFIG, totalRoundsFor } from "@/lib/engine";
import { errorMessage, sq } from "@/lib/i18n/sq";

interface Props {
  code: string;
  userId: string;
  room: RoomInfo;
  players: LobbyPlayer[];
  onChanged: () => void;
}

export function Lobby({ code, userId, room, players, onChanged }: Props) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isHost = room.hostId === userId;
  const n = players.length;
  const canStart = isHost && n >= DEFAULT_CONFIG.minPlayers && n <= DEFAULT_CONFIG.maxPlayers;

  async function copy() {
    const link = `${window.location.origin}/room/${code}`;
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      window.prompt(sq.lobby.copyLink, link);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function run(path: string, after?: () => void) {
    setBusy(true);
    setError(null);
    const res = await apiPost(path);
    setBusy(false);
    if (!res.ok) setError(errorMessage(res.error));
    else after?.();
    onChanged();
  }

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-5 px-4 py-8">
      <header className="text-center">
        <p className="text-sm uppercase tracking-widest text-white/60">{sq.lobby.title}</p>
        <p className="font-mono text-5xl font-black tracking-[0.25em] text-amber-300">{code}</p>
      </header>

      <section className="panel flex flex-col gap-3 p-5">
        <h2 className="font-semibold text-white/80">{sq.lobby.invite}</h2>
        <button className="btn-primary" onClick={copy}>{copied ? sq.lobby.copied : sq.lobby.copyLink}</button>
      </section>

      <section className="panel p-5">
        <h2 className="mb-3 flex items-center justify-between font-semibold">
          <span>{sq.lobby.players}</span>
          <span className="text-sm text-white/60">{n}/{DEFAULT_CONFIG.maxPlayers}</span>
        </h2>
        <ul className="flex flex-col gap-2">
          {players.map((p) => (
            <li key={p.playerId} className="flex items-center justify-between rounded-xl bg-white/10 px-4 py-2.5">
              <span className="font-medium">
                {p.nickname}
                {p.playerId === userId && <span className="ml-2 text-xs text-white/60">({sq.common.you})</span>}
              </span>
              {p.playerId === room.hostId && <span className="rounded-full bg-amber-400 px-2 py-0.5 text-xs font-bold text-neutral-900">👑 {sq.common.host}</span>}
            </li>
          ))}
        </ul>
        {n >= 2 && <p className="mt-3 text-sm text-white/60">{sq.lobby.roundsInfo(n, totalRoundsFor(n, DEFAULT_CONFIG))}</p>}
      </section>

      {isHost ? (
        <button className="btn-primary py-3 text-lg" disabled={!canStart || busy} onClick={() => run(`/api/rooms/${code}/start`)}>
          {sq.lobby.start}
        </button>
      ) : (
        <p className="animate-pulse text-center text-white/80">{sq.lobby.waitingHost}</p>
      )}
      {isHost && n < 2 && <p className="text-center text-sm text-white/60">{sq.lobby.needPlayers}</p>}
      {error && <p className="text-center text-sm text-red-300">{error}</p>}
      <button className="btn-secondary" disabled={busy} onClick={() => run(`/api/rooms/${code}/leave`, () => router.push("/"))}>
        {sq.lobby.leave}
      </button>
    </main>
  );
}
