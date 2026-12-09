"use client";
import { isJoker, type TableMeld } from "@/lib/engine";
import { rankLabel, SUIT_SYMBOL } from "@/lib/client/cards";
import { PlayingCard, type CardSize } from "./Card";

export function jokerLabel(meld: Pick<TableMeld, "kind" | "suit" | "rank">, pos: number): string {
  return meld.kind === "run" ? `${rankLabel(pos)}${SUIT_SYMBOL[meld.suit!]}` : rankLabel(meld.rank ?? pos);
}

export function MeldView({
  meld,
  size = "sm",
  onClick,
  active,
  swap,
}: {
  meld: TableMeld;
  size?: CardSize;
  onClick?: () => void;
  active?: boolean;
  /** The selected card can take this meld's joker: make the joker stand out. */
  swap?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={!onClick}
      onClick={onClick}
      data-meld={meld.id}
      className={`flex rounded-lg p-1 pl-3 transition ${onClick ? "cursor-pointer hover:bg-amber-300/20" : "cursor-default"} ${active ? "ring-2 ring-amber-300 bg-amber-300/10" : ""}`}
    >
      {meld.cards.map((c) => (
        <div key={c.id} className={`-ml-2 ${swap && isJoker(c.id) ? "relative z-10 -translate-y-1 rounded-md ring-2 ring-fuchsia-400" : ""}`}>
          <PlayingCard id={c.id} size={size} represents={isJoker(c.id) ? jokerLabel(meld, c.pos) : undefined} />
        </div>
      ))}
    </button>
  );
}
