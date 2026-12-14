// Under the address bar while an agent works in the tab, or waits for the
// person: who, what it did last, its log folded away, and Take over or
// Resume.
import { relativeTime, useNow } from "@matter/ui";
import { useState } from "react";
import type { TabView } from "../src/view.js";
import { agentsElsewhere, drivingLine, waitsThere } from "./format.js";
import { AgentMark, Icon } from "./icons.js";
import type { View } from "./LocalView.js";

export function AgentBar({
  tab,
  view,
  onTakeOver,
  onResume,
}: {
  tab: TabView;
  /** What is drawn is the person's own view, never the tab itself. */
  view?: View | undefined;
  onTakeOver(): void;
  onResume(): void;
}) {
  const [open, setOpen] = useState(false);
  const line = drivingLine(tab, view?.agents ? view.on : undefined);
  const beside = view && (
    <ViewLines tab={tab} view={view} bar={line !== undefined} onTakeOver={onTakeOver} />
  );
  if (!line) return beside ?? null;
  const last = tab.log.at(-1);
  const bar = (
    <section className={`browser-agentbar ${line.tone}`} aria-label="Agent in this tab">
      <div className="browser-agentbar-row">
        {line.tone === "agent" ? <AgentMark size={14} label="" /> : <Icon name="hand" size={15} />}
        <span className="browser-agentbar-who">{line.text}</span>
        {last && (
          <button
            type="button"
            className="browser-agentbar-last"
            aria-expanded={open}
            aria-label={open ? "Hide what the agent did" : "Show what the agent did"}
            onClick={() => setOpen((was) => !was)}
          >
            <span className="browser-agentbar-text">{last.text}</span>
            <Icon name={open ? "up" : "down"} size={14} />
          </button>
        )}
        <span className="browser-agentbar-space" />
        {line.tone === "agent" ? (
          <button type="button" className="browser-agentbar-action" onClick={onTakeOver}>
            Take over
          </button>
        ) : (
          <button type="button" className="browser-agentbar-action primary" onClick={onResume}>
            <Icon name="play" size={13} />
            Resume
          </button>
        )}
      </div>
      {open && <AgentLog log={tab.log} />}
    </section>
  );
  return (
    <>
      {bar}
      {beside}
    </>
  );
}

/** Mounted only while the log is expanded so `useNow()` doesn't tick while collapsed. */
function AgentLog({ log }: { log: TabView["log"] }) {
  const now = useNow();
  return (
    <ol className="browser-agentbar-log">
      {log
        .slice(0, -1)
        .reverse()
        .map((entry) => (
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
function ViewLines({
  tab,
  view,
  bar,
  onTakeOver,
}: {
  tab: TabView;
  view: View;
  /** The agent's bar is over it, with Take over. */
  bar: boolean;
  onTakeOver(): void;
}) {
  const waits = waitsThere(tab, view);
  const { moved } = view;
  return (
    <>
      {waits && (
        <p className="browser-agentbar apart" role="status">
          {waits}
          {!bar && tab.driver.kind === "agent" && (
            <button type="button" className="browser-agentbar-action" onClick={onTakeOver}>
              Take over
            </button>
          )}
        </p>
      )}
      {moved && (
        <p className="browser-agentbar apart">
          {view.agents ? "The agent's tab" : `The tab on ${view.on}`} is at {moved.to}.
          <button type="button" className="browser-agentbar-action" onClick={moved.go}>
            Go there
          </button>
        </p>
      )}
      {!bar && !waits && !moved && view.agents && (
        <p className="browser-agentbar apart">
          This view and the agent's tab on {view.on} don't move each other.
        </p>
      )}
    </>
  );
}

/** Over the stage while an agent works in a tab that isn't the one in front:
 * who, where and what it did last, and Show, which brings that tab here. */
export function AgentsElsewhere({
  tabs,
  front,
  onShow,
}: {
  tabs: readonly TabView[];
  front: string | undefined;
  onShow(tab: string): void;
}) {
  const away = agentsElsewhere(tabs, front);
  if (!away) return null;
  const acting = tabs.some((tab) => tab.id !== front && tab.agentAt === "acting");
  return (
    <section className="browser-agentbar elsewhere" aria-label="Agent at work in another tab">
      <div className="browser-agentbar-row">
        <AgentMark size={14} label="" live={acting} />
        <span className="browser-agentbar-who">
          {away.last ? `${away.text} · ${away.last}` : away.text}
        </span>
        <span className="browser-agentbar-space" />
        <button type="button" className="browser-agentbar-action" onClick={() => onShow(away.tab)}>
          Go to tab
        </button>
      </div>
    </section>
  );
}
