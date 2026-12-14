// What the parts of Browser's tabs share: the tabs as they are, the stored
// files, and Browser's pages.

import type { CallAgent, StateRef, StateWriteFailed } from "@matter/sdk";
import type { Agents as MatterAgents, QuarkState } from "@matter/sdk/backend";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as FiberMap from "effect/FiberMap";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { Rows } from "../browser.js";
import { middleOf } from "../drawn.js";
import { logged, TabNotFound } from "../failures.js";
import type { History } from "../history.js";
import type { Choices, Download, Profile, SavedTab } from "../model.js";
import type { WebRect } from "../pages/model.js";
import type { Pages } from "../pages/pages.js";
import { type Tab, type TabsState, tabOf, withTab } from "./state.js";

/** Lines of an agent's log a tab keeps. */
export const LOG_KEPT = 40;

type Stored<A> = QuarkState<StateRef<A>, StateWriteFailed>;

export interface Core {
  readonly state: SubscriptionRef.SubscriptionRef<TabsState>;
  /** Browser's run: what Browser does of its own lives here. */
  readonly scope: Scope.Scope;
  /** Per-tab timer fibers that clear an agent's acting/working indicator once idle. */
  readonly lapses: FiberMap.FiberMap<string>;
  readonly pages: typeof Pages.Service;
  readonly history: typeof History.Service;
  readonly agents: typeof MatterAgents.Service;
  readonly profiles: Stored<{ profiles: Profile[] }>;
  readonly saved: Stored<{ tabs: SavedTab[] }>;
  /** The person's choices on Browser's own settings page (`choices.json`). */
  readonly choices: Stored<Choices>;
  /** Matter's rows of Browser's settings, each its value now. */
  readonly rows: Rows;
  readonly downloads: Stored<{ downloads: Download[] }>;
}

export const tabs = (core: Core) =>
  SubscriptionRef.get(core.state).pipe(Effect.map((state) => state.tabs));

export const need = (core: Core, id: string) =>
  SubscriptionRef.get(core.state).pipe(
    Effect.flatMap((state) => {
      const tab = tabOf(state, id);
      return tab ? Effect.succeed(tab) : Effect.fail(new TabNotFound());
    }),
  );

export const update = (core: Core, id: string, to: (tab: Tab) => Tab) =>
  SubscriptionRef.update(core.state, (state) => withTab(state, id, to));

/** The tab once `holds` is true of it; fails when it closes first. */
export const until = (core: Core, id: string, holds: (tab: Tab) => boolean) =>
  SubscriptionRef.changes(core.state).pipe(
    Stream.map((state) => tabOf(state, id)),
    Stream.filter((tab) => !tab || holds(tab)),
    Stream.runHead,
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.never,
        onSome: (tab) => (tab ? Effect.succeed(tab) : Effect.fail(new TabNotFound())),
      }),
    ),
  );

/** Tells an agent something in its conversation, as Browser's own word: one
 * that can't be told (gone, outside Matter) is logged. */
export const tell = (core: Core, agent: string, text: string) =>
  Effect.gen(function* () {
    const known: CallAgent | undefined = (yield* SubscriptionRef.get(core.state)).agents.get(agent);
    if (!known) return;
    yield* core.agents.tell(known, text).pipe(
      Effect.catch((failure) =>
        Effect.logInfo("An agent wasn't told").pipe(
          Effect.annotateLogs({ problem: logged(failure) }),
        ),
      ),
      Effect.forkIn(core.scope),
    );
  });

/** Adds a line to a tab's log of what agents did, and where it pointed. */
export const logLine = (core: Core, id: string, text: string, pointer?: WebRect) =>
  Clock.currentTimeMillis.pipe(
    Effect.flatMap((at) =>
      update(core, id, (tab) => ({
        ...tab,
        log: [...tab.log, { at, text }].slice(-LOG_KEPT),
        ...(pointer
          ? {
              pointer: { ...middleOf(pointer), at },
            }
          : {}),
      })),
    ),
  );
