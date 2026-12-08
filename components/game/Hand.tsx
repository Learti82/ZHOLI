"use client";
import { useRef } from "react";
import {
  closestCenter,
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { arrayMove, rectSortingStrategy, SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { CardId } from "@/lib/engine";
import { sq } from "@/lib/i18n/sq";
import { PlayingCard } from "./Card";

interface Props {
  order: CardId[];
  onReorder: (next: CardId[]) => void;
  selected: CardId[];
  onToggle: (id: CardId) => void;
  drawnCardId: CardId | null;
  /** Hidden cards (already staged into the opening). */
  hidden: Set<CardId>;
  /** The discard-pile card being considered for an opening (not yet taken). */
  virtualCard: CardId | null;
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

export function Hand({ order, onReorder, selected, onToggle, drawnCardId, hidden, virtualCard }: Props) {
  // A drag starts only once the pointer has moved; a tap of any length selects the card.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));
  const visible = order.filter((id) => !hidden.has(id));
  const justDragged = useRef(false);

  function toggle(id: CardId) {
    // Ignore the click some browsers fire right after a drag ends.
    if (justDragged.current) return;
    onToggle(id);
  }

  function dragFinished() {
    justDragged.current = true;
    setTimeout(() => (justDragged.current = false), 250);
  }

  function onDragEnd(e: DragEndEvent) {
    dragFinished();
    if (!e.over || e.active.id === e.over.id) return;
    const from = order.indexOf(String(e.active.id));
    const to = order.indexOf(String(e.over.id));
    if (from >= 0 && to >= 0) onReorder(arrayMove(order, from, to));
  }

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd} onDragCancel={dragFinished}>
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
    </DndContext>
  );
}
