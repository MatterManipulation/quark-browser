// The agents Browser's pages have heard from: how the person lets each work
// now, as Matter last said, and its life, which everything asked for it, on
// any page or for an open, ends with.
import type { AgentAccess, CallAgent, CallAgentChange } from "@matter/sdk";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberSet from "effect/FiberSet";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";

/** How many departed agents Browser keeps refusing. */
const GONE_KEPT = 1_024;

const ACCESS_RANK: Record<AgentAccess, number> = { asks: 0, decides: 1, own: 2 };

interface Heard {
  readonly access: AgentAccess;
  /** Whether Matter asks the person before the agent's changing tool calls
   * in Asks before each change: it does for the agents it runs. One outside
   * Matter has no card of Matter's, and one known only by a change of its
   * mode is taken as such until a call of its says who it is. */
  readonly matterAsks: boolean;
  /** What works for the agent: ended once, when it is gone. */
  readonly life: FiberSet.FiberSet;
  readonly end: Effect.Effect<void>;
}

interface State {
  readonly heard: ReadonlyMap<string, Heard>;
  /** Agents gone, oldest first: one named here is never heard again. */
  readonly gone: readonly string[];
}

/** What pages decide by of the agents, read at once. */
export interface AgentsNow {
  /** How the agent works, or nothing for one Browser never heard of, which asks each time. */
  readonly access: (agent: string) => AgentAccess | undefined;
  /** Whether Matter's own card stands before the agent's changing tool calls
   * in Asks before each change. */
  readonly matterAsks: (agent: string) => boolean;
  readonly gone: (agent: string) => boolean;
}

/** A life of its own scope in Browser's run, so the set goes with the agent. */
const born = (run: Scope.Scope, access: AgentAccess, matterAsks: boolean) =>
  Effect.gen(function* () {
    const scope = yield* Scope.fork(run, "sequential");
    const life = yield* FiberSet.make().pipe(Scope.provide(scope));
    return { access, matterAsks, life, end: Scope.close(scope, Exit.void) } satisfies Heard;
  });

/** Keeps `access` for an agent not heard before; one heard, or gone, is left as it is. */
const first = Effect.fn(function* (
  run: Scope.Scope,
  state: Ref.Ref<State>,
  agent: string,
  access: AgentAccess,
  matterAsks: boolean,
) {
  const known = yield* Ref.get(state);
  if (known.heard.has(agent) || known.gone.includes(agent)) return;
  const made = yield* born(run, access, matterAsks);
  yield* Ref.update(state, (now) => ({
    ...now,
    heard: new Map(now.heard).set(agent, made),
  }));
});

/** Matter's word on an agent: its mode changed, or it is gone, when
 * everything asked for it ends before this answers. */
const changed = Effect.fn(function* (
  run: Scope.Scope,
  state: Ref.Ref<State>,
  change: CallAgentChange,
) {
  if (!("gone" in change)) {
    yield* first(run, state, change.agent, change.access, false);
    yield* Ref.update(state, (now) => {
      const heard = now.heard.get(change.agent);
      return heard
        ? {
            ...now,
            heard: new Map(now.heard).set(change.agent, { ...heard, access: change.access }),
          }
        : now;
    });
    return;
  }
  const end = yield* Ref.modify(state, (now) => {
    const heard = new Map(now.heard);
    const was = heard.get(change.agent);
    heard.delete(change.agent);
    return [was?.end, { heard, gone: [...now.gone, change.agent].slice(-GONE_KEPT) }] as const;
  });
  if (end) yield* end;
});

export const makeAgents = Effect.gen(function* () {
  const run = yield* Effect.scope;
  const state = yield* Ref.make<State>({ heard: new Map(), gone: [] });
  return {
    now: Ref.get(state).pipe(
      Effect.map(
        (now): AgentsNow => ({
          access: (agent) => now.heard.get(agent)?.access,
          matterAsks: (agent) => now.heard.get(agent)?.matterAsks === true,
          gone: (agent) => now.gone.includes(agent),
        }),
      ),
    ),
    /** How an agent works, as its call says: Matter tells of every change,
     * and a later call may have begun before a downgrade so calls never widen
     * cached access — but a narrower access on a call applies immediately
     * alongside `matterAsks` so a downgraded call never passes under cached
     * wider access. Answers whether the call narrowed cached access. */
    hear: (agent: CallAgent) =>
      Effect.gen(function* () {
        const matterAsks = agent.kind !== "outside" || agent.matterAsks === true;
        yield* first(run, state, agent.id, agent.access, matterAsks);
        return yield* Ref.modify(state, (now) => {
          const heard = now.heard.get(agent.id);
          if (!heard) return [false, now] as const;
          const narrowed = ACCESS_RANK[agent.access] < ACCESS_RANK[heard.access];
          const nextAccess = narrowed ? agent.access : heard.access;
          // If the call carried wider (stale) access than what Browser enforces,
          // Matter did not show its Asks before each change card for it.
          const nextMatterAsks =
            ACCESS_RANK[agent.access] > ACCESS_RANK[nextAccess] ? false : matterAsks;
          if (nextAccess === heard.access && nextMatterAsks === heard.matterAsks)
            return [false, now] as const;
          return [
            narrowed,
            {
              ...now,
              heard: new Map(now.heard).set(agent.id, {
                ...heard,
                access: nextAccess,
                matterAsks: nextMatterAsks,
              }),
            },
          ] as const;
        });
      }),
    /** The agent's life, for work asked for it to join: none once it is gone. */
    lifeOf: (agent: string) => Ref.get(state).pipe(Effect.map((now) => now.heard.get(agent)?.life)),
    changed: (change: CallAgentChange) => changed(run, state, change),
  };
});
export type Agents = Effect.Success<typeof makeAgents>;
