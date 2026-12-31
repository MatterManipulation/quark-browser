// A tab's page: made when the tab is shown or an agent acts in it, followed
// while it is there, and put to sleep by closing its scope.
import type { WebHandle } from "@matter/sdk";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { shownAddress, siteOf, titleOf } from "../addresses.js";
import { AgentGone, logged, TabEmpty, TabNotFound } from "../failures.js";
import { TITLE_MAX } from "../model.js";
import type { AgentActor, PageState } from "../pages/model.js";
import type { NewPage } from "../pages/pages.js";
import type { TakeBy } from "../policy.js";
import { type Core, LOG_KEPT, need, tabs, tell, until, update } from "./core.js";
import {
  handleOf,
  pageOf,
  type Tab,
  type TabPage,
  type TabsState,
  tabOf,
  type Unmade,
} from "./state.js";

/** Pages Browser keeps made at once, under Matter's 64: past it, the tab
 * shown least lately sleeps until it is shown again. */
export const PAGES_AWAKE = 56;

/** A tab as an agent or the log names it. */
/** A tab as an agent is told of it: its title and address, as the person
 * sees them, never its id, which an agent may repeat to the person. */
export const named = (tab: Tab) => {
  const title = titleOf(tab.title, tab.url);
  const { host, rest } = shownAddress(tab.url);
  const address = `${host}${rest}`;
  return title === address ? address : `"${title}" at ${address}`;
};

/** How the person took a tab over, as the agent is told it. */
function tookBy(by: TakeBy | undefined): string {
  if (by?.kind === "button") return "with Take over";
  if (by?.kind === "press") return `when they chose to ${by.what}`;
  if (by?.input === "mouseDown") return "by clicking in it";
  if (by?.input === "touchStart") return "by touching it";
  if (by?.input === "keyDown" || by?.input === "rawKeyDown" || by?.input === "char")
    return "by typing in it";
  return "by clicking or typing in it";
}

/** What follows from a page's word beyond the tab itself. */
type Follows =
  | {
      readonly kind: "visit";
      readonly url: string;
      readonly title: string;
      readonly typed: boolean;
    }
  | { readonly kind: "retitle"; readonly url: string; readonly title: string }
  | { readonly kind: "tell"; readonly agent: string; readonly text: string }
  | { readonly kind: "took"; readonly by: string }
  /** Nothing keeps the page awake any more with no window open. */
  | { readonly kind: "unkept" };

/** What keeps a page awake, while none of Browser's windows is open and
 * when too many pages are made: it plays sound, an agent drives it, an agent
 * waits for the person's Resume on it (asleep, its page would forget who
 * waits), or its dialog waits for an answer. Any other sleeps then, as nobody
 * would see it and it would run on unseen; it wakes when shown or acted in. */
export const keptAwake = (page: Pick<PageState, "audible" | "driver" | "dialog"> | undefined) =>
  !!page &&
  (page.audible ||
    page.dialog !== undefined ||
    page.driver.kind === "agent" ||
    (page.driver.kind === "person" && page.driver.from !== undefined));

/** The tab after its page said `state`, and what follows from it. Each
 * document the page shows is a visit of its own: notes pinned on one don't
 * sit on the next, a reload at the same address included. */
export function afterPage(tab: Tab, state: PageState, now: number): [Tab, Follows[]] {
  if (tab.page.state !== "open") return [tab, []];
  const follows: Follows[] = [];
  const before = tab.page.now;
  const moved = state.document !== undefined && state.document !== tab.document;
  // Matter's blank start, before the page the tab asked for has come, isn't
  // the tab's address: it would read as a new, empty tab. Each page made starts so.
  const blankStart = state.url === "about:blank" && !tab.page.arrived && tab.url !== "about:blank";
  const arrived = tab.page.arrived || (!!state.url && !blankStart);
  const committed = !!state.url && state.url !== tab.committed && !blankStart;
  const url = committed ? state.url : tab.url;
  if (committed && siteOf(state.url))
    follows.push({ kind: "visit", url, title: state.title, typed: tab.typed === state.url });
  const title = state.title.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX);
  if (title !== tab.title && siteOf(url)) follows.push({ kind: "retitle", url, title });
  let log = tab.log;
  const was = before?.driver;
  const driver = state.driver;
  if (was?.kind === "agent" && driver.kind === "person") {
    log = [...log, { at: now, text: "You took over" }];
    follows.push({ kind: "took", by: takenBy(driver.by) });
    follows.push({
      kind: "tell",
      agent: was.agent.id,
      text: `The person took over the tab ${named(tab)} ${tookBy(driver.by)}. Don't act there until you're told they pressed Resume; carry on elsewhere meanwhile.`,
    });
  } else if (was?.kind === "person" && was.from && driver.kind === "agent") {
    log = [...log, { at: now, text: `${driver.agent.name} continues` }];
    follows.push({
      kind: "tell",
      agent: driver.agent.id,
      text: `The person pressed Resume in the tab ${named(tab)}: you may act there again. Take a fresh snapshot first.`,
    });
  }
  // Nothing keeps it awake any more, or no place draws it any more (the last
  // window's, or a holder's in another quark, went).
  if ((keptAwake(before) && !keptAwake(state)) || (drawn(before) && !drawn(state)))
    follows.push({ kind: "unkept" });
  const { typed: _typed, ...rest } = tab;
  return [
    {
      ...(committed ? rest : tab),
      page: { ...tab.page, now: state, arrived },
      shown: state.shown ? now : tab.shown,
      ...(moved ? { document: state.document, visit: tab.visit + 1 } : {}),
      url,
      ...(committed ? { committed: state.url } : {}),
      title,
      log: log.slice(-LOG_KEPT),
    },
    follows,
  ];
}

/** What took a tab, as Browser's log keeps it: a takeover nobody meant can be traced to what made it. */
const takenBy = (by: TakeBy | undefined) =>
  by?.kind === "press"
    ? `press: ${by.what}`
    : by?.kind === "page"
      ? ["page", by.input, by.from].filter(Boolean).join(": ")
      : (by?.kind ?? "page");

const followed = (core: Core, id: string) => (state: PageState) =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const [profile, follows] = yield* SubscriptionRef.modify(
      core.state,
      (all): readonly [readonly [string, Follows[]], TabsState] => {
        const tab = tabOf(all, id);
        if (!tab) return [["", []], all];
        const [next, after] = afterPage(tab, state, now);
        // With a window open nothing sleeps unseen: the last one's closing
        // decides then (`sleepUnkept`), never a sleep decided late meanwhile.
        const follows = all.open ? after.filter((each) => each.kind !== "unkept") : after;
        return [
          [tab.profile, follows],
          { ...all, tabs: all.tabs.map((each) => (each.id === id ? next : each)) },
        ];
      },
    );
    for (const each of follows) {
      if (each.kind === "unkept") yield* Effect.forkIn(sleepUnseen(core, id), core.scope);
      if (each.kind === "tell") yield* tell(core, each.agent, each.text);
      if (each.kind === "took")
        yield* Effect.logInfo("The person took a tab over from an agent").pipe(
          Effect.annotateLogs({ tab: id, by: each.by }),
        );
      if (each.kind === "visit")
        yield* core.history
          .visit(profile, each.url, each.title, now, each.typed)
          .pipe(
            Effect.catch((failure) =>
              Effect.logWarning("A visit wasn't kept").pipe(
                Effect.annotateLogs({ problem: logged(failure) }),
              ),
            ),
          );
      // A title for a visit that wasn't kept: said then.
      if (each.kind === "retitle")
        yield* Effect.ignore(core.history.retitle(profile, each.url, each.title));
    }
  });

/** Marks the tab's page asleep when `still` holds of the tabs as they are at
 * that instant, and closes the page with its scope. */
const sleepIf = (core: Core, id: string, still: (all: TabsState, tab: Tab) => boolean) =>
  SubscriptionRef.modify(core.state, (all) => {
    const tab = tabOf(all, id);
    if (tab?.page.state !== "open" || !still(all, tab)) return [undefined, all] as const;
    const asleep: TabPage = { state: "asleep" };
    return [
      tab.page.scope,
      { ...all, tabs: all.tabs.map((each) => (each.id === id ? { ...tab, page: asleep } : each)) },
    ] as const;
  }).pipe(Effect.flatMap((scope) => (scope ? Scope.close(scope, Exit.void) : Effect.void)));

/** Puts the tab to sleep: its page closes with its scope. */
export const sleep = (core: Core, id: string) => sleepIf(core, id, () => true);

/** Whether a place draws the page now, as Matter says: in one of Browser's
 * windows, or in another quark that holds its tab as a gluon. */
const drawn = (page: Pick<PageState, "shown"> | undefined) => page?.shown === true;

/** Puts the tab to sleep if nobody would see its page and nothing keeps it
 * awake, decided as it is marked asleep: a window opened, a place in another
 * quark that draws it, or an agent that took it meanwhile keeps it. */
const sleepUnseen = (core: Core, id: string) =>
  sleepIf(core, id, (all, tab) => !all.open && !drawn(pageOf(tab)) && !keptAwake(pageOf(tab)));

/** Puts every page to sleep that nothing keeps awake, once the last of
 * Browser's windows closed, unless one opened since. */
export const sleepUnkept = (core: Core) =>
  SubscriptionRef.updateAndGet(core.state, (all) => ({
    ...all,
    open: all.windows.length > 0,
  })).pipe(
    Effect.flatMap((all) =>
      Effect.forEach(
        all.tabs.filter((tab) => tab.page.state === "open"),
        (tab) => sleepUnseen(core, tab.id),
        { discard: true },
      ),
    ),
  );

/** Puts the tab shown least lately to sleep while too many pages are made:
 * of those no place draws now, never one kept awake or the one waking. With
 * every other page drawn somewhere, or kept awake, none sleeps and the new
 * one is made past Browser's own cap, under Matter's. */
const sleepIfFull = (core: Core, waking: string) =>
  Effect.gen(function* () {
    const awake = (yield* tabs(core)).filter((tab) => tab.page.state === "open");
    if (awake.length < PAGES_AWAKE) return;
    const sleeper = awake
      .filter((tab) => tab.id !== waking && !keptAwake(pageOf(tab)) && !drawn(pageOf(tab)))
      .sort((a, b) => a.shown - b.shown)[0];
    if (sleeper) yield* sleep(core, sleeper.id);
  });

/** Makes the page of a tab that is waking, as Browser's own work: the call
 * that woke it may end, and whoever waits on the tab sees what came of it,
 * whatever ended the making (putting another page to sleep for room
 * included). Answers the agent's being gone, when that is why no page was
 * made. */
const make = (core: Core, id: string, by: Pick<NewPage, "agent" | "taken">) =>
  Effect.gen(function* () {
    const scope = yield* Scope.fork(core.scope, "sequential");
    const made = yield* Effect.exit(
      Effect.gen(function* () {
        yield* sleepIfFull(core, id);
        const tab = yield* need(core, id);
        return yield* core.pages
          .create({
            profile: { id: tab.profile, kind: "persistent" },
            ...(tab.url !== "about:blank" ? { url: tab.url } : {}),
            ...(tab.openedBy ? { opener: tab.openedBy } : {}),
            ...(by.agent ? { agent: by.agent } : {}),
            ...(by.taken ? { taken: by.taken } : {}),
          })
          .pipe(Scope.provide(scope));
      }),
    );
    const kept = yield* SubscriptionRef.modify(core.state, (all) => {
      const now = tabOf(all, id);
      if (now?.page.state !== "waking" || Exit.isFailure(made)) return [false, all] as const;
      const { openedBy: _openedBy, ...rest } = now;
      const page: TabPage = { state: "open", handle: made.value, scope, arrived: false };
      return [
        true,
        { ...all, tabs: all.tabs.map((each) => (each.id === id ? { ...rest, page } : each)) },
      ] as const;
    });
    if (kept && Exit.isSuccess(made)) {
      yield* Stream.runForEach(core.pages.changes(made.value), followed(core, id)).pipe(
        Effect.catch(() => Effect.void),
        Effect.forkIn(scope),
      );
      return undefined;
    }
    // The tab closed meanwhile, or its page wasn't made: the tab says why,
    // then what was made for it closes.
    const gone = Exit.isFailure(made) ? yield* failed(core, id, made) : undefined;
    yield* Scope.close(scope, Exit.void).pipe(
      Effect.catchCause((cause) =>
        Effect.logError("A page that wasn't kept didn't close", cause).pipe(
          Effect.annotateLogs({ tab: id }),
        ),
      ),
    );
    return gone;
  });

/** The tab's page wasn't made: Matter's refusal, or a fault of Browser's own
 * (logged with its cause, and taking the place of any refusal beside it),
 * stays on the tab until it is tried again; one stopped before it was made
 * (Browser stopping), or made for an agent that is gone, leaves the tab as
 * it was, and the agent's being gone is answered. */
const failed = (
  core: Core,
  id: string,
  exit: Exit.Failure<unknown, Unmade | AgentGone | TabNotFound>,
) =>
  Effect.gen(function* () {
    const defect = Cause.findDefect(exit.cause);
    if (Result.isSuccess(defect)) {
      yield* Effect.logError("A tab's page wasn't made", exit.cause).pipe(
        Effect.annotateLogs({ tab: id }),
      );
      return yield* settle(core, id, { state: "broken", defect: defect.success });
    }
    const failure = Option.getOrUndefined(Exit.findErrorOption(exit));
    // The tab closed before its page was made: nothing is left to say it.
    if (failure instanceof TabNotFound) return undefined;
    if (failure && !(failure instanceof AgentGone))
      yield* Effect.logInfo("A tab's page wasn't made").pipe(
        Effect.annotateLogs({ tab: id, problem: logged(failure) }),
      );
    yield* settle(
      core,
      id,
      failure && !(failure instanceof AgentGone)
        ? { state: "failed", failure }
        : { state: "asleep" },
    );
    return failure instanceof AgentGone ? failure : undefined;
  });

/** A tab still waking takes the page it ended with. */
const settle = (core: Core, id: string, page: TabPage) =>
  update(core, id, (tab) => (tab.page.state === "waking" ? { ...tab, page } : tab)).pipe(
    Effect.as(undefined),
  );

/** An address a tab's page is to be made at, in place of the tab's own: the
 * person's, which the tab takes at once, or an agent's, which it takes only
 * once the person consented to it. */
interface Toward {
  readonly url: string;
  readonly person: boolean;
}

/** Marks a tab with no page as waking, when it has an address to wake at
 * (`to`, else its own): answers it then, and nothing when its page is there
 * or already on its way. */
const begin = (core: Core, id: string, to?: Toward) =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    return yield* SubscriptionRef.modify(core.state, (all) => {
      const tab = tabOf(all, id);
      const begins =
        !!tab &&
        (tab.page.state === "asleep" ||
          tab.page.state === "failed" ||
          tab.page.state === "broken") &&
        (to !== undefined || tab.url !== "about:blank");
      const page: TabPage = { state: "waking", asking: false };
      const taken = begins && to?.person ? { url: to.url, typed: to.url } : {};
      return [
        begins ? { ...tab, ...taken } : undefined,
        {
          ...all,
          tabs: all.tabs.map((each) =>
            each.id === id ? { ...each, shown: now, ...(begins ? { ...taken, page } : {}) } : each,
          ),
        },
      ] as const;
    });
  });

const woken = (core: Core, id: string) =>
  Effect.asVoid(until(core, id, (tab) => tab.page.state !== "waking"));

/** Makes the tab's page when it has none, and answers once it is made or
 * the tab says why it couldn't be: whether this began it, as whoever else
 * wakes the tab meanwhile waits on the one already on its way. */
const waking = (core: Core, id: string, to?: Toward) =>
  Effect.gen(function* () {
    const begun = yield* begin(core, id, to);
    if (begun) yield* Effect.forkIn(make(core, id, {}), core.scope);
    yield* woken(core, id);
    return begun !== undefined;
  });

/**
 * Makes the tab's page at its address, when it has none; a blank tab has
 * none. Answers once the page is made, or with the tab saying why it
 * couldn't be: whoever else wakes it meanwhile waits on the same.
 */
export const wake = (core: Core, id: string) => Effect.asVoid(waking(core, id));

/** Makes a tab's page again, at once, as after Matter let it go: the old
 * page closes, ending what stood on it (operations, cards), and what the
 * person had taken from an agent stays theirs on the new one, which the
 * agent goes on with only after their Resume. Nothing else carries over. */
export const remake = (core: Core, id: string) =>
  Effect.gen(function* () {
    const was = yield* SubscriptionRef.modify(core.state, (all) => {
      const tab = tabOf(all, id);
      if (tab?.page.state !== "open") return [undefined, all] as const;
      const page: TabPage = { state: "waking", asking: false };
      return [
        { scope: tab.page.scope, driver: tab.page.now?.driver },
        { ...all, tabs: all.tabs.map((each) => (each.id === id ? { ...tab, page } : each)) },
      ] as const;
    });
    if (!was) return yield* wake(core, id);
    yield* Scope.close(was.scope, Exit.void);
    const taken = was.driver?.kind === "person" ? was.driver : undefined;
    yield* Effect.forkIn(make(core, id, taken ? { taken } : {}), core.scope);
    yield* woken(core, id);
  });

/** Makes the page of a tab that has none at the address the person gave,
 * which is the tab's from now: whether it did, as a page already on its way
 * (an agent's open waiting on the person) is made where it was going. */
export const wakeAt = (core: Core, id: string, url: string) =>
  waking(core, id, { url, person: true });

/** Wakes a tab for the agent opening it, at the tab's address or at `at`:
 * the person's consent is asked first, in the agent's call, and the tab says
 * so while its card is up. Nothing of the tab says the agent's address until
 * the person consented: its refusal, or the agent's being gone by the time
 * its page is made, is the call's own failure, and leaves the tab as it was,
 * with no page. Answers whether this made the page, as one already on its
 * way is made where it was going. */
export const wakeFor = (core: Core, id: string, agent: AgentActor, at?: string) =>
  Effect.gen(function* () {
    const begun = yield* begin(core, id, at === undefined ? undefined : { url: at, person: false });
    if (begun) {
      const url = at ?? begun.url;
      const asking = update(core, id, (tab) =>
        tab.page.state === "waking" ? { ...tab, page: { state: "waking", asking: true } } : tab,
      );
      const asleep = update(core, id, (tab) =>
        tab.page.state === "waking" ? { ...tab, page: { state: "asleep" } } : tab,
      );
      const consented = update(core, id, (tab) =>
        tab.page.state === "waking" ? { ...tab, url } : tab,
      );
      // Once the person consented, the page is made whatever becomes of this call.
      const making = yield* Effect.uninterruptibleMask((restore) =>
        restore(
          core.pages.consentToOpen({ id: begun.profile, kind: "persistent" }, url, agent, asking),
        ).pipe(
          Effect.onExit((exit) => (Exit.isSuccess(exit) ? consented : asleep)),
          Effect.andThen(Effect.forkIn(make(core, id, { agent }), core.scope)),
        ),
      );
      const gone = yield* Fiber.join(making);
      if (gone) return yield* Effect.fail(gone);
    }
    yield* woken(core, id);
    return begun !== undefined;
  });

/** The tab's page, made if it sleeps: what operations on it need. */
export const handleFor = (core: Core, id: string) =>
  Effect.gen(function* () {
    const tab = yield* need(core, id);
    if (tab.url === "about:blank") return yield* new TabEmpty();
    yield* wake(core, id);
    const woken = yield* need(core, id);
    if (woken.page.state === "failed") return yield* Effect.fail(woken.page.failure);
    if (woken.page.state === "broken") return yield* Effect.die(woken.page.defect);
    const handle: WebHandle | undefined = handleOf(woken);
    return handle ?? (yield* new TabNotFound());
  });

/** Until the page the tab asked for has come (its first document committed,
 * or it failed or was stopped): a page on its way is read once it is there,
 * never as its blank start. */
export const arrived = (core: Core, id: string) =>
  until(core, id, (tab) => {
    if (tab.page.state === "waking") return false;
    if (tab.page.state !== "open" || tab.page.arrived || tab.url === "about:blank") return true;
    const page = tab.page.now;
    return !!page?.blocked || !!page?.failed || !(page?.loading ?? true);
  });
