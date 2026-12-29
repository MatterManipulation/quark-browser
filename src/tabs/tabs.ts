// The person's tabs and profiles: opened, closed, put in order, and sent to
// an address.
import { randomBytes } from "node:crypto";
import type { WebHandle } from "@matter/sdk";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberMap from "effect/FiberMap";
import * as Result from "effect/Result";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { destinationOf } from "../addresses.js";
import {
  AddressRefused,
  ClearFailed,
  logged,
  NothingClosed,
  ProfileClearing,
  ProfileIsDefault,
  problemOf,
  TooManyTabs,
} from "../failures.js";
import { type Owner, TABS_MAX } from "../model.js";
import {
  type AgentActor,
  type OwnActor,
  UNREACHABLE,
  type WebNavigation,
  type WebOpening,
} from "../pages/model.js";
import { during } from "./agents.js";
import { type Core, need, tabs, tell, update } from "./core.js";
import { named, remake, wake, wakeAt, wakeFor } from "./life.js";
import { addProfile, defaultProfile, profileOf, profiles, renameProfile } from "./profiles.js";
import { dropRecording } from "./recordings.js";
import { type Clearing, handleOf, pageOf, type Tab, type TabsState, tabOf } from "./state.js";

/** A tab to open. */
export interface NewTab {
  readonly url: string;
  readonly profile: string;
  readonly owner: Owner;
  /** The tab it opens beside. */
  readonly opener?: string;
  /** The opener's page as it asked, when a page asked for the tab. */
  readonly openedBy?: WebOpening;
  /** The person typed the address. */
  readonly typed?: boolean;
}

/** Closed tabs Browser can bring back. */
const CLOSED_KEPT = 20;

const tabId = () => `b${randomBytes(6).toString("hex").slice(0, 10)}`;

/** Where a new tab goes among the others: beside its opener, else last. */
const placed = (all: readonly Tab[], tab: Tab, opener: string | undefined): Tab[] => {
  const at = opener ? all.findIndex((each) => each.id === opener) : -1;
  return at < 0 ? [...all, tab] : [...all.slice(0, at + 1), tab, ...all.slice(at + 1)];
};

/** Adds a tab in a profile, after the open tabs or beside its opener;
 * its page isn't made yet. */
const add = Effect.fn(function* (core: Core, input: NewTab) {
  yield* profileOf(core, input.profile);
  const destination = destinationOf(input.url);
  if (destination.kind !== "web" && input.url !== "about:blank") return yield* new AddressRefused();
  const url = destination.kind === "web" ? destination.url : "about:blank";
  const tab: Tab = {
    id: tabId(),
    profile: input.profile,
    owner: input.owner,
    url,
    title: "",
    page: { state: "asleep" },
    visit: 0,
    shown: yield* Clock.currentTimeMillis,
    notes: [],
    log: [],
    ...(input.typed ? { typed: url } : {}),
    ...(input.openedBy ? { openedBy: input.openedBy } : {}),
  };
  yield* SubscriptionRef.modify(
    core.state,
    (
      all,
    ): readonly [Result.Result<void, TooManyTabs | ProfileClearing | ClearFailed>, TabsState] => {
      const clearing = all.clearing.get(input.profile);
      if (all.tabs.length >= TABS_MAX)
        return [Result.fail(new TooManyTabs({ most: TABS_MAX })), all];
      // No tab opens in a profile until its browsing data is cleared.
      if (clearing)
        return [
          Result.fail(clearing.state === "running" ? new ProfileClearing() : new ClearFailed()),
          all,
        ];
      return [Result.void, { ...all, tabs: placed(all.tabs, tab, input.opener) }];
    },
  ).pipe(Effect.flatMap(Effect.fromResult));
  return tab.id;
});

/** Opens a tab and makes its page. */
const open = (core: Core, input: NewTab) =>
  add(core, input).pipe(Effect.tap((id) => wake(core, id)));

/** Opens a tab for the agent behind the call, whose consent is asked
 * before its page is made. */
const openFor = (core: Core, input: NewTab, agent: AgentActor) =>
  add(core, input).pipe(
    Effect.tap((id) =>
      during(core, id, wakeFor(core, id, agent)).pipe(
        // A page the person said no to leaves no tab behind.
        Effect.onError(() => close(core, id, { remember: false, agent: agent.agent.id })),
      ),
    ),
  );

/** Closes a tab: by the person unless `agent` says which agent closed
 * its own, which hears nothing of it. The person's, with a page, can
 * come back (`reopen`). */
const close = Effect.fn(function* (
  core: Core,
  id: string,
  by: { remember?: boolean; agent?: string } = {},
) {
  // Off the list and its page taken in one step, then the page closed: never
  // a tab asleep on its way out, which a window showing it would wake.
  const tab = yield* SubscriptionRef.modify(
    core.state,
    (all): readonly [Tab | undefined, TabsState] => {
      const closing = tabOf(all, id);
      if (!closing) return [undefined, all];
      const activity = new Map(all.activity);
      activity.delete(id);
      return [
        closing,
        {
          ...all,
          tabs: all.tabs.filter((each) => each.id !== id),
          activity,
          closed:
            by.remember !== false && closing.url !== "about:blank"
              ? [...all.closed, { url: closing.url, profile: closing.profile }].slice(-CLOSED_KEPT)
              : all.closed,
        },
      ];
    },
  );
  if (!tab) return;
  yield* FiberMap.remove(core.lapses, id);
  yield* dropRecording(core, id);
  if (tab.page.state === "open") yield* Scope.close(tab.page.scope, Exit.void);
  const driver = pageOf(tab)?.driver;
  if (driver?.kind === "agent" && driver.agent.id !== by.agent)
    yield* tell(core, driver.agent.id, `The person closed the tab ${named(tab)}.`);
});

/** Clear browsing data: closes the profile's tabs, then Matter clears
 * its cookies, storage, cache and answers to sites, and Browser its
 * history. No tab opens there until it ends; a failure stays shown until
 * it is tried again. */
const clearProfile = Effect.fn(function* (core: Core, id: string) {
  yield* profileOf(core, id);
  const begun = yield* SubscriptionRef.modify(core.state, (all) =>
    all.clearing.get(id)?.state === "running"
      ? ([false, all] as const)
      : ([
          true,
          { ...all, clearing: new Map(all.clearing).set(id, { state: "running" }) },
        ] as const),
  );
  if (!begun) return;
  const cleared = Effect.gen(function* () {
    for (const tab of yield* tabs(core))
      if (tab.profile === id) yield* close(core, tab.id, { remember: false });
    yield* core.pages.clearProfile({ id, kind: "persistent" });
    yield* core.history.clear(id);
  });
  const clearing = (to?: Clearing) =>
    SubscriptionRef.update(core.state, (all) => {
      const next = new Map(all.clearing);
      if (to) next.set(id, to);
      else next.delete(id);
      return { ...all, clearing: next };
    });
  yield* cleared.pipe(
    Effect.andThen(clearing()),
    Effect.catch((failure) =>
      Effect.logWarning("Clearing a profile failed").pipe(
        Effect.annotateLogs({ problem: logged(failure) }),
        Effect.andThen(clearing({ state: "failed", problem: problemOf(new ClearFailed()) })),
        Effect.andThen(Effect.fail(new ClearFailed())),
      ),
    ),
  );
});

/** Removes a named profile: clears it, then forgets it. Default stays. */
const removeProfile = Effect.fn(function* (core: Core, id: string) {
  if ((yield* profileOf(core, id)).default) return yield* new ProfileIsDefault();
  yield* clearProfile(core, id);
  yield* core.profiles.change((file) => {
    file.profiles = file.profiles.filter((each) => each.id !== id);
  });
  if ((yield* core.choices.get).newTabProfile === id)
    yield* core.choices.change((choices) => {
      delete choices.newTabProfile;
    });
});

/** The tab closed last comes back, as Cmd-Shift-T brings it. */
const reopen = (core: Core) =>
  Effect.gen(function* () {
    const last = yield* SubscriptionRef.modify(core.state, (all) => [
      all.closed.at(-1),
      { ...all, closed: all.closed.slice(0, -1) },
    ]);
    if (!last) return yield* new NothingClosed();
    return yield* open(core, { url: last.url, profile: last.profile, owner: { kind: "person" } });
  });

/** The tabs in the order the person dragged them to; any left out keep their place after. */
const arrange = (core: Core, order: readonly string[]) =>
  SubscriptionRef.update(core.state, (all) => {
    const named = order.flatMap((id) => all.tabs.filter((tab) => tab.id === id));
    return { ...all, tabs: [...named, ...all.tabs.filter((tab) => !order.includes(tab.id))] };
  });

/** The web address `url` names, as a navigation. */
const addressed = (url: string) => {
  const destination = destinationOf(url);
  return destination.kind === "web"
    ? Effect.succeed({ kind: "url", url: destination.url } as const)
    : Effect.fail(new AddressRefused());
};

/** Goes to an address the person typed or picked, and answers once the
 * page was told; a tab with no page yet makes one there. One whose page is
 * already on its way (an agent's open waiting on their answer) goes there
 * once that page has come, or is made there if it didn't. */
const go = Effect.fn(function* (core: Core, id: string, url: string, actor: OwnActor) {
  const to = yield* addressed(url);
  const told = (handle: WebHandle) =>
    update(core, id, (tab) => ({ ...tab, typed: to.url })).pipe(
      Effect.andThen(core.pages.go(handle, to, actor)),
    );
  const handle = handleOf(yield* need(core, id));
  if (handle) return yield* told(handle);
  if (yield* wakeAt(core, id, to.url)) return;
  const came = handleOf(yield* need(core, id));
  yield* came ? told(came) : wakeAt(core, id, to.url);
});

/** An agent goes to an address: what the navigation became, when the tab
 * has a page, decided by the page's own rules. A tab with none has its page
 * made there as the agent's consent allows, and takes the address only then:
 * nothing of a tab changes before the person's answer. */
const navigate = Effect.fn(function* (core: Core, id: string, url: string, actor: AgentActor) {
  const to = yield* addressed(url);
  const handle = handleOf(yield* need(core, id));
  if (handle) return yield* core.pages.navigate(handle, to, actor);
  if (yield* wakeFor(core, id, actor, to.url)) return undefined;
  // Another's page for the tab was on its way: the agent goes from there.
  const came = handleOf(yield* need(core, id));
  if (came) return yield* core.pages.navigate(came, to, actor);
  yield* wakeFor(core, id, actor, to.url);
  return undefined;
});

/** Back, forward, reload or stop in a tab's page. A reload makes the
 * tab's page again when it has none, or when Matter let it go after a crash
 * (`unreachable`): the new page is a new place for the window to draw. */
const history = Effect.fn(function* (
  core: Core,
  id: string,
  to: Exclude<WebNavigation, { kind: "url" }>,
  actor: OwnActor,
) {
  const tab = yield* need(core, id);
  const handle = handleOf(tab);
  const letGo = pageOf(tab)?.crashed === UNREACHABLE;
  if (handle && !(letGo && to.kind === "reload")) return yield* core.pages.go(handle, to, actor);
  if (to.kind !== "reload") return;
  yield* letGo ? remake(core, id) : wake(core, id);
});

export const makeTabs = (core: Core) =>
  Effect.gen(function* () {
    /** One at a time: a name is checked against the names there when it is taken. */
    const naming = yield* Semaphore.make(1);
    return {
      profiles: profiles(core),
      profileOf: (id: string) => profileOf(core, id),
      defaultProfile: defaultProfile(core),
      open: (input: NewTab) => open(core, input),
      openFor: (input: NewTab, agent: AgentActor) => openFor(core, input, agent),
      close: (id: string, by?: { remember?: boolean; agent?: string }) => close(core, id, by),
      clearProfile: (id: string) => clearProfile(core, id),
      addProfile: (name: string) => addProfile(core, naming, name),
      renameProfile: (id: string, name: string) => renameProfile(core, naming, id, name),
      removeProfile: (id: string) => removeProfile(core, id),
      reopen: reopen(core),
      arrange: (order: readonly string[]) => arrange(core, order),
      go: (id: string, url: string, actor: OwnActor) => go(core, id, url, actor),
      navigate: (id: string, url: string, actor: AgentActor) => navigate(core, id, url, actor),
      history: (id: string, to: Exclude<WebNavigation, { kind: "url" }>, actor: OwnActor) =>
        history(core, id, to, actor),
    };
  });
