// A tab in a phone's list: the page's icon, its title, and under it its
// address, or who works in it, or that it waits for the person. A finger held
// on it opens what can be done to it, as the rows of its own page do.
import type { QuarkClient } from "@matter/sdk/window";
import { ActionMenu, ProblemNotice, useActionMenu } from "@matter/ui";
import { shownAddress, titleOf } from "../src/addresses.js";
import { describedTab } from "../src/described.js";
import type { TabView } from "../src/view.js";
import { AgentMark, Favicon } from "./icons.js";
import { RecordingMark } from "./Recording.js";
import { useTabActs } from "./tab-acts.js";

export function PhoneRow({
  tab,
  front,
  away,
  client,
  onPick,
  onClose,
}: {
  tab: TabView;
  front: boolean;
  /** Its computer isn't reached: it opens as last read, and takes no act. */
  away: boolean;
  client: Pick<QuarkClient, "openExternal">;
  onPick(): void;
  onClose(): void;
}) {
  const menu = useActionMenu({ disabled: away });
  const { acts, problem } = useTabActs(client);
  const title = titleOf(tab.title, tab.url);
  const { host, rest } = shownAddress(tab.url);
  const address = tab.url === "about:blank" || title === `${host}${rest}` ? "" : `${host}${rest}`;
  const agent = tab.driver.kind === "agent";
  // A dialog on a tab an agent drives is the agent's to answer.
  const { dialog: _agents, ...without } = tab;
  const { status, needsYou } = describedTab(agent ? without : tab);
  const line = needsYou || agent ? status : address;
  return (
    <li {...menu.target} data-away={away || undefined}>
      <button
        type="button"
        className="browser-phone-row"
        aria-current={front ? "page" : undefined}
        onClick={onPick}
      >
        <Favicon src={tab.icon} />
        <span className="browser-phone-words">
          <span className="browser-phone-name">{title}</span>
          {line && (
            <span className="browser-phone-line" data-needs={needsYou}>
              {line}
            </span>
          )}
        </span>
        {tab.recording && <RecordingMark />}
        {agent && !needsYou && (
          <AgentMark size={16} label="" live={!away && tab.agentAt === "acting"} />
        )}
      </button>
      <ProblemNotice className="browser-phone-said" problem={problem} />
      <ActionMenu
        menu={menu}
        label={`Options for ${title}`}
        name={title}
        detail={address}
        groups={[
          acts(tab),
          [{ label: "Close tab", icon: "close", danger: true, onSelect: onClose }],
        ]}
      />
    </li>
  );
}
