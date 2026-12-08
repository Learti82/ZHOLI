"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { apiPost, loadNickname, saveNickname } from "@/lib/client/api";
import { useRoom } from "@/lib/client/useRoom";
import { useSession } from "@/lib/client/useSession";
import { errorMessage, sq } from "@/lib/i18n/sq";
import { Lobby } from "./lobby/Lobby";
import { GameTable } from "./game/GameTable";

function Centered({ children }: { children: React.ReactNode }) {
  return <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">{children}</main>;
}

export function RoomScreen() {
  const params = useParams<{ code: string }>();
  const code = (params.code ?? "").toUpperCase();
  const session = useSession();
  const userId = session.status === "ready" ? session.userId : null;
  const { data, refresh } = useRoom(code, userId);

  if (session.status === "error") {
    return (
      <Centered>
        <p className="text-red-300">{errorMessage(session.error)}</p>
        <Link className="btn-secondary" href="/">{sq.common.back}</Link>
      </Centered>
    );
  }
  if (session.status === "loading" || data.status === "loading") {
    return <Centered><p className="animate-pulse text-white/80">{sq.common.loading}</p></Centered>;
  }
  if (data.status === "error") {
    return (
      <Centered>
        <p className="text-red-300">{errorMessage(data.error)}</p>
        <button className="btn-secondary" onClick={() => void refresh()}>{sq.common.retry}</button>
      </Centered>
    );
  }
  if (data.status === "not_member") {
    return <JoinForm code={code} onJoined={() => void refresh()} />;
  }
  if (data.room.status === "lobby" || !data.game) {
    return <Lobby code={code} userId={userId!} room={data.room} players={data.players} onChanged={() => void refresh()} />;
  }
  return <GameTable code={code} userId={userId!} roomId={data.room.id} game={data.game} gameVersion={data.gameVersion} hand={data.hand} refresh={refresh} />;
}

function JoinForm({ code, onJoined }: { code: string; onJoined: () => void }) {
  const [nickname, setNickname] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- read localStorage after hydration
  useEffect(() => setNickname(loadNickname()), []);

  async function join() {
    const name = nickname.trim();
    if (!name) return setError(sq.landing.nicknameRequired);
    setBusy(true);
    saveNickname(name);
    const res = await apiPost(`/api/rooms/${code}/join`, { nickname: name });
    setBusy(false);
    if (res.ok) onJoined();
    else setError(errorMessage(res.error));
  }

  return (
    <Centered>
      <div className="panel flex w-full max-w-sm flex-col gap-4 p-6 text-left">
        <h1 className="text-2xl font-bold">{sq.lobby.joinTitle}</h1>
        <p className="text-white/70">
          {sq.lobby.code}: <span className="font-mono text-xl tracking-[0.3em] text-amber-300">{code}</span>
        </p>
        <input className="input" value={nickname} maxLength={20} placeholder={sq.landing.nicknamePlaceholder} onChange={(e) => setNickname(e.target.value)} onKeyDown={(e) => e.key === "Enter" && join()} />
        <button className="btn-primary" disabled={busy} onClick={join}>{sq.lobby.join}</button>
        {error && <p className="text-sm text-red-300">{error}</p>}
        <Link className="text-center text-sm text-white/60 underline" href="/">{sq.common.back}</Link>
      </div>
    </Centered>
  );
}
