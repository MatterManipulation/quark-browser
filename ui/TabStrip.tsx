// The tabs across the top: each its page's icon and title, its profile's
// colour, an agent's mark while one works there; dragged to reorder.
import { Button, Tooltip } from "@matter/ui";
import { useEffect, useRef, useState } from "react";
import { titleOf } from "../src/addresses.js";
import { type Profile, sentence } from "../src/model.js";
import type { TabView } from "../src/view.js";
import { profileTone } from "./format.js";
import { AgentMark, Favicon, Icon } from "./icons.js";
import { NewTab } from "./NewTab.js";
import { RecordingMark } from "./Recording.js";
import { TabActions } from "./TabActions.js";

export function TabStrip({
  tabs,
  profiles,
  front,
  onPick,
  onClose,
  onMove,
  onNew,
}: {
  tabs: readonly TabView[];
  profiles: readonly Profile[];
  front: string | undefined;
  onPick(id: string): void;
  onClose(id: string): void;
  onMove(id: string, before: string | undefined): void;
  onNew(): void;
}) {
  const [dragged, setDragged] = useState<string | undefined>();
  const [over, setOver] = useState<string | undefined>();
  const strip = useRef<HTMLDivElement>(null);

  // The tab in front stays in sight, however many there are.
  useEffect(() => {
    strip.current
      ?.querySelector(".browser-tab.front")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [front, tabs.length]);

  const drop = (target: string | undefined) => {
    if (dragged && dragged !== target) onMove(dragged, target);
    setDragged(undefined);
    setOver(undefined);
  };

  return (
    <div className="browser-tabbar">
      <div
        ref={strip}
        role="tablist"
        aria-label="Tabs"
        className="browser-tabs"
        onWheel={(event) => {
          if (Math.abs(event.deltaY) > Math.abs(event.deltaX))
            event.currentTarget.scrollLeft += event.deltaY;
        }}
        onDragOver={(event) => {
          if (dragged) event.preventDefault();
        }}
        onDrop={(event) => {
          event.preventDefault();
          drop(over);
        }}
      >
        {tabs.map((tab) => {
          const title = titleOf(tab.title, tab.url);
          const tone = profileTone(profiles, tab.profile);
          const agent = tab.driver.kind === "agent" ? tab.driver.agent.name : undefined;
          const waiting = tab.driver.kind === "person" && !!tab.driver.from;
          return (
            <TabActions key={tab.id} tab={tab} close={() => onClose(tab.id)}>
              {(target) => (
                <div
                  {...target}
                  className={`browser-tab${tab.id === front ? " front" : ""}${over === tab.id && dragged !== tab.id ? " over" : ""}${agent ? " agent" : ""}`}
                  data-hue={tone.kind === "named" ? tone.hue : undefined}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab.id === front}
                    className="browser-tab-pick"
                    title={`${title}\n${tab.url}`}
                    draggable
                    onDragStart={(event) => {
                      setDragged(tab.id);
                      event.dataTransfer.effectAllowed = "move";
                    }}
                    onDragOver={(event) => {
                      if (!dragged) return;
                      event.preventDefault();
                      event.stopPropagation();
                      setOver(tab.id);
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      drop(tab.id);
                    }}
                    onDragEnd={() => {
                      setDragged(undefined);
                      setOver(undefined);
                    }}
                    onClick={() => onPick(tab.id)}
                    onAuxClick={(event) => {
                      if (event.button === 1) onClose(tab.id);
                    }}
                  >
                    {agent ? (
                      <AgentMark
                        label={`${agent} is working here`}
                        live={tab.agentAt === "acting"}
                      />
                    ) : tab.state.state === "loading" ? (
                      <span className="browser-tab-spinner" role="img" aria-label="Loading" />
                    ) : (
                      <Favicon src={tab.icon} />
                    )}
                    {agent ? (
                      <span className="browser-agent-label">
                        <span className="browser-tab-title">{title}</span>
                        <span className="browser-agent-name">{sentence(agent)}</span>
                      </span>
                    ) : (
                      <span className="browser-tab-title">{title}</span>
                    )}
                    {tab.recording && <RecordingMark />}
                    {waiting && (
                      <span
                        className="browser-tab-waiting"
                        role="img"
                        aria-label="Paused until you press Resume"
                        title="Paused until you press Resume"
                      />
                    )}
                    {tab.notes.length > 0 && (
                      <span
                        className="browser-tab-notes"
                        title={`${tab.notes.length} notes to send`}
                      >
                        {tab.notes.length}
                      </span>
                    )}
                  </button>
                  <Tooltip label="Close tab">
                    <Button
                      type="button"
                      className="browser-tab-close"
                      size="xs"
                      aria-label={`Close ${title}`}
                      onClick={() => onClose(tab.id)}
                      icon={<Icon name="close" size={12} />}
                    />
                  </Tooltip>
                </div>
              )}
            </TabActions>
          );
        })}
      </div>
      <NewTab className="browser-tabbar-new" onNew={onNew} />
    </div>
  );
}
