// Browser's windows as its backend knows them: which are open, and what was
// pressed in a page for the window showing it. Which window shows a page,
// and which comes forward to a tab, is Matter's to say (`oneWindow`).
import { Windows } from "@matter/sdk/backend";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { views } from "../../ui/views.js";
import { logged, TabHidden } from "../failures.js";
import type { Shortcut } from "../shortcuts.js";
import type { PageMenu } from "../view.js";
import { type Core, need, until } from "./core.js";
import { sleepUnkept, wake } from "./life.js";
import { handleOf, pageOf, tabOf } from "./state.js";

/** How long a window Browser asked for has to say it opened before Browser asks again. */
const WINDOW_OPENING_MS = 5_000;

/** How long a picture waits for a window to draw its tab's page. */
const DRAWN_WAIT_MS = 10_000;

interface Inner {
  readonly core: Core;
  readonly windows: typeof Windows.Service;
  /** When Browser last asked for a window, until one says it opened. */
  readonly asked: Ref.Ref<number | undefined>;
}

/** Has Matter bring Browser's window, showing the tab, forward: it opens
 * one at the tab when none is open. One Matter couldn't bring is logged. */
const forward = (inner: Inner, tab: string) =>
  inner.windows.open(views.browse, { tab }).pipe(
    Effect.catch((failure) =>
      Effect.logWarning("Browser's window didn't come to a tab").pipe(
        Effect.annotateLogs({
          problem: logged(failure),
        }),
      ),
    ),
  );

/** A window says it is open, or that it closed. As the last one closes,
 * every page nothing keeps awake sleeps: nobody would see it. */
const present = Effect.fn(function* (inner: Inner, window: string, open: boolean) {
  const left = yield* SubscriptionRef.modify(inner.core.state, (all) => {
    const windows = all.windows.filter((each) => each !== window);
    const next = open ? [...windows, window] : windows;
    return [next.length, { ...all, windows: next }] as const;
  });
  // A window that opened, or one that closed, ends the wait for one.
  yield* Ref.set(inner.asked, undefined);
  if (left === 0) yield* sleepUnkept(inner.core);
});

/** A page is drawn only in a window, so with none of Browser's open, an
 * agent's tab opens one there: an agent's call leaves
 * the person's focus where it was. With any window open, nothing
 * changes, and the tab works on in the background. */
const windowFor = Effect.fn(function* (inner: Inner, tab: string) {
  if ((yield* SubscriptionRef.get(inner.core.state)).windows.length) return;
  const now = yield* Clock.currentTimeMillis;
  // The window asked for a moment ago is still on its way.
  const due = yield* Ref.modify(inner.asked, (at) =>
    at !== undefined && now - at < WINDOW_OPENING_MS
      ? ([false, at] as const)
      : ([true, now] as const),
  );
  if (due) yield* forward(inner, tab);
});

/** Why no picture can be taken of the tab, when none can: Matter pictures
 * a page a place draws, in front or out of sight, and a window draws a place
 * for a tab an agent works in a moment after the call began, which this
 * waits for. One no window draws by then has none open, or holds another. */
const undrawn = (core: Core, tab: string) =>
  until(core, tab, (each) => pageOf(each)?.shown ?? false).pipe(
    Effect.timeoutOption(DRAWN_WAIT_MS),
    Effect.flatMap((drawn) =>
      Option.isSome(drawn)
        ? Effect.succeed(undefined)
        : SubscriptionRef.get(core.state).pipe(
            Effect.map((all) => new TabHidden({ windowOpen: all.windows.length > 0 })),
          ),
    ),
  );

/** Has the tab's page drawn out of sight for as long as this runs, as a
 * phone's page shows it, and says `drawn` once it is. It wakes as one of
 * Browser's windows is there to draw it; with none open it opens none. */
const watched = <E>(core: Core, tab: string, drawn: Effect.Effect<void, E>) => {
  const said = (add: readonly string[]) =>
    SubscriptionRef.update(core.state, (all) => ({
      ...all,
      watched: [...all.watched.filter((each) => each !== tab), ...add],
    }));
  const draws = SubscriptionRef.changes(core.state).pipe(
    Stream.filter((all) => all.windows.length > 0),
    Stream.runHead,
    Effect.andThen(wake(core, tab)),
    Effect.andThen(until(core, tab, (each) => !!pageOf(each)?.shown)),
    // One that went on meanwhile has its place all the same.
    Effect.flatMap((each) => Effect.ignore(core.pages.framed(handleOf(each) ?? ""))),
    Effect.andThen(drawn),
    Effect.andThen(Effect.never),
  );
  return Effect.acquireUseRelease(
    said([tab]),
    () => draws,
    () => said([]),
  );
};

/** One of Browser's shortcuts, pressed in a page, for the window showing its tab. */
const pressed = (core: Core, tab: string, shortcut: Shortcut) =>
  SubscriptionRef.update(core.state, (all) =>
    tabOf(all, tab) ? { ...all, pressed: { tab, shortcut, n: (all.pressed?.n ?? 0) + 1 } } : all,
  );

/** A tab the person's page opened in front (a link to a new tab), for the
 * window showing the page that opened it: there is no call to open a window
 * for, so that window goes to it. */
const opened = (core: Core, from: string, tab: string) =>
  SubscriptionRef.update(core.state, (all) =>
    tabOf(all, from)
      ? { ...all, opened: { tab: from, to: tab, n: (all.opened?.n ?? 0) + 1 } }
      : all,
  );

/** The person's right-click in a page, for the window showing its tab. */
const contextMenu = (core: Core, tab: string, menu: PageMenu) =>
  SubscriptionRef.update(core.state, (all) =>
    tabOf(all, tab) ? { ...all, menu: { ...menu, tab, n: (all.menu?.n ?? 0) + 1 } } : all,
  );

export const makeWindows = (core: Core) =>
  Effect.gen(function* () {
    const inner: Inner = {
      core,
      windows: yield* Effect.service(Windows),
      asked: yield* Ref.make<number | undefined>(undefined),
    };
    return {
      /** Brings a tab to the front for the person's own call: the window
       * switches to it, then Matter brings that window forward, their focus
       * following. */
      show: (tab: string) => Effect.andThen(need(core, tab), forward(inner, tab)),
      present: (window: string, open: boolean) => present(inner, window, open),
      windowFor: (tab: string) => windowFor(inner, tab),
      undrawn: (tab: string) => undrawn(core, tab),
      watched: <E>(tab: string, drawn: Effect.Effect<void, E>) => watched(core, tab, drawn),
      pressed: (tab: string, shortcut: Shortcut) => pressed(core, tab, shortcut),
      menu: (tab: string, menu: PageMenu) => contextMenu(core, tab, menu),
      opened: (from: string, tab: string) => opened(core, from, tab),
    };
  });
