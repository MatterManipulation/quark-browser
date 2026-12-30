// The agents that used Browser, as its tabs know them: kept to be told what
// the person did and to be handed notes, and shown at work in a tab while
// their calls run.
import type { CallAgent } from "@matter/sdk";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FiberMap from "effect/FiberMap";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { Core } from "./core.js";
import { ACTING_MS, handleOf, type TabsState, tabOf, WORKING_MS } from "./state.js";

/** Agents Browser remembers; the least lately heard go first. */
export const AGENTS_KEPT = 100;

/** An agent that called, kept so Browser can tell it what the person did:
 * nothing changes when it is the one heard last, as it is now. */
export const remember = (core: Core, agent: CallAgent) =>
  SubscriptionRef.updateSome(core.state, (all) => {
    let last: CallAgent | undefined;
    for (const each of all.agents.values()) last = each;
    if (Equal.equals(last, agent)) return Option.none();
    const agents = new Map(all.agents);
    agents.delete(agent.id);
    agents.set(agent.id, agent);
    while (agents.size > AGENTS_KEPT) {
      const oldest = agents.keys().next().value;
      if (oldest === undefined) break;
      agents.delete(oldest);
    }
    return Option.some({ ...all, agents });
  });

/** Counts a call in or out of a tab, while the tab is there: answers whether
 * it was there and whether all calls on it have now finished. */
const moved = (core: Core, tab: string, by: 1 | -1, ended?: number) =>
  SubscriptionRef.modifySome<TabsState, { readonly present: boolean; readonly idle: boolean }>(
    core.state,
    (all) => {
      if (!tabOf(all, tab))
        return [{ present: false, idle: false }, Option.none<TabsState>()] as const;
      const before = all.activity.get(tab) ?? { calls: 0, ended: 0 };
      const calls = Math.max(0, before.calls + by);
      const activity = new Map(all.activity).set(tab, {
        calls,
        ended: ended ?? before.ended,
      });
      return [{ present: true, idle: calls === 0 }, Option.some({ ...all, activity })] as const;
    },
  );

/** Refreshes the view for `tab` only if the tab still exists and no new call started. */
const nudgeIfIdle = (core: Core, tab: string) =>
  SubscriptionRef.updateSome(core.state, (all) => {
    const at = all.activity.get(tab);
    return tabOf(all, tab) && at && at.calls === 0 ? Option.some({ ...all }) : Option.none();
  });

/** Schedules at most one timer fiber per tab to refresh acting/working state
 * once idle, and to let its page rest when no agent works there any more and
 * no recording of it goes on. */
const lapse = (core: Core, tab: string) =>
  FiberMap.run(
    core.lapses,
    tab,
    Effect.sleep(ACTING_MS).pipe(
      Effect.andThen(nudgeIfIdle(core, tab)),
      Effect.andThen(Effect.sleep(WORKING_MS - ACTING_MS)),
      Effect.andThen(nudgeIfIdle(core, tab)),
      Effect.andThen(
        SubscriptionRef.changes(core.state).pipe(
          Stream.filter(({ recordings }) => {
            const recording = recordings.get(tab);
            return !recording || recording.atLimit === true || recording.ended !== undefined;
          }),
          Stream.runHead,
        ),
      ),
      Effect.flatMap((all) => {
        const at = Option.isSome(all) ? tabOf(all.value, tab) : undefined;
        const handle = at && handleOf(at);
        return handle ? core.pages.rest(handle) : Effect.void;
      }),
    ),
  );

/** Runs an agent's call on a tab, which shows the agent at work there while
 * it runs and a little after. A tab that isn't there (or closed meanwhile)
 * keeps nothing of it. */
export const during = <A, E, R>(core: Core, tab: string, work: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    FiberMap.remove(core.lapses, tab).pipe(Effect.andThen(moved(core, tab, 1))),
    () => work,
    () =>
      Effect.gen(function* () {
        const { present, idle } = yield* moved(core, tab, -1, yield* Clock.currentTimeMillis);
        if (present && idle) yield* lapse(core, tab);
      }),
  );
