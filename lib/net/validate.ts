import type { Action, CardId, PlayerId } from "@/lib/engine";
import { ROOM_CODE_RE } from "@/lib/shared/types";

const CARD_RE = /^(JK#\d{1,2}|[A2-9TJQK][SHDC]#\d{1,2})$/;
const MELD_ID_RE = /^m\d{1,5}$/;

export function normalizeNickname(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
  const chars = Array.from(cleaned);
  if (chars.length < 1 || chars.length > 20) return null;
  return cleaned;
}

export function normalizeRoomCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.trim().toUpperCase();
  return ROOM_CODE_RE.test(code) ? code : null;
}

function cardList(raw: unknown, min: number, max: number): CardId[] | null {
  if (!Array.isArray(raw) || raw.length < min || raw.length > max) return null;
  if (!raw.every((c) => typeof c === "string" && CARD_RE.test(c))) return null;
  return raw as CardId[];
}

function meldList(raw: unknown): CardId[][] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 10) return null;
  const out: CardId[][] = [];
  for (const m of raw) {
    const cards = cardList(m, 3, 14);
    if (!cards) return null;
    out.push(cards);
  }
  return out;
}

/**
 * Turn an untrusted request body into an engine action. The player id always
 * comes from the authenticated session, never from the client.
 */
export function parseClientAction(body: unknown, playerId: PlayerId): Action | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  switch (b.type) {
    case "DRAW_DECK":
    case "TAKE_DISCARD":
    case "NEXT_ROUND":
      return { type: b.type, playerId };
    case "OPEN":
    case "MELD":
    case "TAKE_DISCARD_AND_OPEN": {
      const melds = meldList(b.melds);
      return melds ? { type: b.type, playerId, melds } : null;
    }
    case "LAY_OFF": {
      const cards = cardList(b.cards, 1, 13);
      if (!cards || typeof b.meldId !== "string" || !MELD_ID_RE.test(b.meldId)) return null;
      return { type: "LAY_OFF", playerId, meldId: b.meldId, cards };
    }
    case "SWAP_JOKER": {
      if (typeof b.cardId !== "string" || !CARD_RE.test(b.cardId)) return null;
      if (typeof b.meldId !== "string" || !MELD_ID_RE.test(b.meldId)) return null;
      return { type: "SWAP_JOKER", playerId, meldId: b.meldId, cardId: b.cardId };
    }
    case "DISCARD": {
      if (typeof b.cardId !== "string" || !CARD_RE.test(b.cardId)) return null;
      return { type: "DISCARD", playerId, cardId: b.cardId };
    }
    default:
      return null;
  }
}
