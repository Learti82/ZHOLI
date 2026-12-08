"use client";
import { useCallback, useState } from "react";
import type { CardId } from "@/lib/engine";
import { mergeOrder, sortCards } from "./cards";

/** The player's own arrangement of their hand, kept in localStorage (not secret, not on the server). */
export function useHandOrder(roomId: string, cards: readonly CardId[]) {
  const key = `zholi-order-${roomId}`;
  const [stored, setStored] = useState<CardId[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "[]") as CardId[];
    } catch {
      return [];
    }
  });
  const present = new Set(cards);
  const order = stored.some((id) => present.has(id)) ? mergeOrder(stored, cards) : sortCards(cards, "suit");

  const setOrder = useCallback(
    (next: CardId[]) => {
      setStored(next);
      localStorage.setItem(key, JSON.stringify(next));
    },
    [key],
  );
  return [order, setOrder] as const;
}
