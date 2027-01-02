// A tab's page on a phone, where the live page can't be shown: where it is
// open, its picture as its computer draws it now, and what can be done from
// here. Who works in it, what it waits on and the person's notes are answered
// here too; the bar at the foot is its address.
import { type QuarkClient, useCall, useComputer, useRead, useSetting } from "@matter/sdk/window";
import {
  Button,
  Icon,
  type MenuGroups,
  ModalBackdrop,
  ModalPanel,
  ProblemNotice,
  TextField,
  useWindowInSight,
  WindowActions,
  WindowDock,
} from "@matter/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { siteName, siteOf, titleOf } from "../src/addresses.js";
import { browserService, settings } from "../src/service.js";
import type { BrowserView, TabView } from "../src/view.js";
import { AddressBar } from "./AddressBar.js";
import { errorPage, waitsThere } from "./format.js";
import { Favicon } from "./icons.js";
import { useNewTabField } from "./NewTabField.js";
import { OverPageContext } from "./over.js";
import { PhoneAgent } from "./PhoneAgent.js";
import { pageLines } from "./PhoneRow.js";
import { SiteMark } from "./SiteMark.js";
import { type TabAct, useTabActs } from "./tab-acts.js";
import "./phone.css";

export function PhoneTab({
  view,
  tab,
  client,
  problem,
  notes,
  onOpen,
  onShow,
  onClose,
  onHistory,
}: {
  view: BrowserView;
  /** The tab picked; none once the last one closed. */
  tab: TabView | undefined;
  client: Pick<QuarkClient, "openExternal" | "openSettings">;
  /** What failed of what the window itself asked for. */
  problem: { message: string } | undefined;
  /** The tab's notes, as the window hands them on. */
  notes: ReactNode;
  /** Opens a new tab: at what was typed, where there is no tab to go by. */
  onOpen(to: { text: string } | { url: string }): void;
  onShow(id: string): void;
  onClose(id: string): void;
  onHistory(): void;
}) {
  const where = useComputer()?.name ?? "its computer";
  const [search] = useSetting(settings.search);
  const going = useCall(browserService.go);
  const typing = useCall(browserService.goTyped);
  const moving = useCall(browserService.history);
  const controlling = useCall(browserService.control);
  const elsewhere = useCall(browserService.passkeyElsewhere);
  const { acts, problem: acting } = useTabActs(client);
  const [over, setOver] = useState<HTMLElement | null>(null);
  // A new tab is for an address: its page opens in the bar.
  const blank = tab?.url === "about:blank";
  const inSight = useWindowInSight();
  const { typed } = useNewTabField();
  const recent = useRead(
    browserService.pages,
    tab && blank ? { profile: tab.profile, query: "" } : undefined,
  );
  // Its computer draws the page, out of sight there, while this shows it.
  const watching = useRead(
    browserService.watch,
    tab && !blank && inSight ? { id: tab.id } : undefined,
  );
  const profile = view.profiles.find((each) => each.id === tab?.profile);
  const failure = [going, typing, moving, controlling, elsewhere].find(
    (call) => call.problem && call.problem.code !== "WEB_LOAD_FAILED",
  )?.problem;
  const go = (to: { text: string } | { url: string }) => {
    if (!tab) return onOpen(to);
    void ("text" in to
      ? typing.run({ id: tab.id, text: to.text, press: true })
      : going.run({ id: tab.id, url: to.url, press: true }));
  };
  const move = (way: "back" | "forward") =>
    tab && void moving.run({ id: tab.id, go: way, press: true });
  const more: MenuGroups = [
    [
      ...(tab?.back
        ? [{ label: "Go back a page", icon: "arrowLeft" as const, onSelect: () => move("back") }]
        : []),
      ...(tab?.forward
        ? [
            {
              label: "Go forward a page",
              icon: "arrowRight" as const,
              onSelect: () => move("forward"),
            },
          ]
        : []),
    ],
    [
      { label: "Show history", icon: "history", onSelect: onHistory },
      {
        label: "Browser settings",
        icon: "settings",
        onSelect: () => client.openSettings("browser"),
      },
    ],
  ];
  return (
    <div className="browser-phone">
      <WindowActions more={more} />
      <div className="browser-phone-page">
        <ProblemNotice className="browser-phone-said" problem={problem ?? failure ?? acting} />
        {!tab ? (
          <p className="browser-phone-said">No tabs open.</p>
        ) : (
          <>
            <PhoneAgent
              key={`agent ${tab.id}`}
              tab={tab}
              onTakeOver={() => void controlling.run({ id: tab.id, change: "take" })}
              onResume={() => void controlling.run({ id: tab.id, change: "resume" })}
            />
            {blank ? (
              <Recent
                pages={recent.kind === "ready" ? recent.value.pages.slice(0, 8) : []}
                onOpen={(url) => go({ url })}
              />
            ) : (
              <>
                <Waits
                  tab={tab}
                  on={where}
                  onElsewhere={() => void elsewhere.run({ id: tab.id, press: true })}
                />
                <p className="browser-phone-said">
                  {standing(tab, where, {
                    drawn: view.windows > 0,
                    profile: profile && !profile.default ? profile.name : undefined,
                  })}
                </p>
                <Picture
                  // The notes beside it are keyed by the tab alone.
                  key={`picture ${tab.id}`}
                  tab={tab}
                  where={where}
                  closed={view.windows === 0}
                  drawn={watching.kind === "ready" && watching.value}
                />
                <Acts
                  acts={[
                    ...acts(tab, view.windows > 0),
                    { label: "Close tab", icon: "close", onSelect: () => onClose(tab.id) },
                  ]}
                />
                {notes}
              </>
            )}
            <Asked key={tab.id} tab={tab} />
          </>
        )}
      </div>
      <div className="browser-over" ref={setOver} />
      <WindowDock label="Address">
        <OverPageContext.Provider value={over}>
          <AddressBar
            url={blank || !tab ? "" : (tab.loadFailed?.url ?? tab.url)}
            engine={search}
            key={tab?.id}
            focusRequest={blank && inSight ? 1 : 0}
            typed={typed}
            profile={(tab ? profile : view.profiles.find((each) => each.default))?.id}
            fills
            onGo={go}
            onSwitch={onShow}
          />
        </OverPageContext.Provider>
      </WindowDock>
    </div>
  );
}

/** A new tab's page: the profile's last pages, as the list's rows. */
function Recent({
  pages,
  onOpen,
}: {
  pages: readonly { url: string; title: string }[];
  onOpen(url: string): void;
}) {
  if (!pages.length) return null;
  return (
    <nav aria-label="Recent pages">
      <h2 className="browser-phone-heading">Recent</h2>
      <ul className="browser-phone-acts">
        {pages.map((page) => {
          const { title, address } = pageLines(page);
          return (
            <li key={page.url}>
              <button type="button" className="browser-phone-row" onClick={() => onOpen(page.url)}>
                <Favicon src={undefined} />
                <span className="browser-phone-words">
                  <span className="browser-phone-name">{title}</span>
                  {address && <span className="browser-phone-line">{address}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Whether its page is there to look at: one that loaded, or that goes on
 * loading what its content doesn't need, as many never end. */
const isThere = (tab: TabView) => tab.state.state === "ready" || tab.usable === true;

/** Where the tab's page is, or why it isn't: a page loads only while one of
 * Browser's windows on its computer is there to draw it (`drawn`). */
export function standing(
  tab: TabView,
  where: string,
  { drawn, profile }: { drawn: boolean; profile?: string | undefined },
): string {
  if (tab.loadFailed) {
    const { title, detail, offline } = errorPage(tab.loadFailed);
    if (offline) return `${where} is offline.`;
    return detail ? `${title}. ${detail}` : `${title}.`;
  }
  if (tab.state.state === "failed")
    return tab.state.problem.code === "PAGE_GONE"
      ? "This page crashed."
      : tab.state.problem.message;
  if (!isThere(tab))
    return drawn ? `Loading on ${where}.` : `Loads once Browser is open on ${where}.`;
  return `Open in Matter on ${where}${profile ? `, in ${profile}` : ""}.`;
}

/** While an agent's steps or new pages keep coming, a tab is pictured no more often. */
const PICTURE_PACE_MS = 3_000;

/** The page as its computer draws it now, taken again as the page moves on or
 * an agent acts in it, and once after the last of its steps. With none of
 * Browser's windows open there it is the last one taken here, or its site's
 * mark, which says so where the page is open but Matter can't picture it:
 * Browser's window there is put away, or `closed` while the page stays awake,
 * as one that plays sound does. */
function Picture({
  tab,
  where,
  closed,
  drawn: placed,
}: {
  tab: TabView;
  where: string;
  closed: boolean;
  drawn: boolean;
}) {
  const open = !tab.loadFailed && isThere(tab);
  const drawn = placed && open;
  // What the picture was asked for: it may come once the page moved on.
  const [of, setOf] = useState<{ now: string; visit: number }>();
  const picture = useRead(browserService.picture, drawn && of ? { id: tab.id } : undefined);
  const { again } = picture;
  // An app's page moves on without a visit, and names what it shows a moment
  // after; one pictured as it loads has the rest once it loaded.
  const now = [tab.visit, tab.url, tab.title, tab.usable, tab.log.at(-1)?.at].join("\n");
  const asked = useRef(0);
  // Asked again, one on its way would begin anew: it comes first.
  const coming = picture.kind === "loading";
  useEffect(() => {
    // One not drawn, as while it loads, is read anew once it is, at the same pace.
    if (!drawn) return setOf(undefined);
    if (of?.now === now || coming) return;
    const take = () => {
      asked.current = Date.now();
      setOf({ now, visit: tab.visit });
      if (of) again();
    };
    const wait = asked.current + PICTURE_PACE_MS - Date.now();
    if (wait <= 0) return take();
    const due = setTimeout(take, wait);
    return () => clearTimeout(due);
  }, [drawn, of, now, tab.visit, coming, again]);
  const [last, setLast] = useState<{ png: string; visit: number }>();
  const taken = picture.kind === "ready" ? picture.value.png : undefined;
  if (of && taken && taken !== last?.png) setLast({ png: taken, visit: of.visit });
  // With no window to draw it, none is asked for, so none fails.
  const undrawn = closed && open && !drawn;
  if (undrawn && last && last.visit !== tab.visit) setLast(undefined);
  // Another page's picture stays only while this one's is on its way.
  if (!last || (last.visit !== tab.visit && picture.kind === "failed")) {
    // A page's own dialog holds it too, and is asked here itself.
    const untaken = picture.kind === "failed" && !tab.dialog ? picture.problem.code : undefined;
    const away = undrawn || untaken === "WEB_FAILED";
    return (
      <div className="browser-phone-unpictured">
        <SiteMark tab={tab} />
        {away ? (
          <p>Browser isn't on screen on {where}.</p>
        ) : (
          untaken && <p>Its picture couldn't be taken.</p>
        )}
      </div>
    );
  }
  return (
    <img
      className="browser-phone-picture"
      src={`data:image/png;base64,${last.png}`}
      alt={titleOf(tab.title, tab.url)}
    />
  );
}

/** What the page waits on the person for, and can't be answered here. */
function Waits({ tab, on, onElsewhere }: { tab: TabView; on: string; onElsewhere(): void }) {
  const { dialog: _here, ...rest } = tab;
  const waits = waitsThere(rest, { on, agents: tab.owner.kind === "agent" });
  if (!waits) return null;
  return (
    <div className="browser-phone-waits" role="status">
      <p>{waits}</p>
      {!tab.permission && tab.passkey && (
        <Button size="sm" onClick={onElsewhere}>
          Use another way
        </Button>
      )}
    </div>
  );
}

function Acts({ acts }: { acts: readonly TabAct[] }) {
  // A press says it was done where nothing else would.
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const over = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(over);
  }, [copied]);
  return (
    <ul className="browser-phone-acts">
      {acts.map(({ label, icon, detail, disabled, onSelect }) => {
        const why = typeof disabled === "string" ? disabled : undefined;
        const copies = icon === "copy";
        return (
          <li key={label}>
            <button
              type="button"
              className="browser-phone-row"
              disabled={!!disabled}
              onClick={() => {
                onSelect();
                if (copies) setCopied(true);
              }}
            >
              <Icon name={copies && copied ? "check" : icon} className="browser-icon-20" />
              <span className="browser-phone-words">
                <span className="browser-phone-name">{copies && copied ? "Copied" : label}</span>
                {(why ?? detail) && <span className="browser-phone-line">{why ?? detail}</span>}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
const COPIED_MS = 1500;

/** A page's alert, confirm or prompt, answered from here: it is the page's at
 * its computer, named by its site. On a tab an agent drives it is the agent's. */
export function Asked({ tab }: { tab: TabView }) {
  const answering = useCall(browserService.answerDialog);
  const dialog = tab.driver.kind === "agent" ? undefined : tab.dialog;
  const [typed, setTyped] = useState<string>();
  // Each dialog starts empty: what was typed in one is never the next one's.
  const asks = dialog && [tab.visit, dialog.kind, dialog.message, dialog.defaultText].join("\n");
  const [of, setOf] = useState(asks);
  if (of !== asks) {
    setOf(asks);
    setTyped(undefined);
  }
  if (!dialog) return null;
  const site = siteOf(tab.url);
  const says = `${site ? siteName(site) : "This page"} says`;
  const leave = dialog.kind === "beforeunload";
  const text = typed ?? dialog.defaultText ?? "";
  const answer = (accept: boolean) =>
    void answering
      .run({
        id: tab.id,
        accept,
        ...(accept && dialog.kind === "prompt" ? { text } : {}),
        press: true,
      })
      // A page may ask the same again before this one is seen to go.
      .then(({ ok }) => ok && setTyped(undefined));
  return (
    <ModalBackdrop onClose={() => answer(false)}>
      <ModalPanel
        as="form"
        width="narrow"
        className="browser-phone-asked"
        aria-label={says}
        onSubmit={(event) => {
          event.preventDefault();
          answer(true);
        }}
      >
        <h2>{says}</h2>
        <p>{leave ? "Leave this page? Changes you made may not be saved." : dialog.message}</p>
        {dialog.kind === "prompt" && (
          <TextField
            aria-label="Your answer"
            value={text}
            onChange={(event) => setTyped(event.target.value)}
          />
        )}
        <ProblemNotice problem={answering.problem} />
        <footer>
          {dialog.kind !== "alert" && (
            <Button onClick={() => answer(false)}>{leave ? "Stay" : "Cancel"}</Button>
          )}
          <Button type="submit" variant="primary" busy={answering.busy}>
            {leave ? "Leave" : "OK"}
          </Button>
        </footer>
      </ModalPanel>
    </ModalBackdrop>
  );
}
