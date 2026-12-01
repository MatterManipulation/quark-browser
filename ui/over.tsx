// What hangs from Browser's toolbar over the page: suggestions, the downloads
// list and the custom page-size form. A page is above everything else its window draws, so
// these are drawn in the page's own layer (a child of its surface, or of the
// stage when no page shows here), in a box measured from the control they
// hang from.
import {
  type CSSProperties,
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useLayoutEffect,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { AS_LAID_OUT, type Drawn } from "../src/drawn.js";

/** The layer over the page in this window, once the stage has drawn it. */
export const OverPageContext = createContext<HTMLElement | null>(null);

/** How the page in front is drawn here (`src/drawn.ts`), for what is drawn
 * over it: notes, their pins, the agent's pointer. */
export const DrawnContext = createContext<Drawn>(AS_LAID_OUT);

/** Where a box hung under `anchor` goes in `over`, at the anchor's bottom
 * edge and never above the layer's own top, which is where Matter cuts what
 * is drawn over a page: across the anchor's width, or, for what is wider
 * than its anchor and ends at its right edge (`"end"`), from the layer's
 * left edge to there, so a narrow window cuts none of it. Matter cuts what is
 * drawn over a page to the page's box: the box is kept inside the layer. */
export function hungBox(anchor: DOMRect, over: DOMRect, span: "across" | "end" = "across") {
  const top = Math.max(anchor.bottom - over.top, 0);
  // Inside the layer, which a page laid out at a size of its own makes
  // narrower than the stage: what hangs from beyond it stays at its edge.
  const within = (x: number) => Math.min(Math.max(x, 0), over.width);
  if (span === "end") return { left: 0, width: within(anchor.right - over.left), top };
  const left = within(anchor.left - over.left);
  return { left, width: Math.min(anchor.width, over.width - left), top };
}

/** Draws `children` over the page, hung under `anchor`: positioned as if
 * they were drawn beside it (`top: 100%`, `left` and `right` of its width). */
export function Hung({
  anchor,
  span = "across",
  children,
}: {
  anchor: RefObject<HTMLElement | null>;
  /** `"end"`: wider than its anchor, ending at the anchor's right edge. */
  span?: "across" | "end";
  children: ReactNode;
}) {
  const over = useContext(OverPageContext);
  const [box, setBox] = useState<ReturnType<typeof hungBox> & { room: number }>();
  useLayoutEffect(() => {
    const from = anchor.current;
    if (!over || !from) return;
    const measure = () => {
      const layer = over.getBoundingClientRect();
      const hung = hungBox(from.getBoundingClientRect(), layer, span);
      // What hangs is cut at the layer's bottom: a list taller than the
      // room left scrolls inside it (`--browser-hung-room`).
      setBox({ ...hung, room: layer.height - hung.top });
    };
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(over);
    resized.observe(from);
    return () => resized.disconnect();
  }, [anchor, over, span]);
  if (!over || !box) return null;
  return createPortal(
    <div
      className="browser-hung"
      style={
        {
          left: box.left,
          width: box.width,
          top: box.top,
          "--browser-hung-room": `${box.room}px`,
        } as CSSProperties
      }
    >
      {children}
    </div>,
    over,
  );
}
