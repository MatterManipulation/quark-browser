import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
// Browser's pages on stand-ins for what Matter gives a quark's run: its web
// core (`core.ts`), the person answering cards, stored state kept in memory,
// and Matter's word on agents. A card is answered when the test says, and a
// card that was ended is recorded as closed.
import {
  ActionUnconfirmed,
  type CallAgent,
  type CallAgentChange,
  Declined,
  PermissionOff,
  type StateRef,
  type StateWriteFailed,
} from "@matter/sdk";
import {
  Call,
  type Confirmation,
  Agents as MatterAgents,
  Person,
  Quark,
  type QuarkState,
  State,
  Windows,
} from "@matter/sdk/backend";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import { Grants } from "../src/grants.js";
import { OwnCards } from "../src/own-cards.js";
import type { AgentActor, PageEvent, PageState } from "../src/pages/model.js";
import { Pages } from "../src/pages/pages.js";
import { BUTTON, fakeCore } from "./core.js";

export const PROFILE = { id: "6f1c2a4e-1b7d-4c3a-9e2f-0a1b2c3d4e5f", kind: "persistent" as const };
/** The person pressing in Browser's window, and Browser's window acting on its own. */
export const PERSON = { kind: "person", press: true } as const;
export const WINDOW = { kind: "window" } as const;

/** An agent's click on a node of the page, the "Sign in" button unless said. */
export const click = (node = BUTTON) => ({ kind: "click" as const, target: { node } });

/** The failure `work` ends in, by its code. */
export const codeOf = <A, E extends { readonly code: string }, R>(work: Effect.Effect<A, E, R>) =>
  work.pipe(
    Effect.flip,
    Effect.map((failure) => failure.code),
  );
export const A = "https://a.test:443";
export const B = "https://b.test:443";

/** How the person answers a card: yes, yes by its second way, no, or
 * nothing (it closes unanswered); `value` is what they typed into one that asks. */
export type Answer = "confirmed" | "alternative" | "cancelled" | "closed" | { value: string };

/** A card the person was shown. */
export interface Card {
  readonly input: Confirmation & { alternative?: { label: string }; input?: { label: string } };
  /** Who asked: the call's caller, or Browser itself. */
  readonly as: "call" | "browser";
  /** It was ended before the person answered it. */
  closed: boolean;
  readonly answer: Deferred.Deferred<Answer>;
}

export const agent = (access: CallAgent["access"], id = "agent-one"): AgentActor => ({
  kind: "agent",
  agent: { id, kind: "matter", name: "Matter's agent", access },
  name: "Matter's agent",
});

/** A value as Matter's host checks a state's write: strictly, an unknown key
 * failing it, and a refused value the quark's bug, which dies with nothing
 * kept (`src/quark-host/quark-state.ts`). */
const checked = (ref: StateRef<unknown>, value: unknown) =>
  Schema.decodeUnknownEffect(ref.schema, { onExcessProperty: "error" })(value).pipe(
    Effect.catch((issue) =>
      Effect.die(new TypeError(`${ref.service}.${ref.member} can't hold that value: ${issue}`)),
    ),
  );

/** A state kept in memory, as `State.stored` and `State.memory` answer one;
 * `writing` runs as each write starts, and may fail it. */
const memoryState = (writing: Effect.Effect<void, StateWriteFailed>) => {
  const make = (ref: StateRef<unknown>, initial: unknown) =>
    Effect.gen(function* () {
      const value = yield* SubscriptionRef.make(structuredClone(initial));
      const write = (next: unknown) =>
        writing.pipe(
          Effect.andThen(checked(ref, next)),
          Effect.andThen(SubscriptionRef.set(value, next)),
        );
      return {
        ref,
        get: SubscriptionRef.get(value),
        set: write,
        change: (change: (draft: never) => void) =>
          SubscriptionRef.get(value).pipe(
            Effect.flatMap((now) => {
              const draft = structuredClone(now);
              change(draft as never);
              return write(draft);
            }),
          ),
        changes: SubscriptionRef.changes(value),
      } as unknown as QuarkState<never, StateWriteFailed>;
    });
  return State.of({
    stored: ((ref: StateRef<unknown>, options: { initial: unknown }) =>
      make(ref, options.initial)) as never,
    memory: ((ref: StateRef<unknown>, initial: unknown) => make(ref, initial)) as never,
  });
};

/** What Matter gives a quark's run, stood in for: the web core, the person
 * answering cards, state kept in memory, Matter's word on agents, and a data
 * folder of its own, gone with the test. */
export const run = Effect.gen(function* () {
  const core = fakeCore();
  const dataDir = yield* Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "browser-test-"))),
    (folder) => Effect.promise(() => rm(folder, { recursive: true, force: true })),
  );
  const asked: Card[] = [];
  /** The views Browser had Matter bring forward, in order. */
  const opened: { view: string; params: unknown }[] = [];
  /** Each card as it goes up, for a test to take in order. */
  const shown = yield* Queue.unbounded<Card>();
  const changes = yield* PubSub.unbounded<CallAgentChange>();
  const told: { to: "matter" | CallAgent; text: string }[] = [];
  const hooks = {
    /** Runs as each write of a stored state starts. */
    writing: Effect.void as Effect.Effect<void, StateWriteFailed>,
    /** Whether the person lets agents download. */
    allowed: new Set<string>(),
  };

  /** As Matter's: a card bound to an allowed action isn't shown while it is
   * off, and a yes given once it went off is refused. */
  const permitted = (input: Card["input"]) =>
    Effect.suspend(() => {
      const permission = (input as { permission?: string }).permission;
      return permission && !hooks.allowed.has(permission)
        ? Effect.fail(new PermissionOff({ permission }))
        : Effect.void;
    });
  const card = (as: Card["as"], input: Card["input"]) =>
    Effect.gen(function* () {
      yield* permitted(input);
      const up: Card = { input, as, closed: false, answer: yield* Deferred.make<Answer>() };
      asked.push(up);
      yield* Queue.offer(shown, up);
      const answer = yield* Deferred.await(up.answer).pipe(
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            up.closed = true;
          }),
        ),
      );
      if (answer === "cancelled") return yield* new Declined({});
      if (answer === "closed") return yield* new ActionUnconfirmed();
      yield* permitted(input);
      return answer;
    });
  const asker = (as: Card["as"]) => ({
    confirm: (input: Confirmation) => Effect.asVoid(card(as, input)),
    pick: (input: Confirmation & { alternative: { label: string } }) =>
      card(as, input).pipe(
        Effect.map((answer) =>
          answer === "alternative" ? ("alternative" as const) : ("confirm" as const),
        ),
      ),
    ask: (input: Confirmation & { input: { label: string } }) =>
      card(as, input).pipe(
        Effect.map((answer) => Redacted.make(typeof answer === "object" ? answer.value : "")),
      ),
  });
  const person = Person.of({ ...asker("call"), notify: () => Effect.void });
  const quark = Quark.of({
    ...asker("browser"),
    id: "browser",
    dataDir,
    background: (work) => Effect.forkDetach(Effect.scoped(work)),
    allowed: (permission) => Effect.sync(() => hooks.allowed.has(permission)),
  });
  const matterAgents = MatterAgents.of({
    open: () => Effect.die("Browser opens no agents"),
    list: Effect.succeed([]),
    options: () => Effect.die("Browser reads no engine options"),
    engines: Effect.die("Browser reads no engines"),
    statuses: Stream.never,
    tell: (to, text) => Effect.sync(() => void told.push({ to, text })),
    changes: Stream.fromPubSub(changes),
  });
  const windows = Windows.of({
    open: (view, params) => Effect.sync(() => void opened.push({ view: view.name, params })),
  });
  const layer = Layer.mergeAll(
    Layer.succeed(Windows, windows),
    Layer.succeed(Person, person),
    Layer.succeed(Quark, quark),
    Layer.succeed(MatterAgents, matterAgents),
    Layer.succeed(State, memoryState(Effect.suspend(() => hooks.writing))),
    core.layer,
  );

  /** Runs `work` as a call: an agent's, or the person's from Browser's window. */
  const calling = <A, E>(actor: AgentActor | "window", work: Effect.Effect<A, E, Call>) =>
    work.pipe(
      Effect.provideService(Call, {
        id: `call-${actor === "window" ? "window" : actor.agent.id}`,
        caller: actor === "window" ? { kind: "window" } : { kind: "agent" },
        agent: actor === "window" ? undefined : actor.agent,
        ownAgent: undefined,
        attach: () => Effect.void,
      }),
    );

  return {
    core,
    layer,
    dataDir,
    /** Every card shown so far, oldest first. */
    asked,
    /** The next card to go up, once it has. */
    card: Queue.take(shown),
    opened,
    told,
    hooks,
    calling,
    /** The person answers a card. */
    answer: (card: Card, answer: Answer) => Effect.asVoid(Deferred.succeed(card.answer, answer)),
    /** Matter's word on an agent. */
    agentChanged: (change: CallAgentChange) => Effect.asVoid(PubSub.publish(changes, change)),
  };
});

/** Browser's pages on the stand-ins. */
export const rig = Effect.gen(function* () {
  const stood = yield* run;
  const { core, calling } = stood;
  const context = yield* Layer.build(
    Pages.layer.pipe(
      Layer.provideMerge(Layer.mergeAll(Grants.layer, OwnCards.layer)),
      Layer.provideMerge(stood.layer),
    ),
  );
  const pages = Context.get(context, Pages);
  /** What pages asked of Browser's tabs, oldest first, heard from the start. */
  const events = yield* SubscriptionRef.make<readonly PageEvent[]>([]);
  yield* pages.events.pipe(
    Stream.runForEach((event) => SubscriptionRef.update(events, (all) => [...all, event])),
    Effect.forkScoped({ startImmediately: true }),
  );

  /** The page once `holds` is true of it. */
  const until = (handle: string, holds: (state: PageState) => boolean) =>
    pages.changes(handle).pipe(Stream.filter(holds), Stream.runHead, Effect.asVoid);
  const loaded = (handle: string) =>
    until(handle, (state) => !state.loading && state.url !== "").pipe(Effect.as(handle));

  return {
    ...stood,
    context,
    pages,
    grants: Context.get(context, Grants),
    until,
    /** What pages asked of Browser's tabs so far, once `holds` is true of it. */
    happened: (holds: (events: readonly PageEvent[]) => boolean) =>
      SubscriptionRef.changes(events).pipe(
        Stream.filter(holds),
        Stream.runHead,
        Effect.map((found) => (found._tag === "Some" ? found.value : [])),
      ),
    /** Everything the core said so far has been heard: its next word, a
     * change of the page's sound, is said and awaited. */
    heard: (handle: string) =>
      Effect.suspend(() => {
        const audible = !core.page(handle).state.audible;
        core.said(handle, { audible });
        return until(handle, (state) => state.audible === audible);
      }),
    /** A page the person opened, loaded. */
    made: (url = "https://a.test/") =>
      pages.create({ profile: PROFILE, url }).pipe(Effect.flatMap(loaded)),
    /** A page an agent opened, as its own tab, loaded. */
    opened: (actor: AgentActor, url = "https://a.test/") =>
      pages.create({ profile: PROFILE, url, agent: actor }).pipe(Effect.flatMap(loaded)),
    /** An agent opens a page of its own: the person's consent is asked as
     * its mode says, in the agent's call, then the page is made and loads. */
    opening: (actor: AgentActor, url = "https://a.test/") =>
      calling(actor, pages.consentToOpen(PROFILE, url, actor, Effect.void)).pipe(
        Effect.andThen(pages.create({ profile: PROFILE, url, agent: actor })),
        Effect.flatMap(loaded),
      ),
    state: (handle: string) => pages.state(handle),
    /** What the person answered about agents on a site. */
    answered: (site: string) =>
      Context.get(context, Grants).answers.pipe(
        Effect.map((answers) => answers.get(PROFILE.id, site, "agents")),
      ),
  };
});
export type Rig = Effect.Success<typeof rig>;

/** Runs `work` to its end with the test's clock running: time passes for
 * whatever in it waits on the clock (a page settling, a load awaited), as it
 * does in Matter. For work that ends by itself, never for one that waits on
 * the person. */
export const through = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  Effect.scoped(
    Effect.forever(TestClock.adjust("100 millis")).pipe(Effect.forkScoped, Effect.andThen(work)),
  );
