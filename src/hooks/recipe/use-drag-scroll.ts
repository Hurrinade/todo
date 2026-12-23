import { useRef } from "react";

// Smaller mouse movements still count as a click.
const DRAG_THRESHOLD_PX = 5;

/**
 * Scrolls a sideways list by dragging it with the mouse. Spread the result on
 * the scrolling element. Touch and pen keep the browser's own scrolling, and
 * letting go after a drag doesn't click what is under the pointer.
 */
export function useDragScroll<TElement extends HTMLElement>() {
  const dragRef = useRef<{
    startX: number;
    startScrollLeft: number;
    isPressed: boolean;
    hasMoved: boolean;
  } | null>(null);

  const release = () => {
    // `hasMoved` stays for the click that follows.
    if (dragRef.current) {
      dragRef.current.isPressed = false;
    }
  };

  return {
    onPointerDown: (event) => {
      dragRef.current =
        event.pointerType === "mouse" && event.button === 0
          ? {
              startX: event.clientX,
              startScrollLeft: event.currentTarget.scrollLeft,
              isPressed: true,
              hasMoved: false,
            }
          : null;
    },
    onPointerMove: (event) => {
      const drag = dragRef.current;

      if (!drag?.isPressed) {
        return;
      }

      const distance = event.clientX - drag.startX;

      if (!drag.hasMoved) {
        if (Math.abs(distance) < DRAG_THRESHOLD_PX) {
          return;
        }

        drag.hasMoved = true;
        // Keeps the drag going when the mouse leaves the list.
        event.currentTarget.setPointerCapture(event.pointerId);
      }

      event.currentTarget.scrollLeft = drag.startScrollLeft - distance;
    },
    onPointerUp: release,
    onPointerCancel: release,
    onClickCapture: (event) => {
      // Keyboard clicks have no detail and are never part of a drag.
      if (dragRef.current?.hasMoved && event.detail > 0) {
        event.preventDefault();
        event.stopPropagation();
      }

      dragRef.current = null;
    },
    // Stops the browser from dragging a copy of the photo instead.
    onDragStart: (event) => {
      event.preventDefault();
    },
  } satisfies React.DOMAttributes<TElement>;
}
