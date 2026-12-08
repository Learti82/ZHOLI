"use client";
import type { PublicPlayer, RoundResult } from "@/lib/engine";
import { sq } from "@/lib/i18n/sq";

export function ScoreTable({ players, results }: { players: PublicPlayer[]; results: RoundResult[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-white/60">
            <th className="px-2 py-1 text-left">#</th>
            {players.map((p) => (
              <th key={p.id} className="px-2 py-1 text-right">{p.name}</th>
            ))}
          </tr>
        </thead>
        <tbody className="font-mono">
          {results.map((r) => (
            <tr key={r.round} className="border-t border-white/10">
              <td className="px-2 py-1 text-left text-white/60">
                {r.round}
                {r.han && " H"}
                {r.jokerClose && " ★"}
              </td>
              {players.map((p) => {
                const e = r.entries.find((x) => x.playerId === p.id);
                return (
                  <td key={p.id} className={`px-2 py-1 text-right ${r.winnerId === p.id ? "text-emerald-300 font-bold" : ""}`}>
                    {e?.points ?? "–"}
                  </td>
                );
              })}
            </tr>
          ))}
          <tr className="border-t-2 border-white/30 font-bold">
            <td className="px-2 py-1 text-left">{sq.game.total}</td>
            {players.map((p) => (
              <td key={p.id} className="px-2 py-1 text-right text-amber-300">{p.totalScore}</td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose?: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-2 sm:items-center" onClick={onClose}>
      <div className="panel max-h-[90vh] w-full max-w-2xl overflow-y-auto bg-[#0b3d2a]/95 p-4 sm:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-xl font-bold">{title}</h2>
          {onClose && (
            <button className="btn-secondary px-3 py-1" onClick={onClose}>
              ✕
            </button>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}
