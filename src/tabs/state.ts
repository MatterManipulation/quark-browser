// What Browser keeps of its tabs beside its stored files, as one immutable
// value, and what its windows draw of it.
import type { CallAgent, WebHandle } from "@matter/sdk";
import type { WebRecorder } from "@matter/sdk/backend";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type { Note } from "../annotations.js";
import { type AgentGone, problemOf } from "../failures.js";
import type { Choices, Download, Owner, Profile } from "../model.js";
import type { PageState, WebDriver, WebOpening } from "../pages/model.js";
import type { Pages } from "../pages/pages.js";
import type { Shortcut } from "../shortcuts.js";
import type { BrowserView, LogLine, NoteView, PageMenu, ProfileView, TabView } from "../view.js";

/** How long an agent's tab shows it acting after its last call, and working after that. */
export const ACTING_MS = 2_000;
export const WORKING_MS = 20_000;

/** Why a tab's page wasn't made: Matter refused it. An agent gone as its page
 * was made is its own call's failure, never the tab's. */
export type Unmade = Exclude<Effect.Error<ReturnType<(typeof Pages.Service)["create"]>>, AgentGone>;

/** A tab's page in Matter: none yet, being made (`asking`: an agent's open
 * waits on the person's card first), open, or one that couldn't be made. */
export type TabPage =
  | { readonly state: "asleep" }
  | { readonly state: "waking"; readonly asking: boolean }
  | {
      readonly state: "open";
      readonly handle: WebHandle;
      /** The page's own scope: closing it closes the page. */
      readonly scope: Scope.Closeable;
      /** The page as Browser's pages last said it is, once they did. */
      readonly now?: PageState;
      /** The page the tab asked for has come: a page made again (after the
       * tab slept, say) starts as Matter's blank guest anew. */
      readonly arrived: boolean;
    }
  | { readonly state: "failed"; readonly failure: Unmade }
  /** A fault of Browser's own while it was made, which its log keeps. */
  | { readonly state: "broken"; readonly defect: unknown };

export interface Tab {
  readonly id: string;
  /** Its profile's id, for the tab's whole life. */
  readonly profile: string;
  readonly owner: Owner;
  /** Its page's address and title, the latest, or as kept while it sleeps. */
  readonly url: string;
  readonly title: string;
  readonly page: TabPage;
  /** The page that asked for this tab, as it was then, which this tab's page is made from. */
  readonly openedBy?: WebOpening;
  /** Moves each time its page shows another document. */
  readonly visit: number;
  /** The document its page shows, as Matter names it. */
  readonly document?: string;
  /** When its window last drew it. */
  readonly shown: number;
  readonly notes: readonly Note[];
  readonly log: readonly LogLine[];
  readonly pointer?: { readonly x: number; readonly y: number; readonly at: number };
  /** The address the person typed, until the page commits it. */
  readonly typed?: string;
  /** The address its page last committed, which history has: `url` can be
   * one asked for and not committed yet. */
  readonly committed?: string;
}

/** A profile's clearing: going on, or failed until it is tried again. */
export type Clearing = NonNullable<ProfileView["clear"]>;

export interface TabsState {
  /** Every tab, in the person's order. */
  readonly tabs: readonly Tab[];
  /** Profiles being cleared, and those whose clearing failed. */
  readonly clearing: ReadonlyMap<string, Clearing>;
  /** Tabs the person closed lately, newest last. */
  readonly closed: readonly { readonly url: string; readonly profile: string }[];
  /** Agents that called, by Matter's id of each, to tell them things and
   * hand them notes; the least lately heard go first. */
  readonly agents: ReadonlyMap<string, CallAgent>;
  /** Agents' calls under way in each tab, and when the last one ended. */
  readonly activity: ReadonlyMap<string, { readonly calls: number; readonly ended: number }>;
  /** Tabs a phone's page shows now. */
  readonly watched: readonly string[];
  /** Browser's windows that are open, as each says: one that shows History
   * draws no page. */
  readonly windows: readonly { readonly id: string; readonly draws: boolean }[];
  /** Whether Browser is open, or was a moment ago (`LEFT_MS`): its unseen
   * pages sleep only while it isn't. */
  readonly open: boolean;
  /** Each tab's recording, by the tab's id: the one place one is kept. */
  readonly recordings: ReadonlyMap<string, Recording>;
  /** How far each download going on has come, by its id, as last heard: kept
   * here and not in the saved list, which a restart couldn't go on from. */
  readonly progress: ReadonlyMap<string, Pick<Download, "received" | "total">>;
  /** The last tab the person's page opened in front, for the window showing that page. */
  readonly opened?: { readonly tab: string; readonly to: string; readonly n: number };
  /** The last shortcut pressed in a page, for the window showing its tab. */
  readonly pressed?: { readonly tab: string; readonly shortcut: Shortcut; readonly n: number };
  /** The last right-click in a page, for the window showing its tab. */
  readonly menu?: PageMenu & { readonly tab: string; readonly n: number };
}

/** How many of Browser's open windows draw pages. */
export const drawing = (state: TabsState) => state.windows.filter((each) => each.draws).length;

export const tabOf = (state: TabsState, id: string) => state.tabs.find((tab) => tab.id === id);

/** A tab's recording: whose it is, and its scope and Matter's recorder from
 * the moment Matter answered; at its limit it waits for Stop, and one Matter
 * ended by itself (its page went, or it failed) is gone, with nothing kept,
 * which the tab says until the next. */
export interface Recording {
  readonly by: Owner;
  readonly scope: Scope.Closeable;
  readonly recorder?: WebRecorder;
  readonly atLimit?: true;
  /** The tab's document count as it started: one that ended with its page
   * (`page-ended`) while that count stands went with the page itself (as
   * Matter quits), not to another document, and is kept as cut off. */
  readonly visit?: number;
  /** It ended by itself with nothing kept: its page went, it failed, or
   * Matter quit while it ran (said after the restart). */
  readonly ended?: "page-ended" | "failed" | "quit";
}

/** What a tab's view says of its recording: its time as Matter says it. */
const recordingView = (
  recording: Recording | undefined,
  matter: { readonly startedAt: number } | undefined,
) => {
  if (recording?.ended) return { recordingEnded: recording.ended };
  // At its limit Matter records no longer, so only Browser knows its file waits.
  if (recording?.atLimit) return { recording: { limit: true as const } };
  if (!recording || !matter) return {};
  return { recording: { startedAt: matter.startedAt } };
};

/** `state` with the tab `id` changed, when it is there. */
export const withTab = (state: TabsState, id: string, to: (tab: Tab) => Tab): TabsState => ({
  ...state,
  tabs: state.tabs.map((tab) => (tab.id === id ? to(tab) : tab)),
});

export const pageOf = (tab: Tab) => (tab.page.state === "open" ? tab.page.now : undefined);
export const handleOf = (tab: Tab) => (tab.page.state === "open" ? tab.page.handle : undefined);

const noteView = (note: Note): NoteView => ({
  id: note.id,
  n: note.n,
  comment: note.comment,
  area: note.area,
  visit: note.visit,
  image: !!note.image,
  ...(note.source ? { source: note.source } : {}),
});

const CRASHED = {
  code: "PAGE_GONE",
  message: "This page stopped working.",
  guidance: "Reload it.",
};

/** A page Browser couldn't make by a fault of its own: no code, as nothing
 * the person or an agent did caused it. */
const BROKEN = { message: "Browser couldn't open this page.", guidance: "Try again." };

function tabState(tab: Tab): TabView["state"] {
  const page = pageOf(tab);
  if (tab.page.state === "failed") return { state: "failed", problem: problemOf(tab.page.failure) };
  if (tab.page.state === "broken") return { state: "failed", problem: BROKEN };
  if (tab.page.state === "asleep") return { state: "asleep" };
  if (page?.crashed !== undefined) return { state: "failed", problem: CRASHED };
  return page && !page.loading ? { state: "ready" } : { state: "loading" };
}

/** Whether an agent is at work in a tab: a call under way or ended lately
 * (`worked`), and for the agent that drives it, acting now (a call under
 * way, or just ended) or working (it acted lately). */
function agentAt(
  activity: TabsState["activity"],
  id: string,
  driver: WebDriver | undefined,
  now: number,
): Pick<TabView, "agentAt" | "worked"> {
  const at = activity.get(id);
  if (!at) return {};
  const since = now - at.ended;
  if (at.calls === 0 && since >= WORKING_MS) return {};
  if (driver?.kind !== "agent") return { worked: true };
  return { worked: true, agentAt: at.calls > 0 || since < ACTING_MS ? "acting" : "working" };
}

/** A tab as every window and the agents' status read it. */
export function tabView(state: TabsState, tab: Tab, now: number): TabView {
  const page = pageOf(tab);
  const handle = handleOf(tab);
  // Where the agent's pointer is: its last step on the page, else what its log aimed at.
  const pointer = page?.pointer ?? tab.pointer;
  return {
    id: tab.id,
    profile: tab.profile,
    url: tab.url,
    title: tab.title,
    ...(page?.favicon ? { icon: page.favicon } : {}),
    owner: tab.owner,
    driver: page?.driver ?? { kind: "free" },
    ...(handle ? { handle } : {}),
    visit: tab.visit,
    state: tabState(tab),
    ...(page?.loading && page.usable ? { usable: true as const } : {}),
    ...(tab.page.state === "waking" && tab.page.asking ? { asking: true as const } : {}),
    back: page?.canGoBack ?? false,
    forward: page?.canGoForward ?? false,
    zoom: page?.zoom ?? 1,
    ...(page?.size ? { size: page.size } : {}),
    ...(page?.pageScale !== undefined ? { pageScale: page.pageScale } : {}),
    ...(page?.sizeUnsure ? { sizeUnsure: true as const } : {}),
    ...(page?.dialog ? { dialog: page.dialog } : {}),
    ...(page?.permission ? { permission: page.permission } : {}),
    ...(page?.failed
      ? { loadFailed: { url: page.failed.url, error: page.failed.description } }
      : {}),
    ...(page?.passkey ? { passkey: true as const } : {}),
    ...(page?.fullscreen ? { fullscreen: true as const } : {}),
    ...(page?.find ? { found: { matches: page.find.matches, active: page.find.active } } : {}),
    log: tab.log,
    // Its fields alone: Matter refuses a view with a key its schema doesn't name.
    ...(pointer ? { pointer: { x: pointer.x, y: pointer.y, at: pointer.at } } : {}),
    ...(page?.inspector ? { inspector: true as const } : {}),
    ...recordingView(state.recordings.get(tab.id), page?.recording),
    notes: tab.notes.map(noteView),
    ...agentAt(state.activity, tab.id, page?.driver, now),
    ...(state.watched.includes(tab.id) ? { watched: true as const } : {}),
  };
}

/** Everything Browser's windows draw. */
export function viewOf(
  state: TabsState,
  stored: {
    readonly profiles: readonly Profile[];
    readonly downloads: readonly Download[];
    readonly choices: Choices;
  },
  run: { readonly started: string; readonly grants: number; readonly now: number },
): BrowserView {
  return {
    ready: true,
    started: run.started,
    profiles: stored.profiles.map((profile) => {
      const clear = state.clearing.get(profile.id);
      return { ...profile, ...(clear ? { clear } : {}) };
    }),
    tabs: state.tabs.map((tab) => tabView(state, tab, run.now)),
    downloads: stored.downloads.map((each) =>
      each.state === "going" ? { ...each, ...state.progress.get(each.id) } : each,
    ),
    choices: stored.choices,
    grants: run.grants,
    windows: drawing(state),
    // Matter's own agent is always a destination, and one outside Matter has no conversation here.
    agents: [...state.agents.values()].flatMap((agent) =>
      agent.kind === "quark" ? [{ id: agent.id, name: agent.name }] : [],
    ),
    ...(state.pressed ? { pressed: state.pressed } : {}),
    ...(state.opened ? { opened: state.opened } : {}),
    ...(state.menu ? { menu: state.menu } : {}),
  };
}
