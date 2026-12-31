// Beside the address while an agent has the tab, or waits for the person:
// who, with what it did behind its name, and Take over or Resume. In the
// toolbar, whose height never changes, so nothing here moves the page.
import { relativeTime, Tooltip, useNow, usePopover } from "@matter/ui";
import { useRef, useState } from "react";
import type { TabView } from "../src/view.js";
import { drivingLine, waitsThere } from "./format.js";
import { AgentMark, Icon } from "./icons.js";
import type { View } from "./LocalView.js";
import { Hung } from "./over.js";

interface Chip {
  tab: TabView;
  /** What is drawn is the person's own view, never the tab itself. */
  view?: View | undefined;
  /** Too little room for its name: its mark alone. */
  narrow?: boolean;
  onTakeOver(): void;
  onResume(): void;
}

export function AgentChip(props: Chip) {
  const line = drivingLine(props.tab, props.view?.agents ? props.view.on : undefined);
  return line ? <Working {...props} line={line} /> : null;
}

function Working({
  tab,
  view,
  narrow,
  line,
  onTakeOver,
  onResume,
}: Chip & { line: NonNullable<ReturnType<typeof drivingLine>> }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const agent = line.tone === "agent";
  usePopover(
    [panel, anchor],
    open,
    () => setOpen(false),
    () => {
      setOpen(false);
      button.current?.focus();
    },
  );
  return (
    <section
      className={`browser-popover-anchor browser-agent-chip ${line.tone}`}
      aria-label="Agent in this tab"
      ref={anchor}
      onBlur={({ relatedTarget: to }) => {
        // A press in a page takes the focus to nothing Matter's page knows. So
        // does the agent's own click, which leaves its log open to watch.
        const left = to
          ? !anchor.current?.contains(to) && !panel.current?.contains(to)
          : !agent || view !== undefined;
        if (left) setOpen(false);
      }}
    >
      <Tooltip label={line.text}>
        <button
          type="button"
          ref={button}
          className="browser-agent-who"
          aria-expanded={open}
          aria-label={`${line.text}. Show what it did`}
          onClick={() => setOpen((was) => !was)}
        >
          {agent ? (
            <AgentMark label="" live={tab.agentAt === "acting"} />
          ) : (
            <Icon name="hand" size={14} />
          )}
          {!narrow && <span className="browser-agent-chip-name">{line.who}</span>}
        </button>
      </Tooltip>
      <button
        type="button"
        className="browser-agent-action primary"
        onClick={agent ? onTakeOver : onResume}
      >
        {agent ? "Take over" : "Resume"}
      </button>
      {open && (
        <Hung anchor={anchor} span="end">
          <div
            ref={panel}
            className="browser-popover browser-agent-did"
            role="dialog"
            aria-label="What the agent did"
            tabIndex={-1}
          >
            <p>{line.text}</p>
            <AgentLog log={tab.log} />
          </div>
        </Hung>
      )}
    </section>
  );
}

/** Mounted only while the log shows, so `useNow()` doesn't tick while it doesn't. */
export function AgentLog({ log }: { log: TabView["log"] }) {
  const now = useNow();
  return (
    <ol className="browser-agent-log">
      {[...log].reverse().map((entry) => (
        <li key={`${entry.at}-${entry.text}`}>
          <span>{entry.text}</span>
          <time dateTime={new Date(entry.at).toISOString()}>{relativeTime(entry.at, now)}</time>
        </li>
      ))}
    </ol>
  );
}

/** What a view's person would look to the tab itself for: what it waits on
 * there, and where it has gone since; else, of an agent's, that neither moves
 * the other. Nothing of it is drawn over the view. */
export function ViewLines({ tab, view }: { tab: TabView; view: View }) {
  const waits = waitsThere(tab, view);
  const { moved } = view;
  return (
    <>
      {waits && (
        <p className="browser-view-line" role="status">
          {waits}
        </p>
      )}
      {moved && (
        <p className="browser-view-line">
          {view.agents ? "The agent's tab" : `The tab on ${view.on}`} is at {moved.to}.
          <button type="button" className="browser-agent-action" onClick={moved.go}>
            Go there
          </button>
        </p>
      )}
      {!waits && !moved && view.agents && (
        <p className="browser-view-line">
          This view and the agent's tab on {view.on} don't move each other.
        </p>
      )}
    </>
  );
}
