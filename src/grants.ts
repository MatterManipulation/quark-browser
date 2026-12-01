// The person's answers about sites, per profile: whether agents may act on a
// site, and what its pages may use. The stored file is the one truth: an
// answer is in force once it is written, and a write that fails leaves the
// answers as they were and fails whoever gave it. Allow for this task is an
// answer too, held here in memory for one agent: forgetting a site (Ask
// again) or a profile ends both kinds together.
import type { StateWriteFailed } from "@matter/sdk";
import { State } from "@matter/sdk/backend";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { GRANT_KINDS, type Grant, type GrantKind, type GrantsFile } from "./model.js";
import { browserStorage } from "./service.js";

/** The person's answers, as everything that decides by them reads them at once. */
export interface Answers {
  /** The answer for `kind` on `site`, or undefined when never given. */
  readonly get: (profile: string, site: string, kind: GrantKind) => boolean | undefined;
  /** Whether the person allowed `agent` to work on `site` for its task. */
  readonly forTask: (agent: string, profile: string, site: string) => boolean;
  /** The sites the person allowed `agent` for its task in `profile`. */
  readonly taskSites: (agent: string, profile: string) => readonly string[];
  readonly list: (profile: string) => readonly Grant[];
}

/** Sites the person allowed an agent for its task, by agent, as `profile site`. */
type Tasks = ReadonlyMap<string, ReadonlySet<string>>;

const answersOf = (file: GrantsFile, tasks: Tasks): Answers => ({
  get: (profile, site, kind) => file.profiles[profile]?.[site]?.[kind],
  forTask: (agent, profile, site) => tasks.get(agent)?.has(`${profile} ${site}`) ?? false,
  taskSites: (agent, profile) =>
    [...(tasks.get(agent) ?? [])]
      .filter((each) => each.startsWith(`${profile} `))
      .map((each) => each.slice(profile.length + 1)),
  list: (profile) =>
    Object.entries(file.profiles[profile] ?? {}).flatMap(([site, kinds]) =>
      GRANT_KINDS.flatMap((kind) =>
        kinds[kind] === undefined ? [] : [{ profile, site, kind, allowed: kinds[kind] }],
      ),
    ),
});

/** `tasks` without what agents were allowed for their tasks in `profile`, on
 * `site` or every site. */
const withoutTasks = (tasks: Tasks, profile: string, site?: string): Tasks =>
  new Map(
    [...tasks].map(([agent, sites]) => [
      agent,
      new Set(
        [...sites].filter((each) =>
          site === undefined ? !each.startsWith(`${profile} `) : each !== `${profile} ${site}`,
        ),
      ),
    ]),
  );

export class Grants extends Context.Service<
  Grants,
  {
    /** The answers in force now. */
    readonly answers: Effect.Effect<Answers>;
    /** Each change of the answers, an agent's for its task included. */
    readonly changes: Stream.Stream<void>;
    /** Records an answer: in force once written. */
    readonly set: (
      profile: string,
      site: string,
      kind: GrantKind,
      allowed: boolean,
    ) => Effect.Effect<void, StateWriteFailed>;
    /** Forgets an answer, an agent's for its task included: the site is asked about again. */
    readonly forget: (
      profile: string,
      site: string,
      kind: GrantKind,
    ) => Effect.Effect<void, StateWriteFailed>;
    /** Forgets every answer of a profile, as clearing or removing it does. */
    readonly forgetProfile: (profile: string) => Effect.Effect<void, StateWriteFailed>;
    /** The person allowed `agent` to work on `site` for the rest of its task. */
    readonly allowForTask: (agent: string, profile: string, site: string) => Effect.Effect<void>;
    /** The agent is gone: what was allowed for its task is over. */
    readonly endTask: (agent: string) => Effect.Effect<void>;
  }
>()("@browser/Grants") {
  static readonly layer = Layer.effect(
    Grants,
    Effect.gen(function* () {
      const stored = yield* State.stored(browserStorage.grants, {
        file: "grants.json",
        initial: { profiles: {} },
      });
      const tasks = yield* SubscriptionRef.make<Tasks>(new Map());
      return Grants.of({
        answers: Effect.all([stored.get, SubscriptionRef.get(tasks)]).pipe(
          Effect.map(([file, held]) => answersOf(file, held)),
        ),
        // Each source says its value now first, which is no change.
        changes: Stream.merge(
          Stream.drop(stored.changes, 1),
          Stream.drop(SubscriptionRef.changes(tasks), 1),
        ).pipe(Stream.map(() => undefined)),
        set: (profile, site, kind, allowed) =>
          stored.change((file) => {
            const sites = file.profiles[profile] ?? {};
            sites[site] = { ...sites[site], [kind]: allowed };
            file.profiles[profile] = sites;
          }),
        forget: Effect.fn(function* (profile, site, kind) {
          if (kind === "agents")
            yield* SubscriptionRef.update(tasks, (held) => withoutTasks(held, profile, site));
          yield* stored.change((file) => {
            const kinds = file.profiles[profile]?.[site];
            if (!kinds) return;
            delete kinds[kind];
            if (!Object.keys(kinds).length) delete file.profiles[profile]?.[site];
          });
        }),
        forgetProfile: Effect.fn(function* (profile) {
          yield* SubscriptionRef.update(tasks, (held) => withoutTasks(held, profile));
          yield* stored.change((file) => {
            delete file.profiles[profile];
          });
        }),
        allowForTask: (agent, profile, site) =>
          SubscriptionRef.update(tasks, (held) =>
            new Map(held).set(agent, new Set(held.get(agent)).add(`${profile} ${site}`)),
          ),
        endTask: (agent) =>
          SubscriptionRef.update(tasks, (held) => {
            const left = new Map(held);
            left.delete(agent);
            return left;
          }),
      });
    }),
  );
}
