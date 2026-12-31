// Over a tab's page on a phone while an agent has the tab, or waits for the
// person: who, what it did last with the rest folded under it, and Take over
// or Resume. At the desk this is beside the address (`AgentChip`).
import { useState } from "react";
import type { TabView } from "../src/view.js";
import { AgentLog } from "./AgentChip.js";
import { drivingLine } from "./format.js";
import { AgentMark, Icon } from "./icons.js";

export function PhoneAgent({
  tab,
  onTakeOver,
  onResume,
}: {
  tab: TabView;
  onTakeOver(): void;
  onResume(): void;
}) {
  const [open, setOpen] = useState(false);
  const line = drivingLine(tab);
  if (!line) return null;
  const agent = line.tone === "agent";
  const last = tab.log.at(-1);
  return (
    <section className={`browser-phone-agent ${line.tone}`} aria-label="Agent in this tab">
      <div className="browser-phone-agent-row">
        {agent ? (
          <AgentMark size={20} label="" live={tab.agentAt === "acting"} />
        ) : (
          <Icon name="hand" size={20} />
        )}
        <span className="browser-phone-agent-who">{line.text}</span>
        {last && (
          <button
            type="button"
            className="browser-phone-agent-last"
            aria-expanded={open}
            aria-label={open ? "Hide what the agent did" : "Show what the agent did"}
            onClick={() => setOpen((was) => !was)}
          >
            <span>{last.text}</span>
            <Icon name={open ? "up" : "down"} size={14} />
          </button>
        )}
        <button
          type="button"
          className={`browser-agent-action${agent ? "" : " primary"}`}
          onClick={agent ? onTakeOver : onResume}
        >
          {agent ? "Take over" : "Resume"}
        </button>
      </div>
      {open && <AgentLog log={tab.log.slice(0, -1)} />}
    </section>
  );
}
