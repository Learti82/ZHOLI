"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { loadHostRecord, loadNickname, saveNickname } from "@/lib/client/storage";
import { useRoomConnection } from "@/lib/client/useRoomConnection";
import { errorMessage, sq } from "@/lib/i18n/sq";
import { ROOM_CODE_RE } from "@/lib/shared/types";
import { Lobby } from "./lobby/Lobby";
import { GameTable } from "./game/GameTable";

function Centered({ children }: { children: React.ReactNode }) {
  return <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">{children}</main>;
}

export function RoomScreen() {
  const params = useSearchParams();
  const code = (params.get("c") ?? "").trim().toUpperCase();
  const [name, setName] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // The host (room creator) and returning players connect straight away.
    const saved = loadNickname();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read localStorage after hydration
    setName(saved || (loadHostRecord(code) ? "Hosti" : null));
    setReady(true);
  }, [code]);

  const { view, act, startGame, addBot, removeBot, leave } = useRoomConnection(ROOM_CODE_RE.test(code) ? code : "", name);

  if (!ROOM_CODE_RE.test(code)) {
    return (
      <Centered>
        <p className="text-red-300">{errorMessage("ROOM_NOT_FOUND")}</p>
        <Link className="btn-secondary" href="/">{sq.common.back}</Link>
      </Centered>
    );
  }
  if (!ready) return <Centered><p className="animate-pulse text-white/80">{sq.common.loading}</p></Centered>;
  if (!name) return <JoinForm code={code} onJoin={(n) => { saveNickname(n); setName(n); }} />;
  if (!view) return <Centered><p className="animate-pulse text-white/80">{sq.net.connecting}</p></Centered>;

  if (view.connection === "closed" || view.connection === "rejected") {
    return (
      <Centered>
        <p className="text-red-300">{view.connection === "closed" ? sq.net.closed : errorMessage(view.error ?? undefined)}</p>
        <Link className="btn-secondary" href="/">{sq.common.back}</Link>
      </Centered>
    );
  }
  if (view.role !== "host" && view.version === 0 && view.members.length === 0) {
    return (
      <Centered>
        <p className="animate-pulse text-white/80">{sq.net.waitingHost}</p>
        <p className="font-mono text-2xl tracking-[0.3em] text-amber-300">{code}</p>
        <Link className="text-sm text-white/60 underline" href="/">{sq.common.back}</Link>
      </Centered>
    );
  }

  // Playing alone against bots needs no relay at all, so no "connecting" warning then.
  const soloWithBots = view.role === "host" && view.members.every((m) => m.isHost || m.bot);
  const banner =
    view.connection === "host_offline"
      ? sq.net.hostOffline
      : view.connection === "connecting" && !soloWithBots
        ? sq.net.connecting
        : null;

  return (
    <>
      {banner && <div className="bg-amber-500 px-3 py-1.5 text-center text-sm font-semibold text-neutral-900">{banner}</div>}
      {view.status === "lobby" || !view.game ? (
        <Lobby view={view} onStart={startGame} onLeave={leave} onAddBot={addBot} onRemoveBot={removeBot} />
      ) : (
        <>
          {view.role === "spectator" && <div className="bg-sky-600 px-3 py-1.5 text-center text-sm">{sq.net.spectator}</div>}
          <GameTable code={code} userId={view.me ?? ""} game={view.game} gameVersion={view.version} hand={view.hand} act={act} />
        </>
      )}
    </>
  );
}

function JoinForm({ code, onJoin }: { code: string; onJoin: (name: string) => void }) {
  const [nickname, setNickname] = useState("");
  const [error, setError] = useState<string | null>(null);

  function join() {
    const name = nickname.trim();
    if (!name || name.length > 20) return setError(sq.landing.nicknameRequired);
    onJoin(name);
  }

  return (
    <Centered>
      <div className="panel flex w-full max-w-sm flex-col gap-4 p-6 text-left">
        <h1 className="text-2xl font-bold">{sq.lobby.joinTitle}</h1>
        <p className="text-white/70">
          {sq.lobby.code}: <span className="font-mono text-xl tracking-[0.3em] text-amber-300">{code}</span>
        </p>
        <input className="input" value={nickname} maxLength={20} placeholder={sq.landing.nicknamePlaceholder} onChange={(e) => setNickname(e.target.value)} onKeyDown={(e) => e.key === "Enter" && join()} />
        <button className="btn-primary" onClick={join}>{sq.lobby.join}</button>
        {error && <p className="text-sm text-red-300">{error}</p>}
        <Link className="text-center text-sm text-white/60 underline" href="/">{sq.common.back}</Link>
      </div>
    </Centered>
  );
}
