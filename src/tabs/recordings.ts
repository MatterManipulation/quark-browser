// A tab's recording, kept in one place, the tab's entry in Browser's state
// (`Recording`), written before Matter is asked so nothing Matter says of it
// is missed: whose it is, the person's from the window or an agent's from its
// tool, asked as its mode says. Stop takes the file and keeps it as a
// finished download: the person's Stop files it in their downloads folder,
// whoever started it; the agent's `stop`, in Browser's own for it to read.
// One Matter ended by itself (its page went to another document or closed,
// or it failed) keeps nothing, and the tab says so until the next.
import type { WebHandle } from "@matter/sdk";
import type { WebRecorder } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AlreadyRecording, NotRecording } from "../failures.js";
import type { Owner } from "../model.js";
import type { AgentActor } from "../pages/model.js";
import type { Core } from "./core.js";
import { need } from "./core.js";
import type { makeDownloads } from "./downloads.js";
import { handleFor } from "./life.js";
import { handleOf, type Recording, type TabsState } from "./state.js";

type Downloads = Effect.Success<ReturnType<typeof makeDownloads>>;

const withRecording = (
  all: TabsState,
  id: string,
  to: (was: Recording | undefined) => Recording | undefined,
): TabsState => {
  const recordings = new Map(all.recordings);
  const now = to(recordings.get(id));
  if (now) recordings.set(id, now);
  else recordings.delete(id);
  return { ...all, recordings };
};

/** Takes the tab's recording off, with its scope closed: Matter's recording,
 * if still going and not stopped, ends with nothing kept. */
const drop = (core: Core, id: string) =>
  SubscriptionRef.modify(core.state, (all) => [
    all.recordings.get(id),
    withRecording(all, id, () => undefined),
  ]).pipe(Effect.flatMap((was) => (was ? Scope.close(was.scope, Exit.void) : Effect.void)));

/** Starts recording the tab's page as `by`'s, Matter asked by `ask`. */
const start = <E, R>(
  core: Core,
  id: string,
  by: Owner,
  ask: (handle: WebHandle, scope: Scope.Scope) => Effect.Effect<WebRecorder, E, R>,
) =>
  Effect.gen(function* () {
    const handle = yield* handleFor(core, id);
    const scope = yield* Scope.fork(core.scope, "sequential");
    // One that records, or waits at its limit for Save, is never dropped for
    // a second Start: checked and replaced in one step, so nothing is lost.
    const [going, ended] = yield* SubscriptionRef.modify(
      core.state,
      (all): readonly [readonly [Recording | undefined, Recording | undefined], TabsState] => {
        const was = all.recordings.get(id);
        if (was && !was.ended) return [[was, undefined], all];
        const visit = all.tabs.find((tab) => tab.id === id)?.visit;
        return [
          [undefined, was],
          withRecording(all, id, () => ({ by, scope, ...(visit === undefined ? {} : { visit }) })),
        ];
      },
    );
    if (going) {
      yield* Scope.close(scope, Exit.void);
      return yield* new AlreadyRecording({ whose: going.by.kind, waiting: !!going.atLimit });
    }
    if (ended) yield* Scope.close(ended.scope, Exit.void);
    const recorder = yield* ask(handle, scope).pipe(Effect.onError(() => drop(core, id)));
    yield* SubscriptionRef.update(core.state, (all) =>
      withRecording(all, id, (was) => (was && !was.ended ? { ...was, recorder } : was)),
    );
  });

/** Stops the tab's recording and keeps its file as a finished download, in
 * the folder of whoever stops it. */
const stop = (core: Core, downloads: Downloads, id: string, as: Owner) =>
  Effect.gen(function* () {
    const tab = yield* need(core, id);
    const going = (yield* SubscriptionRef.get(core.state)).recordings.get(id);
    if (!going?.recorder || going.ended) return yield* new NotRecording();
    const file = yield* core.pages.stopped(going.recorder).pipe(Effect.ensuring(drop(core, id)));
    return yield* downloads.recorded(file, { id, url: tab.url }, as);
  });

/** Matter ended the page's recording by itself: at its limit it waits for
 * Stop; otherwise nothing was kept. */
const ended = (core: Core, handle: WebHandle, reason: "limit" | "page-ended" | "failed") =>
  Effect.gen(function* () {
    const scope = yield* SubscriptionRef.modify(core.state, (all) => {
      const tab = all.tabs.find((each) => handleOf(each) === handle);
      const was = tab && all.recordings.get(tab.id);
      if (!tab || !was) return [undefined, all] as const;
      if (reason === "limit")
        return [undefined, withRecording(all, tab.id, () => ({ ...was, atLimit: true }))] as const;
      const { recorder: _gone, ...rest } = was;
      return [was.scope, withRecording(all, tab.id, () => ({ ...rest, ended: reason }))] as const;
    });
    if (scope) yield* Scope.close(scope, Exit.void);
  });

/** The tab's page was closed as Browser stops (Matter quitting): a
 * recording that ended with it, or still going, was cut off by the quit,
 * which the tab says after the restart. Matter ends the recording with the
 * page before it says the page closed. */
const cutOffByQuit = (core: Core, id: string) =>
  SubscriptionRef.update(core.state, (all) =>
    withRecording(all, id, (was) =>
      was && (!was.ended || was.ended === "page-ended") ? { ...was, ended: "quit" } : was,
    ),
  );

/** Takes a closing tab's recording with it. */
export const dropRecording = drop;

export const makeRecordings = (core: Core, downloads: Downloads) => ({
  /** The person's recording, from Browser's window. */
  start: (id: string) =>
    start(core, id, { kind: "person" }, (handle, scope) => core.pages.record(handle, scope)),
  /** An agent's recording of its own tab, asked as its mode says. */
  startFor: (id: string, actor: AgentActor) =>
    start(
      core,
      id,
      { kind: "agent", agent: { id: actor.agent.id, name: actor.name } },
      (handle, scope) => core.pages.agentRecord(handle, scope, actor),
    ),
  /** Whose recording of the tab is going, if any. */
  by: (id: string) =>
    Effect.map(SubscriptionRef.get(core.state), (all) => {
      const going = all.recordings.get(id);
      return going && !going.ended ? going.by : undefined;
    }),
  stop: (id: string, as: Owner) => stop(core, downloads, id, as),
  ended: (handle: WebHandle, reason: "limit" | "page-ended" | "failed") =>
    ended(core, handle, reason),
  cutOffByQuit: (id: string) => cutOffByQuit(core, id),
});
