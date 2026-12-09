"use client";
import { closestCenter, pointerWithin, useDroppable, type CollisionDetection } from "@dnd-kit/core";
import { rectSortingStrategy, SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { CardId } from "@/lib/engine";
import { sq } from "@/lib/i18n/sq";
import { PlayingCard } from "./Card";

interface Props {
  order: CardId[];
  selected: CardId[];
  onToggle: (id: CardId) => void;
  drawnCardId: CardId | null;
  /** Hidden cards (already staged into the opening). */
  hidden: Set<CardId>;
  /** The discard-pile card being considered for an opening (not yet taken). */
  virtualCard: CardId | null;
  /** True right after a drag, when the browser's trailing click must not toggle a card. */
  ignoreClick: () => boolean;
}

function SortableCard({ id, selected, highlight, onToggle }: { id: CardId; selected: boolean; highlight: boolean; onToggle: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        zIndex: isDragging ? 50 : undefined,
        // The finger belongs to the card, not to page scrolling: taps select, moves drag.
        touchAction: "none",
        WebkitTouchCallout: "none",
        WebkitTapHighlightColor: "transparent",
      }}
      className="-ml-3 sm:-ml-4"
      {...attributes}
      {...listeners}
    >
      <PlayingCard id={id} size="lg" selected={selected} highlight={highlight} onClick={onToggle} />
    </div>
  );
}

/** Move the selected cards one place left (-1) or right (+1), keeping their relative order. */
export function shiftSelected(order: CardId[], selected: ReadonlySet<CardId>, dir: -1 | 1): CardId[] {
  const out = [...order];
  const idx = out.map((_, i) => i);
  for (const i of dir === -1 ? idx : idx.reverse()) {
    const j = i + dir;
    if (selected.has(out[i]) && j >= 0 && j < out.length && !selected.has(out[j])) [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Where a dragged hand card was dropped: another card in the hand, the pile, a meld or the table. */
export type DropTarget = { kind: "card"; id: CardId } | { kind: "discard" } | { kind: "meld"; meldId: string } | { kind: "table" };

export const DROP_DISCARD = "drop:discard";
export const DROP_TABLE = "drop:table";
export const DROP_MELD = "drop:meld:";
/** The hand itself: it stays on top of the page (sticky), so a finger over it always means "reorder". */
export const DROP_HAND = "drop:hand";

export function dropTarget(overId: string | number | undefined | null): DropTarget | null {
  if (overId == null) return null;
  const id = String(overId);
  if (id === DROP_DISCARD) return { kind: "discard" };
  if (id === DROP_TABLE) return { kind: "table" };
  if (id.startsWith(DROP_MELD)) return { kind: "meld", meldId: id.slice(DROP_MELD.length) };
  return { kind: "card", id };
}

/**
 * Over the hand, the card is reordered next to the nearest card. The hand is pinned
 * to the bottom of the screen over the table, so it must win over the zones under it.
 * Elsewhere, drop zones (meld, pile, table) win when the pointer is inside them,
 * the most specific first.
 */
export const handCollision: CollisionDetection = (args) => {
  const isZone = (id: string | number) => String(id).startsWith("drop:");
  const reorder = () => closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((c) => !isZone(c.id)) });
  const hits = pointerWithin(args).filter((c) => isZone(c.id));
  if (hits.some((c) => c.id === DROP_HAND)) return reorder();
  const rank = (id: string | number) => (String(id).startsWith(DROP_MELD) ? 0 : String(id) === DROP_DISCARD ? 1 : 2);
  const zones = hits.sort((a, b) => rank(a.id) - rank(b.id));
  return zones.length ? zones : reorder();
};

/** The cards are dragged inside the table's DndContext, so they can be dropped on the pile or a meld. */
export function Hand({ order, selected, onToggle, drawnCardId, hidden, virtualCard, ignoreClick }: Props) {
  const visible = order.filter((id) => !hidden.has(id));

  function toggle(id: CardId) {
    // Ignore the click some browsers fire right after a drag ends.
    if (ignoreClick()) return;
    onToggle(id);
  }

  return (
    <SortableContext items={visible} strategy={rectSortingStrategy}>
      <div className="flex flex-wrap justify-center gap-y-3 pl-3 pt-3 sm:pl-4" aria-label={sq.game.hand}>
        {visible.map((id) => (
          <SortableCard key={id} id={id} selected={selected.includes(id)} highlight={id === drawnCardId} onToggle={() => toggle(id)} />
        ))}
        {virtualCard && !hidden.has(virtualCard) && (
          <div className="-ml-3 flex flex-col items-center sm:-ml-4">
            <PlayingCard id={virtualCard} size="lg" selected={selected.includes(virtualCard)} highlight onClick={() => onToggle(virtualCard)} className="opacity-90" />
            <span className="mt-1 rounded bg-sky-500 px-1 text-[10px] font-bold">{sq.game.discardInHand}</span>
          </div>
        )}
      </div>
    </SortableContext>
  );
}

/** A place on the table a hand card can be dropped on; glows while a card is over it. */
export function DropZone({
  id,
  disabled,
  quiet,
  className = "",
  children,
}: {
  id: string;
  disabled?: boolean;
  /** No glow while a card is over it (the hand: reordering already shows where the card goes). */
  quiet?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id, disabled });
  return (
    <div ref={setNodeRef} className={`${className} rounded-xl transition ${isOver && !quiet ? "bg-amber-300/25 ring-2 ring-amber-300" : ""}`}>
      {children}
    </div>
  );
}
