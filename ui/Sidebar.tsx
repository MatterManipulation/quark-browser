// Every open tab, by profile, with a search that narrows them as the person
// types. While the sidebar is out the tabs live here alone; put away, they
// go across the top. With Browser on more than one computer, each computer's
// tabs are a block under its name, as last read and quiet while it is away:
// they open, and take no act.
import type { Everywhere, QuarkClient } from "@matter/sdk/window";
import {
  OnEach,
  useCall,
  useComputer,
  useEverywhere,
  useNavigate,
  useUnreached,
} from "@matter/sdk/window";
import {
  Button,
  type MenuGroups,
  ProblemNotice,
  SearchField,
  Tooltip,
  useSidebar,
  WindowActions,
  WindowDock,
} from "@matter/ui";
import { type ReactNode, useState } from "react";
import { tabSite, titleOf } from "../src/addresses.js";
import { byProfile, type Profile, sentence } from "../src/model.js";
import { browserService } from "../src/service.js";
import type { BrowserView, TabView } from "../src/view.js";
import { profileTone } from "./format.js";
import { AgentMark, Favicon, Icon } from "./icons.js";
import { NewTab } from "./NewTab.js";
import { useNewTabField } from "./NewTabField.js";
import { PhoneRow } from "./PhoneRow.js";
import { RecordingMark } from "./Recording.js";
import { TabActions } from "./TabActions.js";
import type { views } from "./views.js";

interface Group {
  key: string;
  name: string;
  tone: ReturnType<typeof profileTone>;
  tabs: TabView[];
}

export function groupsOf(
  tabs: readonly TabView[],
  profiles: readonly Profile[],
  query: string,
): Group[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = tabs.filter((tab) => {
    const haystack = `${tab.title} ${tab.url}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
  return byProfile(shown, profiles).map((group) => ({
    key: group.profile,
    name: group.name,
    tone: profileTone(profiles, group.profile),
    tabs: group.tabs,
  }));
}

/** What the list is on a phone beside its tabs: its "…", and what opens an address there. */
interface OnPhone {
  client: Pick<QuarkClient, "openExternal" | "openSettings">;
  /** A window on the tabs' computer draws pages. */
  drawn: boolean;
  /** Why a tab didn't open or close. */
  problem: { message: string } | undefined;
  onHistory(): void;
  onNewIn(profile: string): void;
}

export function Sidebar({
  tabs,
  profiles,
  front,
  onPick,
  onClose,
  onNew,
  phone,
}: {
  tabs: readonly TabView[];
  profiles: readonly Profile[];
  front: string | undefined;
  onPick(id: string): void;
  onClose(id: string): void;
  onNew(): void;
  phone?: OnPhone;
}) {
  const [query, setQuery] = useState("");
  // A pick puts a drawer lying over the page away, the focus going on to it.
  const { picked } = useSidebar();
  const { hold } = useNewTabField();
  const everywhere = useEverywhere(browserService.view);
  const unreached = useUnreached();
  const isAway = ({ on }: { on: string }) => unreached.some((each) => each.on === on);
  const create = () => {
    // Held for the new tab, the focus isn't for the page before it.
    const held = hold();
    onNew();
    if (!held) picked();
  };
  const own = (away: boolean) => (
    <Tabs
      tabs={tabs}
      profiles={profiles}
      front={front}
      query={query}
      away={away}
      phone={phone}
      onPick={onPick}
      onClose={onClose}
    />
  );
  // Escape empties it first, as the kit's search does.
  const search = (
    <SearchField
      variant="quiet"
      className="browser-sidebar-search"
      label="Search tabs"
      value={query}
      onValue={setQuery}
    />
  );
  // On a phone a computer with no tab open isn't listed.
  const listed = phone ? everywhere.filter(hasTabs) : everywhere;
  return (
    <nav
      className="browser-sidebar"
      aria-label="Tabs by profile"
      data-phone={phone ? "" : undefined}
    >
      {phone ? (
        <PhoneBar phone={phone} profiles={profiles} onNew={onNew} search={search} />
      ) : (
        <div className="browser-sidebar-head">
          {search}
          <NewTab onNew={create} />
        </div>
      )}
      {listed.every((computer) => computer.own) ? (
        own(false)
      ) : (
        <OnEach
          of={listed.map(started)}
          beside={(computer) =>
            !isAway(computer) && <NewTabOn name={computer.name} {...(computer.own && { create })} />
          }
        >
          {(computer) =>
            computer.own ? (
              own(isAway(computer))
            ) : (
              <TabsThere
                view={computer.value as BrowserView}
                query={query}
                away={isAway(computer)}
                phone={phone}
              />
            )
          }
        </OnEach>
      )}
    </nav>
  );
}

const hasTabs = ({ read }: Everywhere<BrowserView>) =>
  read.state !== "ready" || !read.value.ready || read.value.tabs.length > 0;

/** The list's bar and its "…" on a phone: the search, New tab, and what is now and then. */
function PhoneBar({
  phone,
  profiles,
  onNew,
  search,
}: {
  phone: OnPhone;
  profiles: readonly Profile[];
  onNew(): void;
  search: ReactNode;
}) {
  const computer = useComputer();
  const named = profiles.filter((profile) => !profile.default);
  const more: MenuGroups = [
    named.map(({ id, name }) => ({
      label: `New tab in ${name}`,
      icon: "add" as const,
      onSelect: () => phone.onNewIn(id),
    })),
    [
      {
        label: "Show history",
        icon: "history",
        onSelect: phone.onHistory,
      },
      {
        label: "Browser settings",
        icon: "settings",
        onSelect: () => phone.client.openSettings("browser"),
      },
    ],
  ];
  return (
    <>
      <WindowActions more={more} />
      <ProblemNotice className="browser-phone-said" problem={phone.problem} />
      <WindowDock
        label="Tabs"
        lead={{
          label: "New tab",
          icon: "add",
          disabled: computer?.reached === false && `${computer.name} can't be reached now`,
          onSelect: onNew,
        }}
      >
        {search}
      </WindowDock>
    </>
  );
}

/** A computer whose Browser hasn't its tabs yet reads as being read, so
 * OnEach says it waits. */
function started(computer: Everywhere<BrowserView>): Everywhere<BrowserView> {
  const { read } = computer;
  return read.state === "ready" && !read.value.ready
    ? { ...computer, read: { state: "reading" } }
    : computer;
}

/** A computer's heading's New tab, on it: the window's own computer's is the
 * window's (`create`); another's opens there asking for one, as the palette's
 * does. */
function NewTabOn({ name, create }: { name: string; create?: () => void }) {
  const navigate = useNavigate<typeof views>();
  const { picked } = useSidebar();
  const { hold } = useNewTabField();
  const there = () => {
    hold();
    navigate("browse", { new: true });
    picked();
  };
  return (
    <Tooltip label={`New tab on ${name}`}>
      <Button
        type="button"
        size="xs"
        onClick={create ?? there}
        icon={<Icon name="plus" size={12} />}
      />
    </Tooltip>
  );
}

/** Another computer's tabs: a press opens one there, through the kit, and
 * its close acts there. */
function TabsThere({
  view,
  query,
  away,
  phone,
}: {
  view: BrowserView;
  query: string;
  away: boolean;
  phone: OnPhone | undefined;
}) {
  const navigate = useNavigate<typeof views>();
  const closing = useCall(browserService.close);
  return (
    <>
      <ProblemNotice problem={closing.problem} />
      <Tabs
        tabs={view.tabs}
        profiles={view.profiles}
        front={undefined}
        query={query}
        away={away}
        phone={phone && { ...phone, drawn: view.windows > 0 }}
        onPick={(id) => navigate("browse", { tab: id })}
        onClose={(id) => void closing.run({ id })}
      />
    </>
  );
}

/** One computer's tabs, by profile. */
function Tabs({
  tabs,
  profiles,
  front,
  query,
  away,
  phone,
  onPick,
  onClose,
}: {
  tabs: readonly TabView[];
  profiles: readonly Profile[];
  front: string | undefined;
  query: string;
  /** Its computer isn't reached: these are its last read, quiet, and only
   * open, and a search doesn't look among them. */
  away: boolean;
  phone: OnPhone | undefined;
  onPick(id: string): void;
  onClose(id: string): void;
}) {
  const { picked } = useSidebar();
  const groups = groupsOf(tabs, profiles, query);
  if (away && (groups.length === 0 || query.trim())) return null;
  return (
    <>
      {groups.length === 0 && (
        <p className="browser-sidebar-empty">{query ? "No tab matches." : "No tabs open."}</p>
      )}
      {groups.map((group) => (
        <section
          key={group.key}
          className="browser-sidebar-group"
          data-hue={group.tone.kind === "named" ? group.tone.hue : undefined}
          aria-label={group.name}
        >
          {/* With one profile there is nothing to tell apart: no heading. On a
           * phone those with no tab here don't count. */}
          {(phone ? groups : profiles).length > 1 && (
            <h3>
              <span className="browser-profile-dot" />
              {group.name}
            </h3>
          )}
          <ul>
            {group.tabs.map((tab) => {
              if (phone)
                return (
                  <PhoneRow
                    key={tab.id}
                    tab={tab}
                    front={tab.id === front}
                    drawn={phone.drawn}
                    away={away}
                    client={phone.client}
                    onPick={() => {
                      onPick(tab.id);
                      picked();
                    }}
                    onClose={() => onClose(tab.id)}
                  />
                );
              const title = titleOf(tab.title, tab.url);
              // A title that is the address already says its site.
              const site = title.startsWith(tabSite(tab.url)) ? "" : tabSite(tab.url);
              return (
                <TabActions key={tab.id} tab={tab} close={away ? undefined : () => onClose(tab.id)}>
                  {(target) => (
                    <li
                      {...target}
                      data-away={away || undefined}
                      className={`${tab.id === front ? "front" : ""}${tab.driver.kind === "agent" ? " agent" : ""}`}
                    >
                      <button
                        type="button"
                        className="browser-sidebar-tab"
                        aria-current={tab.id === front ? "page" : undefined}
                        title={tab.url}
                        onClick={() => {
                          onPick(tab.id);
                          picked();
                        }}
                      >
                        {tab.driver.kind === "agent" ? (
                          <AgentMark
                            label={`${tab.driver.agent.name} is working here`}
                            live={!away && tab.agentAt === "acting"}
                          />
                        ) : (
                          <Favicon src={tab.icon} />
                        )}
                        {tab.driver.kind === "agent" ? (
                          <span className="browser-agent-label">
                            <span className="browser-sidebar-title">{title}</span>
                            <span className="browser-agent-name">
                              {sentence(tab.driver.agent.name)}
                            </span>
                          </span>
                        ) : (
                          <>
                            <span className="browser-sidebar-title">{title}</span>
                            {site && <span className="browser-sidebar-site">{site}</span>}
                          </>
                        )}
                        {tab.recording && <RecordingMark />}
                      </button>
                      {!away && (
                        <Tooltip label="Close tab">
                          <Button
                            type="button"
                            className="browser-sidebar-close"
                            size="xs"
                            aria-label={`Close ${title}`}
                            onClick={() => onClose(tab.id)}
                            icon={<Icon name="close" size={12} />}
                          />
                        </Tooltip>
                      )}
                    </li>
                  )}
                </TabActions>
              );
            })}
          </ul>
        </section>
      ))}
    </>
  );
}
