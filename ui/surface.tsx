// A place for a tab's page: Matter's own surface for the page's handle. Matter
// keeps the one live page and draws it over the place that asked last; a
// place the page left says where it shows, in Matter's words. While an agent
// drives, Browser covers the page: Matter's cover takes the person's pointer,
// wheel or key as their own input, which takes the page over at once, and
// Browser draws the agent's ring around the page and its pointer where it
// last acted, out of the way of the person's input. Everything Browser draws
// over a page is this surface's children, as the page is above the rest of
// its window. This module is the one place the window meets it.
import { WebSurface, type WebSurfaceRef } from "@matter/sdk/window";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { type Drawn, inSurface } from "../src/drawn.js";
import { sentence } from "../src/model.js";
import type { TabView } from "../src/view.js";

export function PageSurface({
  tab,
  title,
  focus,
  outOfSight,
  drawn,
  onHere,
  children,
}: {
  tab: TabView;
  /** How the page is drawn in this place (`src/drawn.ts`). */
  drawn: Drawn;
  title: string;
  /** Each new number asks the page to take the person's keys, once it shows here. */
  focus: number;
  /** Kept drawn here without being shown: a tab an agent works in behind the one in front. */
  outOfSight?: boolean;
  /** Whether the tab's page shows in this place now, said by its handle. */
  onHere?: (handle: string, here: boolean) => void;
  /** What Browser draws over the page while it shows here. */
  children?: ReactNode;
}) {
  const agent = tab.driver.kind === "agent" ? tab.driver.agent : undefined;
  // Where the agent last acted, where the page draws it.
  const pointer = tab.pointer && inSurface(tab.pointer, drawn);
  const page = useRef<WebSurfaceRef>(null);
  const [here, setHere] = useState(false);
  useEffect(() => {
    if (focus && here) page.current?.focus();
  }, [focus, here]);
  const handle = tab.handle as string;
  const tell = useEffectEvent((shown: boolean) => {
    onHere?.(handle, shown);
  });
  useEffect(() => {
    tell(here);
    // Its place gone, the page shows here no more.
    return () => tell(false);
  }, [here]);
  return (
    <WebSurface
      handle={handle}
      label={title}
      className="browser-surface"
      onShown={setHere}
      ref={page}
      {...(outOfSight ? { outOfSight: true } : {})}
      {...(agent
        ? {
            cover: {
              label: `${sentence(agent.name)} is working here: click or type to take over`,
            },
          }
        : {})}
    >
      {agent && (
        <div className="browser-driving" aria-hidden="true">
          {pointer && (
            <span
              className="browser-driving-pointer"
              style={{ "--x": `${pointer.x}px`, "--y": `${pointer.y}px` } as CSSProperties}
            />
          )}
        </div>
      )}
      {children}
    </WebSurface>
  );
}
