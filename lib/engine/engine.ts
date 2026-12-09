import { DEFAULT_CONFIG, nextThreshold, totalRoundsFor, type GameConfig } from "./config";
import { buildShoe, handCardValue, isJoker } from "./cards";
import { jokerSwapIndex, layOffCards, resolveMelds, type ResolvedMeld } from "./melds";
import { createRng, shuffle } from "./rng";
import { scoreRound, type CloseInfo } from "./scoring";
import type {
  Action,
  ActionContext,
  ApplyResult,
  CardId,
  ErrorCode,
  GameEvent,
  GameState,
  PlayerId,
  PlayerInfo,
  MeldSpec,
} from "./types";

class RuleError extends Error {
  constructor(public code: ErrorCode) {
    super(code);
  }
}

function fail(code: ErrorCode): never {
  throw new RuleError(code);
}

export interface CreateMatchParams {
  players: PlayerInfo[];
  hostId: PlayerId;
  seed: string;
  now: number;
  config?: GameConfig;
}

export function createMatch(params: CreateMatchParams): GameState {
  const config = params.config ?? DEFAULT_CONFIG;
  const n = params.players.length;
  if (n < config.minPlayers || n > config.maxPlayers) {
    throw new Error(`Player count must be ${config.minPlayers}-${config.maxPlayers}`);
  }
  if (new Set(params.players.map((p) => p.id)).size !== n) throw new Error("Duplicate player ids");
  const firstStarterIndex = Math.floor(createRng(`${params.seed}:starter`)() * n);
  const state: GameState = {
    config,
    seed: params.seed,
    hostId: params.hostId,
    players: params.players.map((p) => ({ ...p })),
    round: 0,
    totalRounds: totalRoundsFor(n, config),
    firstStarterIndex,
    status: "playing",
    deck: [],
    discard: [],
    hands: {},
    melds: [],
    meldSeq: 0,
    openings: {},
    firstOpeningValue: null,
    reshuffles: 0,
    turn: {
      playerIndex: firstStarterIndex,
      phase: "play",
      isStarterFirstTurn: true,
      drawnCardId: null,
      takenDiscardId: null,
      openedThisTurn: false,
      usedOthersMelds: false,
      deadline: params.now,
    },
    results: [],
    nextRoundAt: null,
  };
  startRound(state, 1, params.now, []);
  return state;
}

export function starterIndexForRound(state: Pick<GameState, "firstStarterIndex" | "players">, round: number): number {
  return (state.firstStarterIndex + round - 1) % state.players.length;
}

function startRound(s: GameState, round: number, now: number, events: GameEvent[]): void {
  const { config } = s;
  const n = s.players.length;
  const starter = starterIndexForRound(s, round);
  const deck = shuffle(buildShoe(config), createRng(`${s.seed}:round:${round}`));
  const hands: Record<PlayerId, CardId[]> = {};
  for (const p of s.players) hands[p.id] = [];
  // Deal one card at a time, clockwise from the starter.
  for (let k = 0; k < config.handSize; k++) {
    for (let i = 0; i < n; i++) hands[s.players[(starter + i) % n].id].push(deck.pop()!);
  }
  for (let k = 0; k < config.starterExtraCards; k++) hands[s.players[starter].id].push(deck.pop()!);

  s.round = round;
  s.status = "playing";
  s.deck = deck;
  s.discard = [];
  s.hands = hands;
  s.melds = [];
  s.meldSeq = 0;
  s.openings = Object.fromEntries(s.players.map((p) => [p.id, null]));
  s.firstOpeningValue = null;
  s.reshuffles = 0;
  s.nextRoundAt = null;
  s.turn = {
    playerIndex: starter,
    phase: "play", // starter's first turn: discard only, no draw
    isStarterFirstTurn: true,
    drawnCardId: null,
    takenDiscardId: null,
    openedThisTurn: false,
    usedOthersMelds: false,
    deadline: now + config.turnSeconds * 1000,
  };
  events.push({ type: "round_started", round, starterId: s.players[starter].id });
}

export function currentPlayerId(s: Pick<GameState, "players" | "turn">): PlayerId {
  return s.players[s.turn.playerIndex].id;
}

export function currentThreshold(s: Pick<GameState, "firstOpeningValue" | "config">): number {
  return nextThreshold(s.firstOpeningValue, s.config);
}

function isOpened(s: GameState, pid: PlayerId): boolean {
  return s.openings[pid] !== null && s.openings[pid] !== undefined;
}

function advanceTurn(s: GameState, now: number): void {
  s.turn = {
    playerIndex: (s.turn.playerIndex + 1) % s.players.length,
    phase: "draw",
    isStarterFirstTurn: false,
    drawnCardId: null,
    takenDiscardId: null,
    openedThisTurn: false,
    usedOthersMelds: false,
    deadline: now + s.config.turnSeconds * 1000,
  };
}

function endRound(s: GameState, info: CloseInfo, now: number, events: GameEvent[]): void {
  const result = scoreRound(s, info);
  s.results.push(result);
  events.push({ type: "round_over", result });
  if (s.round >= s.totalRounds) {
    s.status = "match_over";
    s.nextRoundAt = null;
    events.push({ type: "match_over" });
  } else {
    s.status = "round_over";
    s.nextRoundAt = now + s.config.roundBreakSeconds * 1000;
  }
}

/** Draw the top deck card, reshuffling the discard pile (minus its top) when empty. */
function drawFromDeck(s: GameState, events: GameEvent[]): CardId | null {
  if (s.deck.length === 0) {
    if (s.discard.length <= 1) return null;
    const top = s.discard.pop()!;
    s.reshuffles += 1;
    s.deck = shuffle(s.discard, createRng(`${s.seed}:round:${s.round}:reshuffle:${s.reshuffles}`));
    s.discard = [top];
    events.push({ type: "reshuffled" });
  }
  return s.deck.pop() ?? null;
}

function assertCardsInHand(hand: readonly CardId[], ids: readonly CardId[]): void {
  if (new Set(ids).size !== ids.length) fail("DUPLICATE_CARD");
  for (const id of ids) if (!hand.includes(id)) fail("CARD_NOT_IN_HAND");
}

function removeFromHand(s: GameState, pid: PlayerId, ids: readonly CardId[]): void {
  const drop = new Set(ids);
  s.hands[pid] = s.hands[pid].filter((id) => !drop.has(id));
}

function placeMelds(s: GameState, pid: PlayerId, melds: ResolvedMeld[]): string[] {
  const ids: string[] = [];
  for (const m of melds) {
    s.meldSeq += 1;
    const id = `m${s.meldSeq}`;
    ids.push(id);
    s.melds.push(
      m.kind === "run"
        ? { id, owner: pid, kind: "run", suit: m.suit, cards: m.cards }
        : { id, owner: pid, kind: "set", rank: m.rank, cards: m.cards },
    );
    removeFromHand(
      s,
      pid,
      m.cards.map((c) => c.id),
    );
  }
  return ids;
}

function validateOpening(s: GameState, hand: readonly CardId[], specs: MeldSpec[]) {
  if (specs.length === 0) fail("NO_MELDS");
  assertCardsInHand(hand, specs.flat());
  const resolved = resolveMelds(specs, s.config);
  if (!resolved) fail("INVALID_MELD");
  if (resolved.value < currentThreshold(s)) fail("BELOW_THRESHOLD");
  return resolved;
}

function doOpen(s: GameState, pid: PlayerId, resolved: { melds: ResolvedMeld[]; value: number }, events: GameEvent[]) {
  const meldIds = placeMelds(s, pid, resolved.melds);
  s.openings[pid] = resolved.value;
  // Only the round's first opening sets the threshold.
  if (s.firstOpeningValue === null) s.firstOpeningValue = resolved.value;
  s.turn.openedThisTurn = true;
  events.push({ type: "opened", playerId: pid, value: resolved.value });
  events.push({ type: "melded", playerId: pid, meldIds });
}

/** Close the round if the player has no cards left. Returns true if closed. */
function maybeClose(s: GameState, pid: PlayerId, jokerClose: boolean, now: number, events: GameEvent[]): boolean {
  if (s.hands[pid].length > 0) return false;
  // Han: opened and went out in one turn using only their own melds.
  const han = s.turn.openedThisTurn && !s.turn.usedOthersMelds;
  endRound(s, { reason: "closed", winnerId: pid, han, jokerClose }, now, events);
  return true;
}

function discardCard(s: GameState, pid: PlayerId, cardId: CardId, now: number, events: GameEvent[]): void {
  removeFromHand(s, pid, [cardId]);
  s.discard.push(cardId);
  events.push({ type: "discarded", playerId: pid, cardId });
  if (!maybeClose(s, pid, isJoker(cardId), now, events)) advanceTurn(s, now);
}

/** Card the server discards on a timeout: the drawn card, else the highest non-joker. */
export function timeoutDiscardChoice(s: GameState, pid: PlayerId): CardId {
  const hand = s.hands[pid];
  if (s.turn.drawnCardId && hand.includes(s.turn.drawnCardId)) return s.turn.drawnCardId;
  const naturals = hand.filter((id) => !isJoker(id));
  const pool = naturals.length > 0 ? naturals : hand;
  let best = pool[pool.length - 1];
  for (const id of pool) if (handCardValue(id, s.config) > handCardValue(best, s.config)) best = id;
  return best;
}

function apply(s: GameState, action: Action, ctx: ActionContext, events: GameEvent[]): void {
  const { now } = ctx;

  if (action.type === "TIMEOUT") {
    if (s.status === "round_over") {
      if (s.nextRoundAt === null || now < s.nextRoundAt) fail("NOT_TIMED_OUT");
      startRound(s, s.round + 1, now, events);
      return;
    }
    if (s.status !== "playing") fail("GAME_NOT_ACTIVE");
    if (now < s.turn.deadline) fail("NOT_TIMED_OUT");
    const pid = currentPlayerId(s);
    events.push({ type: "timed_out", playerId: pid });
    if (s.turn.phase === "draw") {
      const card = drawFromDeck(s, events);
      if (card === null) {
        endRound(s, { reason: "deck_exhausted", winnerId: null, han: false, jokerClose: false }, now, events);
        return;
      }
      s.hands[pid].push(card);
      s.turn.drawnCardId = card;
      s.turn.phase = "play";
      events.push({ type: "drew_deck", playerId: pid });
    }
    discardCard(s, pid, timeoutDiscardChoice(s, pid), now, events);
    return;
  }

  if (action.type === "NEXT_ROUND") {
    if (s.status !== "round_over") fail("ROUND_NOT_OVER");
    if (action.playerId !== s.hostId) fail("NOT_HOST");
    startRound(s, s.round + 1, now, events);
    return;
  }

  if (s.status !== "playing") fail("GAME_NOT_ACTIVE");
  const pid = action.playerId;
  if (!s.players.some((p) => p.id === pid)) fail("NOT_A_PLAYER");
  if (currentPlayerId(s) !== pid) fail("NOT_YOUR_TURN");
  const hand = s.hands[pid];

  switch (action.type) {
    case "DRAW_DECK": {
      if (s.turn.phase !== "draw") fail("WRONG_PHASE");
      const card = drawFromDeck(s, events);
      if (card === null) {
        endRound(s, { reason: "deck_exhausted", winnerId: null, han: false, jokerClose: false }, now, events);
        return;
      }
      hand.push(card);
      s.turn.drawnCardId = card;
      s.turn.phase = "play";
      events.push({ type: "drew_deck", playerId: pid });
      return;
    }

    case "TAKE_DISCARD": {
      if (s.turn.phase !== "draw") fail("WRONG_PHASE");
      if (s.discard.length === 0) fail("DISCARD_EMPTY");
      if (!isOpened(s, pid)) fail("NOT_OPENED");
      const card = s.discard.pop()!;
      hand.push(card);
      s.turn.takenDiscardId = card;
      s.turn.phase = "play";
      events.push({ type: "took_discard", playerId: pid, cardId: card });
      return;
    }

    case "TAKE_DISCARD_AND_OPEN": {
      if (s.turn.phase !== "draw") fail("WRONG_PHASE");
      if (s.discard.length === 0) fail("DISCARD_EMPTY");
      if (isOpened(s, pid)) fail("ALREADY_OPENED");
      const top = s.discard[s.discard.length - 1];
      const resolved = validateOpening(s, [...hand, top], action.melds);
      if (!action.melds.flat().includes(top)) fail("DISCARD_CARD_NOT_USED");
      s.discard.pop();
      hand.push(top);
      s.turn.takenDiscardId = top;
      s.turn.phase = "play";
      events.push({ type: "took_discard", playerId: pid, cardId: top });
      doOpen(s, pid, resolved, events);
      maybeClose(s, pid, false, now, events);
      return;
    }

    case "OPEN": {
      if (s.turn.phase !== "play") fail("WRONG_PHASE");
      if (isOpened(s, pid)) fail("ALREADY_OPENED");
      const resolved = validateOpening(s, hand, action.melds);
      doOpen(s, pid, resolved, events);
      maybeClose(s, pid, false, now, events);
      return;
    }

    case "MELD": {
      if (s.turn.phase !== "play") fail("WRONG_PHASE");
      if (!isOpened(s, pid)) fail("NOT_OPENED");
      if (action.melds.length === 0) fail("NO_MELDS");
      assertCardsInHand(hand, action.melds.flat());
      const resolved = resolveMelds(action.melds, s.config);
      if (!resolved) fail("INVALID_MELD");
      const meldIds = placeMelds(s, pid, resolved.melds);
      events.push({ type: "melded", playerId: pid, meldIds });
      maybeClose(s, pid, false, now, events);
      return;
    }

    case "LAY_OFF": {
      if (s.turn.phase !== "play") fail("WRONG_PHASE");
      if (!isOpened(s, pid)) fail("NOT_OPENED");
      const meld = s.melds.find((m) => m.id === action.meldId);
      if (!meld) fail("MELD_NOT_FOUND");
      assertCardsInHand(hand, action.cards);
      const cards = layOffCards(meld, action.cards, s.config);
      if (!cards) fail("INVALID_LAYOFF");
      meld.cards = cards;
      if (meld.owner !== pid) s.turn.usedOthersMelds = true;
      removeFromHand(s, pid, action.cards);
      events.push({ type: "laid_off", playerId: pid, meldId: meld.id, cards: action.cards.slice() });
      maybeClose(s, pid, false, now, events);
      return;
    }

    case "SWAP_JOKER": {
      if (s.turn.phase !== "play") fail("WRONG_PHASE");
      if (!isOpened(s, pid)) fail("NOT_OPENED");
      const meld = s.melds.find((m) => m.id === action.meldId);
      if (!meld) fail("MELD_NOT_FOUND");
      assertCardsInHand(hand, [action.cardId]);
      const at = jokerSwapIndex(meld, action.cardId);
      if (at < 0) fail("INVALID_JOKER_SWAP");
      const jokerId = meld.cards[at].id;
      meld.cards = meld.cards.map((c, i) => (i === at ? { id: action.cardId, pos: c.pos } : c));
      if (meld.owner !== pid) s.turn.usedOthersMelds = true;
      removeFromHand(s, pid, [action.cardId]);
      s.hands[pid].push(jokerId);
      events.push({ type: "swapped_joker", playerId: pid, meldId: meld.id, cardId: action.cardId, jokerId });
      return;
    }

    case "DISCARD": {
      if (s.turn.phase !== "play") fail("WRONG_PHASE");
      // Any card in hand may go, including the one just taken from the pile.
      assertCardsInHand(hand, [action.cardId]);
      discardCard(s, pid, action.cardId, now, events);
      return;
    }
  }
}

/**
 * Pure reducer: returns a new state (the input is never mutated) plus public
 * events, or an error code when the action breaks a rule.
 */
export function applyAction(state: GameState, action: Action, ctx: ActionContext): ApplyResult {
  const s = structuredClone(state);
  const events: GameEvent[] = [];
  try {
    apply(s, action, ctx, events);
  } catch (e) {
    if (e instanceof RuleError) return { ok: false, error: e.code };
    throw e;
  }
  return { ok: true, state: s, events };
}
