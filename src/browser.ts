// Browser itself: its profiles, tabs and their pages, downloads and notes,
// over its pages (`pages/`), which say who drives each and what the person
// allowed. What Browser keeps is three things: its stored files, the tabs as
// they are now (one immutable value), and what follows from both, which is
// computed, never kept: the tabs saved for a restart, and what windows draw.
import { randomBytes, randomUUID } from "node:crypto";
import {
  Agents as MatterAgents,
  Quark,
  type QuarkState,
  Settings,
  State,
} from "@matter/sdk/backend";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { merge } from "./changes.js";
import { logged } from "./failures.js";
import { Grants } from "./grants.js";
import { History } from "./history.js";
import { agentOwnerId, type Choices, type Profile, type SavedTab, TITLE_MAX } from "./model.js";
import { OwnCards } from "./own-cards.js";
import type { PageEvent } from "./pages/model.js";
import { Pages } from "./pages/pages.js";
import { browserService, browserStorage, settings } from "./service.js";
import { during, remember } from "./tabs/agents.js";
import { type Core, logLine, need, tabs, until } from "./tabs/core.js";
import { makeDownloads } from "./tabs/downloads.js";
import { arrived, handleFor, sleep, wake } from "./tabs/life.js";
import { makeNotes } from "./tabs/notes.js";
import { picture, savePicture } from "./tabs/pictures.js";
import { makeRecordings } from "./tabs/recordings.js";

type Recordings = ReturnType<typeof makeRecordings>;

import {
  handleOf,
  pageOf,
  type Tab,
  type TabsState,
  tabOf,
  tabView,
  viewOf,
} from "./tabs/state.js";
import { makeTabs } from "./tabs/tabs.js";
import { makeWindows } from "./tabs/windows.js";
import type { BrowserView } from "./view.js";

/** The tabs a restart brings back, asleep: a new, empty one isn't kept. */
const savedOf = (state: TabsState): SavedTab[] =>
  state.tabs.flatMap((tab) =>
    tab.url === "about:blank"
      ? []
      : [
          {
            id: tab.id,
            profile: tab.profile,
            url: tab.url,
            title: tab.title.slice(0, TITLE_MAX),
            owner: tab.owner,
            ...(cutOffIfStopped(state, tab) ? { recording: true as const } : {}),
          },
        ],
  );

/** Whether the tab's recording would be cut off if Browser stopped now, so
 * the restart says so: it goes, Matter quit it, or it ended with its page
 * while the page went to no other document (Matter closing the page as it
 * quits, heard in whichever order). Kept whatever Browser hears on its way
 * down; Stop, a new recording or closing the tab clear it. */
const cutOffIfStopped = (state: TabsState, tab: Tab) => {
  const going = state.recordings.get(tab.id);
  if (!going) return false;
  if (!going.ended || going.ended === "quit") return true;
  return going.ended === "page-ended" && going.visit === tab.visit;
};

/** The tabs whose page recorded as Matter quit: each says so once shown,
 * with nothing kept (Matter discards an untaken recording as it quits). */
const cutOff = (saved: readonly SavedTab[], ended: Scope.Closeable) =>
  new Map(
    saved.flatMap((tab) =>
      tab.recording
        ? [[tab.id, { by: { kind: "person" as const }, scope: ended, ended: "quit" as const }]]
        : [],
    ),
  );

const restored = (saved: readonly SavedTab[], profiles: readonly Profile[]): Tab[] =>
  saved
    .filter((tab) => profiles.some((profile) => profile.id === tab.profile))
    .map((tab) => ({
      id: tab.id,
      profile: tab.profile,
      owner: tab.owner,
      url: tab.url,
      title: tab.title,
      page: { state: "asleep" },
      visit: 0,
      shown: 0,
      notes: [],
      log: [],
    }));

/** Matter's rows of Browser's settings, as Browser reads them where it
 * uses them: each is its value now. */
const rowsOf = (matter: typeof Settings.Service) => ({
  search: Settings.get(settings.search).pipe(Effect.provideService(Settings, matter), Effect.orDie),
  askWhereToSave: Settings.get(settings.askWhereToSave).pipe(
    Effect.provideService(Settings, matter),
    Effect.orDie,
  ),
});
export type Rows = ReturnType<typeof rowsOf>;

/** Browser's stored files, each with its first value, loaded concurrently. */
const storedFiles = Effect.suspend(() =>
  Effect.all(
    {
      profiles: State.stored(browserStorage.profiles, {
        file: "profiles.json",
        initial: { profiles: [{ id: randomUUID(), name: "Default", default: true }] },
      }),
      saved: State.stored(browserStorage.tabs, {
        file: "tabs.json",
        initial: { tabs: [] },
      }),
      choices: State.stored(browserStorage.choices, {
        file: "choices.json",
        initial: {},
      }),
      downloads: State.stored(browserStorage.downloads, {
        file: "downloads.json",
        initial: { downloads: [] },
      }),
    },
    { concurrency: 4 },
  ),
);

/** A scope already closed, for a recording that ended before this run. */
const closedScope = Effect.gen(function* () {
  const scope = yield* Scope.make();
  yield* Scope.close(scope, Exit.void);
  return scope;
});

/** Browser's core over its files, its tabs restored from the saved ones. */
const coreOf = (files: Effect.Success<typeof storedFiles>) =>
  Effect.gen(function* () {
    const [{ tabs: savedTabs }, { profiles }, ended] = yield* Effect.all(
      [files.saved.get, files.profiles.get, closedScope],
      { concurrency: 3 },
    );
    const core: Core = {
      state: yield* SubscriptionRef.make<TabsState>({
        tabs: restored(savedTabs, profiles),
        clearing: new Map(),
        closed: [],
        agents: new Map(),
        activity: new Map(),
        watched: [],
        windows: [],
        open: false,
        recordings: cutOff(savedTabs, ended),
        progress: new Map(),
      }),
      scope: yield* Effect.scope,
      lapses: yield* FiberMap.make<string>(),
      pages: yield* Pages,
      history: yield* History,
      agents: yield* MatterAgents,
      profiles: files.profiles,
      saved: files.saved,
      choices: files.choices,
      rows: rowsOf(yield* Settings),
      downloads: files.downloads,
    };
    return core;
  });

const tabOfPage = (core: Core, handle: string) =>
  tabs(core).pipe(Effect.map((all) => all.find((tab) => handleOf(tab) === handle)));

/** What a page asks of Browser's tabs. */
const pageSaid =
  (
    core: Core,
    tabsPart: Effect.Success<ReturnType<typeof makeTabs>>,
    windows: Effect.Success<ReturnType<typeof makeWindows>>,
    downloads: Effect.Success<ReturnType<typeof makeDownloads>>,
    recordings: Recordings,
  ) =>
  (event: PageEvent) =>
    Effect.gen(function* () {
      if (event.type === "download") return yield* downloads.heard(event.download);
      const tab = yield* tabOfPage(core, event.handle);
      if (!tab) return;
      switch (event.type) {
        case "open": {
          // A page's new tab opens beside it, in its profile, held to whom the
          // page was as it asked. What the person's page opens in front comes
          // to the front, as a browser's does; an agent's opens beside its tab.
          const holder = event.from.holder;
          const remembered =
            holder.kind === "agent"
              ? (yield* SubscriptionRef.get(core.state)).agents.get(holder.agent.id)
              : undefined;
          const id = yield* tabsPart.open({
            url: event.url,
            profile: tab.profile,
            owner:
              holder.kind === "agent"
                ? {
                    kind: "agent",
                    agent: {
                      id: remembered ? agentOwnerId(remembered) : holder.agent.id,
                      name: holder.agent.name,
                    },
                  }
                : { kind: "person" },
            opener: tab.id,
            openedBy: event.from,
          });
          if (holder.kind !== "agent" && !event.background) yield* windows.opened(tab.id, id);
          return;
        }
        case "shortcut":
          return yield* windows.pressed(tab.id, event.shortcut);
        case "context-menu":
          return yield* windows.menu(tab.id, event.menu);
        case "closed":
          if (event.reason === "stopping") yield* recordings.cutOffByQuit(tab.id);
          return yield* sleep(core, tab.id);
        case "recording-ended":
          return yield* recordings.ended(event.handle, event.reason);
      }
    }).pipe(
      Effect.catch((failure) =>
        Effect.logWarning("A page's word wasn't taken").pipe(
          Effect.annotateLogs({
            event: event.type,
            problem: logged(failure),
          }),
        ),
      ),
    );

const sameSaved = (a: readonly SavedTab[], b: readonly SavedTab[]) =>
  JSON.stringify(a) === JSON.stringify(b);

/** The tabs saved for a restart follow from the tabs there are: written
 * whenever they differ from what is kept, the first time too. */
const saveTabs = (core: Core) =>
  SubscriptionRef.changes(core.state).pipe(
    Stream.map(savedOf),
    Stream.changesWith((a, b) => sameSaved(a, b)),
    Stream.runForEach((tabs) =>
      core.saved.get.pipe(
        Effect.flatMap((kept) =>
          sameSaved(kept.tabs, tabs) ? Effect.void : core.saved.set({ tabs }),
        ),
        Effect.catch((failure) =>
          Effect.logWarning("Tabs weren't saved").pipe(
            Effect.annotateLogs({ problem: logged(failure) }),
          ),
        ),
      ),
    ),
    Effect.forkScoped,
  );

/** What windows draw follows from the tabs, the stored files and the answers:
 * each view is built from the latest of each, once for each change of one of
 * them, those of a burst too. Windows are sent only what differs from the
 * view before, and nothing where nothing does. */
const publishView = (
  core: Core,
  view: QuarkState<typeof browserService.view>,
  grants: typeof Grants.Service,
) =>
  Effect.gen(function* () {
    const started = randomBytes(4).toString("hex");
    yield* Stream.zipLatestAll(
      SubscriptionRef.changes(core.state),
      core.profiles.changes,
      core.choices.changes,
      core.downloads.changes,
      // The person's answers, counted: a window reads them again as it moves.
      Stream.scan(
        grants.changes,
        () => 0,
        (count) => count + 1,
      ),
    ).pipe(
      Stream.runForEach(([state, { profiles }, choices, { downloads }, answered]) =>
        Clock.currentTimeMillis.pipe(
          Effect.flatMap((now) => {
            const next = viewOf(
              state,
              { profiles, downloads, choices },
              { started, grants: answered, now },
            );
            return Effect.flatMap(view.get, (was) =>
              view.change((draft) => merge<BrowserView>(draft, was, next)),
            );
          }),
        ),
      ),
      Effect.forkScoped,
    );
  });

/** The `Browser` service's members, over its core and its parts. */
const members = (
  core: Core,
  view: QuarkState<typeof browserService.view>,
  tabsPart: Effect.Success<ReturnType<typeof makeTabs>>,
  windows: Effect.Success<ReturnType<typeof makeWindows>>,
  downloads: Effect.Success<ReturnType<typeof makeDownloads>>,
  recordings: Recordings,
) => ({
  view,
  ...tabsPart,
  ...windows,
  notes: makeNotes(core),
  picture: (id: string) => picture(core, id),
  /** A picture of the tab's page, saved where the person chose. */
  savePicture: (id: string, path: string) => savePicture(core, id, path),
  /** Its page's recordings: started, stopped and kept as a download. */
  recordings,
  /** Opens or closes the tab's page's inspector, in the person's own call. */
  inspect: (id: string, open: boolean) =>
    Effect.flatMap(handleFor(core, id), (handle) => core.pages.inspect(handle, open)),
  downloads,
  pages: core.pages,
  /** Matter's rows of Browser's settings, each its value now. */
  rows: core.rows,
  /** The person's choices on Browser's own settings page. */
  choices: core.choices.get,
  /** The person's choices, as they change them there. */
  configure: (change: Partial<Choices>) =>
    core.choices.change((current) => {
      Object.assign(current, change);
    }),
  /** The person's tab at exactly `url` in `profile`, the one shown last of
   * several: what a holder's open with `show: false` answers. Never one an
   * agent drives: a holder would join its work, and a press there take it. */
  personsTabAt: (profile: string, url: string) =>
    Effect.map(
      SubscriptionRef.get(core.state),
      (state) =>
        state.tabs
          .filter(
            (tab) =>
              tab.owner.kind === "person" &&
              tab.profile === profile &&
              tab.url === url &&
              pageOf(tab)?.driver?.kind !== "agent",
          )
          .reduce<Tab | undefined>(
            (last, tab) => (last && last.shown >= tab.shown ? last : tab),
            undefined,
          )?.id,
    ),
  /** Every tab, as agents' status reads them. */
  tabs: Effect.all([SubscriptionRef.get(core.state), Clock.currentTimeMillis]).pipe(
    Effect.map(([state, now]) => state.tabs.map((tab) => tabView(state, tab, now))),
  ),
  tab: (id: string) =>
    Effect.all([SubscriptionRef.get(core.state), Clock.currentTimeMillis, need(core, id)]).pipe(
      Effect.map(([state, now, tab]) => tabView(state, tabOf(state, id) ?? tab, now)),
    ),
  /** The tab as Browser keeps it. */
  need: (id: string) => need(core, id),
  until: (id: string, holds: (tab: Tab) => boolean) => until(core, id, holds),
  wake: (id: string) => wake(core, id),
  handleFor: (id: string) => handleFor(core, id),
  arrived: (id: string) => arrived(core, id),
  remember: (agent: Parameters<typeof remember>[1]) => remember(core, agent),
  during: <A, E, R>(tab: string, work: Effect.Effect<A, E, R>) => during(core, tab, work),
  logLine: (id: string, text: string, pointer?: Parameters<typeof logLine>[3]) =>
    logLine(core, id, text, pointer),
});

const make = Effect.gen(function* () {
  const files = yield* storedFiles;
  const view = yield* State.memory(browserService.view, {
    ready: false,
    started: "",
    profiles: [],
    tabs: [],
    downloads: [],
    choices: {},
    grants: 0,
    windows: 0,
    agents: [],
  });
  const core = yield* coreOf(files);
  const grants = yield* Grants;
  const tabsPart = yield* makeTabs(core);
  const windows = yield* makeWindows(core);
  const people = { quark: yield* Quark, ownCards: yield* OwnCards };
  const downloads = yield* makeDownloads(core, people);
  const recordings = makeRecordings(core, downloads);
  yield* Stream.runForEach(
    core.pages.events,
    pageSaid(core, tabsPart, windows, downloads, recordings),
  ).pipe(Effect.forkScoped);
  yield* downloads.interrupted.pipe(
    Effect.catch((failure) =>
      Effect.logWarning("Downloads cut short weren't marked").pipe(
        Effect.annotateLogs({ problem: logged(failure) }),
      ),
    ),
  );
  yield* saveTabs(core);
  yield* publishView(core, view, grants);
  return members(core, view, tabsPart, windows, downloads, recordings);
});

export class Browser extends Context.Service<Browser, Effect.Success<typeof make>>()(
  "@browser/Browser",
) {
  static readonly layer = Layer.effect(Browser, make);
}
