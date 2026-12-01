// Record, Inspect and Add notes: buttons on the toolbar, or rows of More
// where the toolbar is too narrow for them beside a readable address.
import { useHere } from "@matter/sdk/window";
import { Button, type MenuAction, Tooltip } from "@matter/ui";
import { type RefObject, useLayoutEffect, useState } from "react";
import type { TabView } from "../src/view.js";
import { Icon } from "./icons.js";
import { RecordControl } from "./Recording.js";

/** The toolbar's width below which its address would have under about 200 px
 * beside every button (eight of 30 px, the address's margins, the padding),
 * as beside Matter's window: there the three tools are rows of More. */
export const NARROW_TOOLBAR = 490;

/** Whether `ref`'s box is narrower than `below`, kept as it is resized. */
export function useNarrow(ref: RefObject<HTMLElement | null>, below: number) {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = () => setNarrow(box.getBoundingClientRect().width < below);
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(box);
    return () => resized.disconnect();
  }, [ref, below]);
  return narrow;
}

export interface Tools {
  tab: TabView | undefined;
  annotating: boolean;
  busy: { record?: boolean; inspect?: boolean };
  on: { record(): void; stop(): void; inspect(): void; annotate(): void };
}

/** The three as buttons; narrow, only a recording's clock and Stop stay. */
export function PageTools({ tab, narrow, annotating, busy, on }: Tools & { narrow: boolean }) {
  // They need the page in sight, which shows only at Browser's computer.
  if (!useHere()) return null;
  const record = (!narrow || tab?.recording) && (
    <RecordControl tab={tab} busy={!!busy.record} onRecord={on.record} onStop={on.stop} />
  );
  if (narrow) return record;
  return (
    <>
      {record}
      <Tooltip label={tab?.inspector ? "Close the inspector" : "Inspect the page"}>
        <Button
          type="button"
          className="browser-tool-active"
          aria-label="Inspect the page"
          title={tab?.inspector ? "Close the inspector" : "Inspect the page"}
          variant="ghost"
          active={!!tab?.inspector}
          aria-pressed={!!tab?.inspector}
          disabled={!tab?.handle || busy.inspect}
          onClick={on.inspect}
          icon={<Icon name="inspect" size={17} />}
        />
      </Tooltip>
      <Tooltip
        label={annotating ? "Stop adding notes" : "Click or drag on the page and write a note"}
      >
        <Button
          type="button"
          className="browser-tool-active"
          aria-label="Add notes"
          title={annotating ? "Stop adding notes" : "Click or drag on the page and write a note"}
          variant="ghost"
          active={annotating}
          aria-pressed={annotating}
          disabled={!tab?.handle}
          onClick={on.annotate}
          icon={<Icon name="annotate" size={17} />}
        />
      </Tooltip>
    </>
  );
}

/** The three as rows of More, for a narrow toolbar. */
export function pageToolRows({ tab, annotating, busy, on }: Tools): MenuAction[] {
  return [
    ...(tab?.recording
      ? []
      : [{ label: "Record the page", onSelect: on.record, disabled: !tab?.handle || busy.record }]),
    {
      label: tab?.inspector ? "Close inspector" : "Inspect page",
      onSelect: on.inspect,
      disabled: !tab?.handle || busy.inspect,
    },
    {
      label: annotating ? "Stop adding notes" : "Add notes",
      onSelect: on.annotate,
      disabled: !tab?.handle,
    },
  ];
}
