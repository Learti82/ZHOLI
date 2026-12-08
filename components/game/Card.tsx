"use client";
import { parseCard, type CardId } from "@/lib/engine";
import { isRed, rankLabel, SUIT_SYMBOL } from "@/lib/client/cards";
import { sq } from "@/lib/i18n/sq";

export type CardSize = "sm" | "md" | "lg";

const SIZE: Record<CardSize, string> = {
  sm: "w-8 h-11 text-[11px] rounded",
  md: "w-11 h-16 text-sm rounded-md sm:w-14 sm:h-20 sm:text-base",
  lg: "w-12 h-[4.4rem] text-sm rounded-lg sm:w-16 sm:h-24 sm:text-lg",
};

interface Props {
  id: CardId;
  size?: CardSize;
  selected?: boolean;
  highlight?: boolean;
  /** For jokers inside melds: label of the card they stand for, e.g. "8♥". */
  represents?: string;
  onClick?: () => void;
  className?: string;
}

export function PlayingCard({ id, size = "md", selected, highlight, represents, onClick, className = "" }: Props) {
  const c = parseCard(id);
  const base = `${SIZE[size]} relative flex flex-col justify-between select-none border bg-white shadow-md transition-transform ${
    selected ? "-translate-y-3 ring-2 ring-amber-400 border-amber-400" : "border-neutral-300"
  } ${highlight ? "outline outline-2 outline-sky-400" : ""} ${onClick ? "cursor-pointer" : ""} ${className}`;

  if (c.joker) {
    return (
      <div className={`${base} items-center justify-center bg-gradient-to-br from-fuchsia-50 to-amber-50 text-fuchsia-700`} onClick={onClick} title={sq.game.joker} data-card={id}>
        <span className="font-bold leading-none">★</span>
        <span className="text-[0.55em] font-bold tracking-tight leading-none">{represents ?? "JOKER"}</span>
      </div>
    );
  }
  const color = isRed(c.suit) ? "text-red-600" : "text-neutral-900";
  return (
    <div className={`${base} ${color} px-1 py-0.5`} onClick={onClick} data-card={id}>
      <span className="flex flex-col items-start font-bold leading-none">
        <span>{rankLabel(c.rank)}</span>
        <span className="text-[0.8em]">{SUIT_SYMBOL[c.suit]}</span>
      </span>
      <span className="self-center pb-0.5 text-[1.5em] leading-none">{SUIT_SYMBOL[c.suit]}</span>
    </div>
  );
}

export function CardBack({ size = "md", className = "" }: { size?: CardSize; className?: string }) {
  return (
    <div
      className={`${SIZE[size]} border border-white/70 shadow-md bg-[repeating-linear-gradient(45deg,#7f1d1d_0_6px,#991b1b_6px_12px)] ${className}`}
    />
  );
}
