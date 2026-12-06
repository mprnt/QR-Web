'use client';

import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';

interface Item {
  id: string;
}

interface HandleProps {
  onPointerDown: (e: PointerEvent<HTMLButtonElement>) => void;
  onPointerMove: (e: PointerEvent<HTMLButtonElement>) => void;
  onPointerUp: (e: PointerEvent<HTMLButtonElement>) => void;
  onPointerCancel: (e: PointerEvent<HTMLButtonElement>) => void;
  onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => void;
}

interface Props<T extends Item> {
  items: T[];
  /** Called once, when a drag is released in a new place, with the ids in their new order. */
  onReorder: (ids: string[]) => void;
  renderItem: (item: T, index: number, handle: HandleProps, state: { dragging: boolean }) => ReactNode;
}

interface Drag {
  id: string;
  from: number;
  to: number;
  startY: number;
  dy: number;
  /** Distance between two rows, top to top, measured when the drag starts. */
  step: number;
}

/** The list with the moved item taken out and put back in at `to`. */
function moved(ids: string[], from: number, to: number): string[] {
  const next = [...ids];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/**
 * A list you reorder by dragging its handle. Pointer events are used, so a finger and a
 * mouse both work. The other rows slide out of the way while the dragged row follows the
 * pointer, and the new order is sent once, on release.
 */
export function SortableList<T extends Item>({ items, onReorder, renderItem }: Props<T>) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());

  const stepBetweenRows = (index: number): number => {
    const first = items[0] && rowRefs.current.get(items[0].id);
    const second = items[1] && rowRefs.current.get(items[1].id);
    if (first && second) return second.getBoundingClientRect().top - first.getBoundingClientRect().top;
    const only = items[index] && rowRefs.current.get(items[index].id);
    return only ? only.getBoundingClientRect().height + 12 : 80;
  };

  // The live drag is also kept in a ref, so release can read it without a state updater.
  const dragRef = useRef<Drag | null>(null);
  const update = (next: Drag | null) => {
    dragRef.current = next;
    setDrag(next);
  };

  const start = (e: PointerEvent<HTMLButtonElement>, index: number) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    update({ id: items[index].id, from: index, to: index, startY: e.clientY, dy: 0, step: stepBetweenRows(index) });
  };

  const move = (e: PointerEvent<HTMLButtonElement>) => {
    const current = dragRef.current;
    if (!current) return;
    const dy = e.clientY - current.startY;
    const offset = current.step > 0 ? Math.round(dy / current.step) : 0;
    const to = Math.min(items.length - 1, Math.max(0, current.from + offset));
    if (to === current.to && dy === current.dy) return;
    update({ ...current, dy, to });
  };

  const release = () => {
    const current = dragRef.current;
    update(null);
    if (current && current.to !== current.from) {
      onReorder(moved(items.map((i) => i.id), current.from, current.to));
    }
  };

  const nudge = (index: number, direction: -1 | 1) => {
    const to = index + direction;
    if (to < 0 || to >= items.length) return;
    onReorder(moved(items.map((i) => i.id), index, to));
  };

  return (
    <ol className="relative space-y-3">
      {items.map((item, index) => {
        const isDragging = drag?.id === item.id;
        let shift = 0;
        if (drag && !isDragging) {
          if (drag.from < drag.to && index > drag.from && index <= drag.to) shift = -drag.step;
          if (drag.from > drag.to && index >= drag.to && index < drag.from) shift = drag.step;
        }

        const handle: HandleProps = {
          onPointerDown: (e) => start(e, index),
          onPointerMove: move,
          onPointerUp: release,
          onPointerCancel: release,
          onKeyDown: (e) => {
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              nudge(index, -1);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              nudge(index, 1);
            }
          },
        };

        return (
          <li
            key={item.id}
            ref={(el) => {
              if (el) rowRefs.current.set(item.id, el);
              else rowRefs.current.delete(item.id);
            }}
            style={{
              transform: isDragging ? `translateY(${drag!.dy}px) scale(1.02)` : `translateY(${shift}px)`,
              transition: isDragging ? 'none' : 'transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)',
              zIndex: isDragging ? 20 : 1,
              position: 'relative',
            }}
            className={isDragging ? 'drop-shadow-xl' : ''}
          >
            {renderItem(item, index, handle, { dragging: isDragging })}
          </li>
        );
      })}
    </ol>
  );
}
