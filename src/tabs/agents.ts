// The agents that used Browser, as its tabs know them: kept to be told what
// the person did and to be handed notes, and shown at work in a tab while
// their calls run.
import type { CallAgent } from "@matter/sdk";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { Core } from "./core.js";
import { ACTING_MS, type TabsState, tabOf, WORKING_MS } from "./state.js";

/** Agents Browser remembers; the least lately heard go first. */
export const AGENTS_KEPT = 100;

/** An agent that called, kept so Browser can tell it what the person did:
 * nothing changes when it is the one heard last, as it is now. */
export const remember = (core: Core, agent: CallAgent) =>
  SubscriptionRef.updateSome(core.state, (all) => {
    if (Equal.equals([...all.agents.values()].at(-1), agent)) return Option.none();
    const agents = new Map(all.agents);
    agents.delete(agent.id);
    agents.set(agent.id, agent);
    return Option.some({ ...all, agents: new Map([...agents].slice(-AGENTS_KEPT)) });
  });

/** Counts a call in or out of a tab, while the tab is there: answers whether it was. */
const moved = (core: Core, tab: string, by: 1 | -1, ended?: number) =>
  SubscriptionRef.modifySome(core.state, (all) => {
    if (!tabOf(all, tab)) return [false, Option.none<TabsState>()] as const;
    const before = all.activity.get(tab) ?? { calls: 0, ended: 0 };
    const activity = new Map(all.activity).set(tab, {
      calls: Math.max(0, before.calls + by),
      ended: ended ?? before.ended,
    });
    return [true, Option.some({ ...all, activity })] as const;
  });

/** Says the tabs again once what they show of an agent at work has lapsed. */
const lapse = (core: Core, after: number) =>
  Effect.sleep(after).pipe(
    Effect.andThen(SubscriptionRef.update(core.state, (all) => ({ ...all }))),
    Effect.forkIn(core.scope),
  );

/** Runs an agent's call on a tab, which shows the agent at work there while
 * it runs and a little after. A tab that isn't there (or closed meanwhile)
 * keeps nothing of it. */
export const during = <A, E, R>(core: Core, tab: string, work: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    moved(core, tab, 1),
    () => work,
    () =>
      Effect.gen(function* () {
        if (!(yield* moved(core, tab, -1, yield* Clock.currentTimeMillis))) return;
        yield* lapse(core, ACTING_MS);
        yield* lapse(core, WORKING_MS);
      }),
  );
