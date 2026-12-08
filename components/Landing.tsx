"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiPost, loadNickname, saveNickname } from "@/lib/client/api";
import { useSession } from "@/lib/client/useSession";
import { errorMessage, sq } from "@/lib/i18n/sq";
import { ROOM_CODE_RE } from "@/lib/shared/types";

export function Landing() {
  const router = useRouter();
  const session = useSession();
  const [nickname, setNickname] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- read localStorage after hydration
  useEffect(() => setNickname(loadNickname()), []);

  const name = nickname.trim();
  const validName = name.length >= 1 && name.length <= 20;

  async function create() {
    if (!validName) return setError(sq.landing.nicknameRequired);
    setBusy(true);
    setError(null);
    saveNickname(name);
    const res = await apiPost<{ code: string }>("/api/rooms", { nickname: name });
    if (res.ok) router.push(`/room/${res.code}`);
    else {
      setError(errorMessage(res.error));
      setBusy(false);
    }
  }

  async function join() {
    const c = code.trim().toUpperCase();
    if (!validName) return setError(sq.landing.nicknameRequired);
    if (!ROOM_CODE_RE.test(c)) return setError(sq.landing.codeInvalid);
    setBusy(true);
    setError(null);
    saveNickname(name);
    const res = await apiPost(`/api/rooms/${c}/join`, { nickname: name });
    if (res.ok) router.push(`/room/${c}`);
    else {
      setError(errorMessage(res.error));
      setBusy(false);
    }
  }

  const ready = session.status === "ready";

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-4 py-10">
      <header className="text-center">
        <div className="text-3xl tracking-widest text-amber-300">♠ ♥ ♣ ♦</div>
        <h1 className="mt-2 text-6xl font-black tracking-tight text-white drop-shadow">{sq.appName}</h1>
        <p className="mt-2 text-white/80">{sq.tagline}</p>
      </header>

      <section className="panel flex flex-col gap-4 p-5">
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium text-white/80">{sq.landing.nicknameLabel}</span>
          <input
            className="input"
            value={nickname}
            maxLength={20}
            placeholder={sq.landing.nicknamePlaceholder}
            onChange={(e) => setNickname(e.target.value)}
          />
        </label>
        <button className="btn-primary py-3 text-lg" disabled={!ready || busy} onClick={create}>
          {sq.landing.createRoom}
        </button>
        <div className="flex items-center gap-3 text-sm text-white/60">
          <div className="h-px flex-1 bg-white/20" />
          {sq.landing.or}
          <div className="h-px flex-1 bg-white/20" />
        </div>
        <div className="flex gap-2">
          <input
            className="input font-mono uppercase tracking-[0.3em]"
            value={code}
            maxLength={6}
            placeholder={sq.landing.codePlaceholder}
            aria-label={sq.landing.codeLabel}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            onKeyDown={(e) => e.key === "Enter" && join()}
          />
          <button className="btn-secondary shrink-0" disabled={!ready || busy} onClick={join}>
            {sq.landing.joinRoom}
          </button>
        </div>
        {session.status === "loading" && <p className="text-sm text-white/60">{sq.common.connecting}</p>}
        {session.status === "error" && <p className="text-sm text-red-300">{errorMessage(session.error)}</p>}
        {error && <p className="text-sm text-red-300">{error}</p>}
      </section>

      <section className="panel p-5 text-sm text-white/85">
        <h2 className="mb-2 font-bold text-amber-300">{sq.landing.rulesTitle}</h2>
        <ul className="list-disc space-y-1 pl-5">
          {sq.landing.rules.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      </section>
    </main>
  );
}
