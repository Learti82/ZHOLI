"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { roomLink } from "@/lib/client/storage";
import type { ActResult } from "@/lib/net/host";
import type { RoomView } from "@/lib/net/protocol";
import { DEFAULT_CONFIG, totalRoundsFor } from "@/lib/engine";
import { errorMessage, sq } from "@/lib/i18n/sq";

interface Props {
  view: RoomView;
  onStart: () => Promise<ActResult>;
  onLeave: () => Promise<void>;
  onAddBot: () => Promise<ActResult>;
  onRemoveBot: (pid: string) => Promise<ActResult>;
}

export function Lobby({ view, onStart, onLeave, onAddBot, onRemoveBot }: Props) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { code, members } = view;
  const isHost = view.role === "host";
  const n = members.length;
  const canStart = isHost && n >= DEFAULT_CONFIG.minPlayers && n <= DEFAULT_CONFIG.maxPlayers;

  async function copy() {
    const link = roomLink(code);
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      window.prompt(sq.lobby.copyLink, link);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function start() {
    setBusy(true);
    setError(null);
    const res = await onStart();
    setBusy(false);
    if (!res.ok) setError(errorMessage(res.error));
  }

  async function bots(run: () => Promise<ActResult>) {
    setBusy(true);
    setError(null);
    const res = await run();
    setBusy(false);
    if (!res.ok) setError(errorMessage(res.error));
  }

  async function leave() {
    setBusy(true);
    await onLeave();
    router.push("/");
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
        <a
          className="btn-secondary"
          target="_blank"
          rel="noopener"
          href={`https://wa.me/?text=${encodeURIComponent(sq.lobby.inviteText(typeof window === "undefined" ? "" : roomLink(code)))}`}
        >
          {sq.lobby.shareWhatsapp}
        </a>
      </section>

      <section className="panel p-5">
        <h2 className="mb-3 flex items-center justify-between font-semibold">
          <span>{sq.lobby.players}</span>
          <span className="text-sm text-white/60">{n}/{DEFAULT_CONFIG.maxPlayers}</span>
        </h2>
        <ul className="flex flex-col gap-2">
          {members.map((p) => (
            <li key={p.pid} className="flex items-center justify-between rounded-xl bg-white/10 px-4 py-2.5">
              <span className="font-medium">
                {p.name}
                {p.pid === view.me && <span className="ml-2 text-xs text-white/60">({sq.common.you})</span>}
                {p.away && <span className="ml-2 text-xs text-amber-300">({sq.net.away})</span>}
              </span>
              {p.isHost && <span className="rounded-full bg-amber-400 px-2 py-0.5 text-xs font-bold text-neutral-900">👑 {sq.common.host}</span>}
              {p.bot && isHost && (
                <button
                  className="rounded-lg bg-white/10 px-2 py-0.5 text-sm hover:bg-red-500/60"
                  aria-label={`${sq.lobby.removeBot}: ${p.name}`}
                  title={sq.lobby.removeBot}
                  disabled={busy}
                  onClick={() => void bots(() => onRemoveBot(p.pid))}
                >
                  ✕
                </button>
              )}
            </li>
          ))}
        </ul>
        {isHost && (
          <div className="mt-3 flex flex-col gap-1">
            <button className="btn-secondary" disabled={busy || n >= DEFAULT_CONFIG.maxPlayers} onClick={() => void bots(onAddBot)}>
              {sq.lobby.addBot}
            </button>
            {members.some((m) => m.bot) && <p className="text-center text-xs text-white/60">{sq.lobby.botsInfo}</p>}
          </div>
        )}
        {n >= 2 && <p className="mt-3 text-sm text-white/60">{sq.lobby.roundsInfo(n, totalRoundsFor(n, DEFAULT_CONFIG))}</p>}
      </section>

      {isHost ? (
        <>
          <p className="rounded-xl bg-sky-900/50 px-4 py-2 text-sm text-sky-100">{sq.lobby.hostNote}</p>
          <button className="btn-primary py-3 text-lg" disabled={!canStart || busy} onClick={start}>
            {sq.lobby.start}
          </button>
          {n < 2 && <p className="text-center text-sm text-white/60">{sq.lobby.needPlayers}</p>}
        </>
      ) : (
        <p className="animate-pulse text-center text-white/80">{sq.lobby.waitingHost}</p>
      )}
      {error && <p className="text-center text-sm text-red-300">{error}</p>}
      <button className="btn-secondary" disabled={busy} onClick={leave}>
        {isHost ? sq.lobby.closeRoom : sq.lobby.leave}
      </button>
    </main>
  );
}
