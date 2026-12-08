"use client";
import Link from "next/link";
import { standings, type PublicPlayer, type RoundResult } from "@/lib/engine";
import { sq } from "@/lib/i18n/sq";
import { PlayingCard } from "./Card";
import { Modal, ScoreTable } from "./Scoreboard";
import { useSecondsLeft } from "./TurnTimer";

function RoundBreakdown({ result, players }: { result: RoundResult; players: PublicPlayer[] }) {
  const name = (id: string | null) => players.find((p) => p.id === id)?.name ?? "?";
  return (
    <div className="flex flex-col gap-3">
      <div className="text-lg font-semibold text-amber-300">
        {result.reason === "deck_exhausted" ? sq.roundEnd.exhausted : sq.roundEnd.winner(name(result.winnerId))}
      </div>
      {result.han && <div className="rounded-lg bg-fuchsia-500/30 px-3 py-1 font-bold">{sq.roundEnd.han}</div>}
      {result.jokerClose && <div className="rounded-lg bg-amber-500/30 px-3 py-1 font-bold">{sq.roundEnd.jokerClose}</div>}
      <ul className="flex flex-col gap-2">
        {result.entries.map((e) => (
          <li key={e.playerId} className="rounded-xl bg-white/10 p-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold">{name(e.playerId)}</span>
              <span className="text-xs text-white/70">
                {e.playerId === result.winnerId ? sq.roundEnd.closed : e.opened ? sq.game.opened : sq.game.notOpened}
              </span>
              <span className={`font-mono text-lg font-bold ${e.points < 0 ? "text-emerald-300" : "text-red-300"}`}>
                {e.points > 0 ? `+${e.points}` : e.points}
              </span>
            </div>
            {e.hand.length > 0 && (
              <div className="mt-1 flex flex-wrap items-center gap-1 pl-2">
                {e.hand.map((id) => (
                  <div key={id} className="-ml-2">
                    <PlayingCard id={id} size="sm" />
                  </div>
                ))}
                <span className="ml-2 text-xs text-white/60">
                  {sq.roundEnd.handPts}: {e.handPoints}
                </span>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function RoundEndModal({
  result,
  players,
  results,
  nextRoundAt,
  isHost,
  onNext,
  busy,
}: {
  result: RoundResult;
  players: PublicPlayer[];
  results: RoundResult[];
  nextRoundAt: number | null;
  isHost: boolean;
  onNext: () => void;
  busy: boolean;
}) {
  const left = useSecondsLeft(nextRoundAt);
  return (
    <Modal title={sq.roundEnd.title(result.round)}>
      <RoundBreakdown result={result} players={players} />
      <div className="mt-4">
        <ScoreTable players={players} results={results} />
      </div>
      <div className="mt-4 flex flex-col items-center gap-2">
        {left !== null && <p className="text-white/80">{sq.roundEnd.nextIn(left)}</p>}
        {isHost ? (
          <button className="btn-primary w-full" disabled={busy} onClick={onNext}>
            {sq.roundEnd.nextRound}
          </button>
        ) : (
          <p className="text-sm text-white/60">{sq.roundEnd.waitingHost}</p>
        )}
      </div>
    </Modal>
  );
}

export function MatchEnd({ players, results }: { players: PublicPlayer[]; results: RoundResult[] }) {
  const table = standings({ players, results });
  const name = (id: string) => players.find((p) => p.id === id)?.name ?? "?";
  const winners = table.filter((s) => s.place === 1);
  const last = results[results.length - 1];
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-3 py-6">
      <h1 className="text-center text-4xl font-black text-amber-300">{sq.matchEnd.title}</h1>
      <p className="text-center text-2xl font-bold">
        {winners.length > 1 ? sq.matchEnd.tie : sq.matchEnd.winner(name(winners[0].playerId))}
      </p>
      <section className="panel p-4">
        <h2 className="mb-2 font-semibold">{sq.matchEnd.standings}</h2>
        <ol className="flex flex-col gap-1">
          {table.map((s) => (
            <li key={s.playerId} className={`flex justify-between rounded-lg px-3 py-2 ${s.place === 1 ? "bg-amber-400/25 font-bold" : "bg-white/5"}`}>
              <span>
                {sq.matchEnd.place(s.place)} {name(s.playerId)}
              </span>
              <span className="font-mono">{s.total}</span>
            </li>
          ))}
        </ol>
      </section>
      {last && (
        <section className="panel p-4">
          <RoundBreakdown result={last} players={players} />
        </section>
      )}
      <section className="panel p-4">
        <h2 className="mb-2 font-semibold">{sq.game.scoreboard}</h2>
        <ScoreTable players={players} results={results} />
      </section>
      <Link href="/" className="btn-primary py-3 text-lg">
        {sq.matchEnd.newGame}
      </Link>
    </main>
  );
}
