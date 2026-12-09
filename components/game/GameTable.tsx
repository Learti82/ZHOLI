"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { DndContext, MeasuringStrategy, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove } from "@dnd-kit/sortable";
import {
  DEFAULT_CONFIG,
  handCardValue,
  jokerSwapIndex,
  layOffCards,
  meldValue,
  resolveMeld,
  resolveMelds,
  type CardId,
} from "@/lib/engine";
import { sortCards } from "@/lib/client/cards";
import { useEventLog } from "@/lib/client/useEventLog";
import { useHandOrder } from "@/lib/client/useHandOrder";
import type { ActResult } from "@/lib/net/host";
import type { ClientAction, RoomView } from "@/lib/net/protocol";
import { errorMessage, sq } from "@/lib/i18n/sq";
import type { PublicGameView } from "@/lib/shared/types";
import { CardBack, PlayingCard } from "./Card";
import { DROP_DISCARD, DROP_HAND, DROP_MELD, DROP_TABLE, DropZone, dropTarget, Hand, handCollision, shiftSelected } from "./Hand";
import { MeldView } from "./MeldView";
import { Opponents } from "./Opponents";
import { MatchEnd, RoundEndModal } from "./RoundEnd";
import { Modal, ScoreTable } from "./Scoreboard";
import { TurnTimer } from "./TurnTimer";


interface Props {
  code: string;
  userId: string;
  game: PublicGameView;
  gameVersion: number;
  hand: RoomView["hand"];
  act: (action: ClientAction) => Promise<ActResult>;
}

export function GameTable({ code, userId, game, gameVersion, hand, act: send }: Props) {
  const cards = useMemo(() => hand?.cards ?? [], [hand]);
  const [order, setOrder] = useHandOrder(code, cards);
  const [selected, setSelected] = useState<CardId[]>([]);
  const [staged, setStaged] = useState<CardId[][]>([]);
  const [useDiscard, setUseDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showScores, setShowScores] = useState(false);
  const [dragging, setDragging] = useState(false);
  /** A card dropped on a meld where it could either be added or take the joker: the player picks. */
  const [choice, setChoice] = useState<{ meldId: string; cardId: CardId } | null>(null);
  const justDragged = useRef(false);
  // A drag starts only once the pointer has moved; a tap of any length selects the card.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));

  const log = useEventLog(game, gameVersion);

  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 4000);
    return () => clearTimeout(t);
  }, [error]);

  const me = game.players.find((p) => p.id === userId);
  const myIndex = game.players.findIndex((p) => p.id === userId);
  const opponents = [...game.players.slice(myIndex + 1), ...game.players.slice(0, Math.max(0, myIndex))];
  const isMyTurn = game.status === "playing" && game.currentPlayerId === userId;
  const opened = !!me?.opened;
  const drawPhase = isMyTurn && game.phase === "draw";
  const playPhase = isMyTurn && game.phase === "play";
  const current = game.players.find((p) => p.id === game.currentPlayerId);

  // The discard card can be "borrowed" to build an opening before actually taking it.
  const discardActive = useDiscard && drawPhase && !opened && !!game.discardTop;
  const virtualCard = discardActive ? game.discardTop : null;
  const available = useMemo(() => new Set([...cards, ...(virtualCard ? [virtualCard] : [])]), [cards, virtualCard]);

  // Drop selections that no longer exist (derived, so no effect needed).
  const sel = selected.filter((id) => available.has(id));
  const stagedValid = staged.filter((m) => m.every((id) => available.has(id)));
  const stagedCards = new Set(stagedValid.flat());
  const selection = sel.filter((id) => !stagedCards.has(id));

  const preview = selection.length >= 3 ? resolveMeld(selection, DEFAULT_CONFIG) : null;
  const selectionPoints = preview ? meldValue(preview) : selection.reduce((s, id) => s + handCardValue(id, DEFAULT_CONFIG), 0);
  const stagedTotal = stagedValid.length ? (resolveMelds(stagedValid, DEFAULT_CONFIG)?.value ?? 0) : 0;
  const stagedUsesDiscard = !!game.discardTop && stagedCards.has(game.discardTop);

  const canOpen = playPhase && !opened && stagedValid.length > 0 && stagedTotal >= game.threshold;
  const canTakeAndOpen = drawPhase && !opened && discardActive && stagedUsesDiscard && stagedTotal >= game.threshold;
  const canMeld = playPhase && opened && !!preview;
  const canLayOff = playPhase && opened && selection.length > 0;
  const canDiscard = playPhase && selection.length === 1 && selection[0] !== virtualCard;
  // Melds whose joker the one selected card can take.
  const swapMelds =
    playPhase && opened && selection.length === 1 ? game.melds.filter((m) => jokerSwapIndex(m, selection[0]) >= 0) : [];
  const ownerName = (id: string) => game.players.find((p) => p.id === id)?.name ?? "?";

  function toggle(id: CardId) {
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  }

  function moveSelection(dir: -1 | 1) {
    const visible = order.filter((id) => !stagedCards.has(id));
    setOrder([...shiftSelected(visible, new Set(selection), dir), ...order.filter((id) => stagedCards.has(id))]);
  }

  async function act(action: ClientAction, after?: () => void) {
    if (busy) return;
    setBusy(true);
    const res = await send(action);
    setBusy(false);
    if (!res.ok) setError(errorMessage(res.error));
    else after?.();
  }

  const clearAll = () => {
    setSelected([]);
    setStaged([]);
    setUseDiscard(false);
  };

  function swapJoker(meldId: string, cardId: CardId) {
    setChoice(null);
    void act({ type: "SWAP_JOKER", meldId, cardId }, () => setSelected([]));
  }

  /** Cards dropped on (or sent to) a meld: lay them off, or take the joker with a single card. */
  function toMeld(meldId: string, group: CardId[]) {
    const meld = game.melds.find((m) => m.id === meldId);
    if (meld && opened && group.length === 1 && jokerSwapIndex(meld, group[0]) >= 0) {
      // Both moves possible (e.g. a set with room left): ask; otherwise just take the joker.
      if (layOffCards(meld, group, DEFAULT_CONFIG)) return setChoice({ meldId, cardId: group[0] });
      return swapJoker(meldId, group[0]);
    }
    void act({ type: "LAY_OFF", meldId, cards: group }, () => setSelected([]));
  }

  function discard(id: CardId) {
    if (!isMyTurn) return setError(errorMessage("NOT_YOUR_TURN"));
    if (drawPhase) return setError(sq.game.drawFirst);
    void act({ type: "DISCARD", cardId: id }, () => setSelected((s) => s.filter((x) => x !== id)));
  }

  /** Put a group of cards on the table: a new meld once opened, otherwise into the opening. */
  function meldGroup(group: CardId[]) {
    if (group.length < 3) return setError(sq.game.dragMeldHint);
    if (opened) return void act({ type: "MELD", melds: [group] }, () => setSelected([]));
    if (!resolveMeld(group, DEFAULT_CONFIG)) return setError(sq.game.selectionInvalid);
    setStaged([...stagedValid, group]);
    setSelected([]);
  }

  function onDragEnd(e: DragEndEvent) {
    setDragging(false);
    // Ignore the click some browsers fire right after a drag ends.
    justDragged.current = true;
    setTimeout(() => (justDragged.current = false), 250);
    const id = String(e.active.id);
    const target = dropTarget(e.over?.id);
    if (!target) return;
    // Dragging one of the selected cards carries the whole selection to a meld or the table.
    const group = selection.includes(id) ? selection : [id];
    if (target.kind === "card") {
      const from = order.indexOf(id);
      const to = order.indexOf(target.id);
      if (from >= 0 && to >= 0 && from !== to) setOrder(arrayMove(order, from, to));
    } else if (target.kind === "discard") discard(id);
    else if (target.kind === "meld") toMeld(target.meldId, group);
    else meldGroup(group);
  }

  function onDeck() {
    if (drawPhase) void act({ type: "DRAW_DECK" }, () => setUseDiscard(false));
  }
  function onDiscardPile() {
    // With one card selected, tapping the pile throws it there.
    if (canDiscard) return void act({ type: "DISCARD", cardId: selection[0] }, () => setSelected([]));
    if (!drawPhase || !game.discardTop) return;
    if (opened) void act({ type: "TAKE_DISCARD" });
    else setUseDiscard((u) => !u);
  }

  if (game.status === "match_over") return <MatchEnd players={game.players} results={game.results} />;

  const hint = !isMyTurn
    ? null
    : game.phase === "draw"
      ? sq.game.hintDraw
      : game.isStarterFirstTurn
        ? sq.game.hintFirstTurn
        : sq.game.hintPlay;

  const meldsByOwner = game.players
    .map((p) => ({ player: p, melds: game.melds.filter((m) => m.owner === p.id) }))
    .filter((g) => g.melds.length > 0);

  const pileLabel =
    drawPhase && game.discardTop
      ? opened
        ? sq.game.takeDiscard
        : sq.game.useDiscardForOpening
      : playPhase
        ? canDiscard
          ? sq.game.tapToDiscard
          : sq.game.dragToDiscard
        : sq.game.discard;

  return (
    <DndContext
      sensors={sensors}
      // Re-measure drop targets during the drag: the page may have scrolled since they were measured.
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      // The hand sits at the bottom edge on phones: only scroll the page when the finger
      // reaches the very edge, not as soon as a drag starts from the hand.
      autoScroll={{ threshold: { x: 0, y: 0.06 } }}
      collisionDetection={handCollision} onDragStart={() => setDragging(true)} onDragEnd={onDragEnd} onDragCancel={() => setDragging(false)}>
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-2 px-1 pb-2 pt-2 sm:px-3">
      {/* Top bar */}
      <header className="flex flex-wrap items-center justify-between gap-2 px-2">
        <div className="flex items-center gap-2 text-sm">
          <span className="rounded-full bg-white/10 px-3 py-1 font-semibold">{sq.game.round(game.round, game.totalRounds)}</span>
          <span className="rounded-full bg-amber-400 px-3 py-1 font-bold text-neutral-900">{sq.game.threshold(game.threshold)}</span>
        </div>
        <button className="btn-secondary px-3 py-1 text-sm" onClick={() => setShowScores(true)}>
          {sq.game.scoreboard}
        </button>
      </header>

      <Opponents players={opponents} currentId={game.currentPlayerId} hostId={game.hostId} />

      {/* Turn banner */}
      <div className={`panel flex flex-wrap items-center justify-between gap-2 px-4 py-2 ${isMyTurn ? "bg-amber-400/20 ring-2 ring-amber-300" : ""}`}>
        <div>
          <div className="text-lg font-bold">{isMyTurn ? sq.game.yourTurn : sq.game.turnOf(current?.name ?? "?")}</div>
          {hint && <div className="text-sm text-white/80">{hint}</div>}
        </div>
        {game.status === "playing" && <TurnTimer deadline={game.deadline} total={game.turnSeconds} />}
      </div>

      {/* Center: deck, discard, log */}
      <section className="flex items-center justify-center gap-6 py-1">
        <button className="flex flex-col items-center gap-1 disabled:cursor-default" disabled={!drawPhase || busy} onClick={onDeck} aria-label={sq.game.drawDeck}>
          <div className={`relative ${drawPhase ? "animate-pulse" : ""}`}>
            <CardBack size="lg" />
            <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-neutral-900 px-2 text-xs font-bold">{game.deckCount}</span>
          </div>
          <span className="mt-1 text-xs text-white/80">{drawPhase ? sq.game.drawDeck : sq.game.deck}</span>
        </button>
        <DropZone id={DROP_DISCARD} className="p-1">
        <button
          className={`flex flex-col items-center gap-1 rounded-xl disabled:cursor-default ${playPhase && (canDiscard || dragging) ? "ring-2 ring-red-400 ring-offset-2 ring-offset-transparent" : ""}`}
          disabled={busy || !(canDiscard || (drawPhase && game.discardTop))}
          onClick={onDiscardPile}
        >
          {game.discardTop ? (
            <PlayingCard id={game.discardTop} size="lg" highlight={discardActive} />
          ) : (
            <div className="flex h-20 w-14 items-center justify-center rounded-lg border-2 border-dashed border-white/30 text-xs text-white/50 sm:h-24 sm:w-16">
              {sq.game.emptyDiscard}
            </div>
          )}
          <span className={`mt-1 max-w-28 text-center text-xs ${playPhase ? "font-semibold text-red-200" : "text-white/80"}`}>{pileLabel}</span>
        </button>
        </DropZone>
        <ul className="hidden max-w-xs flex-col gap-0.5 text-xs text-white/70 sm:flex">
          {log.slice(-4).map((l, i) => (
            <li key={`${i}-${l}`}>{l}</li>
          ))}
        </ul>
      </section>

      {/* Table melds */}
      <DropZone id={DROP_TABLE} className="panel relative min-h-24 p-2 pb-6">
        <h3 className="mb-1 px-1 text-xs uppercase tracking-wider text-white/60">
          {sq.game.table}
          {canLayOff && <span className="ml-2 normal-case tracking-normal text-amber-300">— {sq.game.layOffHint}</span>}
        </h3>
        {meldsByOwner.length === 0 ? (
          <p className="px-1 text-sm text-white/50">{sq.game.noMelds}</p>
        ) : (
          <div className="flex flex-col gap-1">
            {meldsByOwner.map(({ player, melds }) => (
              <div key={player.id} className="flex flex-wrap items-center gap-1">
                <span className="w-20 shrink-0 truncate text-xs font-semibold text-white/80">{player.name}</span>
                {melds.map((m) => (
                  <DropZone key={m.id} id={`${DROP_MELD}${m.id}`}>
                    <MeldView
                      meld={m}
                      onClick={canLayOff ? () => toMeld(m.id, selection) : undefined}
                      active={canLayOff}
                      swap={swapMelds.includes(m)}
                    />
                  </DropZone>
                ))}
              </div>
            ))}
          </div>
        )}
        {/* An overlay, not a new line: the layout must not move under the finger mid-drag. */}
        {dragging && (
          <p className="pointer-events-none absolute inset-x-2 bottom-1 rounded bg-black/60 px-2 py-0.5 text-[11px] text-amber-200">
            {sq.game.dropOnTableHint}
          </p>
        )}
      </DropZone>

      {/* Opening staging (only before opening) */}
      {!opened && stagedValid.length > 0 && (
        <section className="panel flex flex-col gap-2 p-2">
          <div className="flex items-center justify-between px-1 text-sm">
            <span className="font-semibold">{sq.game.staged}</span>
            <span className={stagedTotal >= game.threshold ? "text-emerald-300 font-bold" : "text-white/70"}>
              {sq.game.stagedTotal(stagedTotal, game.threshold)}
            </span>
          </div>
          <div className="flex flex-wrap gap-1">
            {stagedValid.map((m, i) => {
              const r = resolveMeld(m, DEFAULT_CONFIG);
              return r ? (
                <MeldView
                  key={i}
                  meld={{ id: `s${i}`, owner: userId, ...(r.kind === "run" ? { kind: "run", suit: r.suit } : { kind: "set", rank: r.rank }), cards: r.cards }}
                  onClick={() => setStaged((s) => s.filter((_, j) => j !== i))}
                />
              ) : null;
            })}
          </div>
          <div className="flex flex-wrap gap-2">
            {canTakeAndOpen && (
              <button className="btn-primary" disabled={busy} onClick={() => void act({ type: "TAKE_DISCARD_AND_OPEN", melds: stagedValid }, clearAll)}>
                {sq.game.takeAndOpen}
              </button>
            )}
            {canOpen && (
              <button className="btn-primary" disabled={busy} onClick={() => void act({ type: "OPEN", melds: stagedValid }, clearAll)}>
                {sq.game.open} ({stagedTotal})
              </button>
            )}
            <button className="btn-secondary" onClick={() => setStaged([])}>
              {sq.game.clearStaged}
            </button>
          </div>
        </section>
      )}

      {/* Action bar */}
      <section className="flex flex-wrap items-center justify-center gap-2 px-1">
        <span className="rounded-full bg-black/30 px-3 py-1 text-sm">
          {selection.length >= 3
            ? preview
              ? preview.kind === "run"
                ? sq.game.selectionRun(selectionPoints)
                : sq.game.selectionSet(selectionPoints)
              : sq.game.selectionInvalid
            : sq.game.selected(selection.length, selectionPoints)}
        </span>
        {!opened && preview && (
          <button
            className="btn-secondary"
            onClick={() => {
              setStaged([...stagedValid, selection]);
              setSelected([]);
            }}
          >
            {sq.game.stageMeld}
          </button>
        )}
        {canMeld && (
          <button className="btn-primary" disabled={busy} onClick={() => void act({ type: "MELD", melds: [selection] }, () => setSelected([]))}>
            {sq.game.meld}
          </button>
        )}
        {swapMelds.map((m) => (
          <button key={m.id} className="btn-primary" disabled={busy} onClick={() => swapJoker(m.id, selection[0])}>
            {swapMelds.length > 1 ? sq.game.swapJokerFrom(ownerName(m.owner)) : sq.game.swapJoker}
          </button>
        ))}
        {canDiscard && (
          <button className="btn-danger" disabled={busy} onClick={() => void act({ type: "DISCARD", cardId: selection[0] }, () => setSelected([]))}>
            {sq.game.discardBtn}
          </button>
        )}
        {selection.length > 0 && (
          <button className="btn-secondary" onClick={() => setSelected([])}>
            {sq.game.clearSelection}
          </button>
        )}
      </section>

      {/* My hand */}
      <DropZone id={DROP_HAND} quiet className="panel sticky bottom-0 z-20 mt-auto bg-[#0b3d2a]/95 p-2 pb-3">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2 px-1">
          <span className="text-sm font-semibold">
            {sq.game.hand} · {cards.length}
            <span className={`ml-2 text-xs ${opened ? "text-emerald-300" : "text-white/60"}`}>
              {opened ? `${sq.game.opened} (${me?.openingValue})` : sq.game.notOpened}
            </span>
          </span>
          <div className="flex gap-1">
            {selection.length > 0 && (
              <>
                <button className="btn-secondary px-2.5 py-1 text-xs" aria-label={sq.game.moveLeft} title={sq.game.moveLeft} onClick={() => moveSelection(-1)}>
                  ◀
                </button>
                <button className="btn-secondary px-2.5 py-1 text-xs" aria-label={sq.game.moveRight} title={sq.game.moveRight} onClick={() => moveSelection(1)}>
                  ▶
                </button>
              </>
            )}
            <button className="btn-secondary px-2 py-1 text-xs" onClick={() => setOrder(sortCards(cards, "suit"))}>
              {sq.game.sortSuit}
            </button>
            <button className="btn-secondary px-2 py-1 text-xs" onClick={() => setOrder(sortCards(cards, "rank"))}>
              {sq.game.sortRank}
            </button>
          </div>
        </div>
        <Hand
          order={order}
          ignoreClick={() => justDragged.current}
          selected={selection}
          onToggle={toggle}
          drawnCardId={hand?.drawnCardId ?? null}
          hidden={stagedCards}
          virtualCard={virtualCard}
        />
      </DropZone>

      <ul className="flex flex-col gap-0.5 px-2 text-xs text-white/70 sm:hidden">
        {log.slice(-2).map((l, i) => (
          <li key={`${i}-${l}`}>{l}</li>
        ))}
      </ul>

      {error && (
        <div className="fixed inset-x-0 top-3 z-50 mx-auto w-fit max-w-[90vw] rounded-xl bg-red-600 px-4 py-2 font-semibold shadow-xl" role="alert">
          {error}
        </div>
      )}

      {choice && (
        <Modal title={sq.game.swapOrAddTitle} onClose={() => setChoice(null)}>
          <div className="flex flex-col gap-2 sm:flex-row">
            <button className="btn-primary flex-1" disabled={busy} onClick={() => swapJoker(choice.meldId, choice.cardId)}>
              {sq.game.swapJoker}
            </button>
            <button
              className="btn-secondary flex-1"
              disabled={busy}
              onClick={() => {
                const { meldId, cardId } = choice;
                setChoice(null);
                void act({ type: "LAY_OFF", meldId, cards: [cardId] }, () => setSelected([]));
              }}
            >
              {sq.game.addToMeld}
            </button>
          </div>
        </Modal>
      )}

      {showScores && (
        <Modal title={sq.game.scoreboard} onClose={() => setShowScores(false)}>
          <ScoreTable players={game.players} results={game.results} />
        </Modal>
      )}

      {game.status === "round_over" && game.results.length > 0 && (
        <RoundEndModal
          result={game.results[game.results.length - 1]}
          players={game.players}
          results={game.results}
          nextRoundAt={game.nextRoundAt}
          isHost={game.hostId === userId}
          busy={busy}
          onNext={() => void act({ type: "NEXT_ROUND" }, clearAll)}
        />
      )}
    </main>
    </DndContext>
  );
}
