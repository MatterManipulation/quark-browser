// Going somewhere: an agent's navigation waits for what it became; the
// person's is the page's to carry out once asked, so Stop, Back or another
// address can follow at once.
import type { WebHandle } from "@matter/sdk";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { Mirror } from "../devtools/mirror.js";
import { goBy, goTo, stopLoading } from "../devtools/steps.js";
import { LoadFailed, logged, NoHistory } from "../failures.js";
import { stoppedAt } from "../policy.js";
import type { Change } from "./authority.js";
import { type At, agentChanges, ownCarries, ownChanges } from "./enter.js";
import { change, deniedIn, type Inner, loadFailed } from "./inner.js";
import type { AgentActor, OwnActor, WebNavigated, WebNavigation } from "./model.js";
import { coming, type PageRecord, type Surface, until } from "./surface.js";

/** How long a navigation waits to commit before answering where the page is. */
export const COMMIT_MS = 15_000;
/** How long a navigation's answer waits for the page it reached to load, its title read. */
const LOAD_MS = 15_000;

/** What each navigation does, as a card names it. */
const NAVIGATED: Record<Exclude<WebNavigation["kind"], "url">, string> = {
  back: "go back",
  forward: "go forward",
  reload: "reload the page",
  stop: "stop the page loading",
};

const going = (to: WebNavigation): Change => ({
  what: to.kind === "url" ? `go to ${to.url}` : NAVIGATED[to.kind],
  ...(to.kind === "url" ? { to: to.url } : {}),
  leaves: to.kind === "url" || to.kind === "stop",
});

/** Where the page went on and its directives stopped it, as the agent hears it. */
export const stopped = (inner: Inner, surface: Surface, url: string) =>
  deniedIn(inner, surface.profile.id).pipe(
    Effect.flatMap((denied) => Effect.fail(stoppedAt({ url, denied: denied(url) }))),
  );

/** The page a navigation reached, as it says of itself: its status only when the server failed. */
const reached = (record: PageRecord, mirror: Mirror): WebNavigated => {
  const status = mirror.statuses.get(record.facts.url);
  return {
    outcome: "page",
    url: record.facts.url,
    title: record.facts.title,
    ...(status !== undefined && status >= 400 ? { status } : {}),
  };
};

/** Sends a navigation, and answers where Back or Forward goes; one that fails
 * at once (no such host) says so on the page. */
const send = (at: At, to: WebNavigation) =>
  Effect.gen(function* () {
    if (to.kind === "reload") {
      yield* at.command({ kind: "reload" });
      return undefined;
    }
    if (to.kind === "stop") {
      yield* stopLoading(at.link);
      // Chromium says nothing more of a load it was told to stop, least of
      // all of a page that hadn't come: the page is done loading here.
      yield* change(at.surface, (record) => ({
        ...record,
        starting: false,
        facts: { ...record.facts, loading: false },
      }));
      return undefined;
    }
    if (to.kind !== "url") {
      const back = yield* goBy(at.link, to.kind === "back" ? -1 : 1);
      return back ?? (yield* new NoHistory({ direction: to.kind }));
    }
    const error = yield* goTo(at.link, to.url);
    // Aborted is what a navigation that became a download says too.
    if (!error || error === "net::ERR_ABORTED") return undefined;
    yield* loadFailed(at.surface, to.url, error);
    return yield* new LoadFailed({ error });
  });

/** Starts a navigation for whom the page is held to: what it becomes (a
 * download, say) is theirs, as no input in the page started it. */
const start = (at: At, to: WebNavigation) =>
  change(at.surface, ({ blocked: _blocked, ...record }) => ({
    ...record,
    goingFor: record.holder,
  })).pipe(Effect.andThen(send(at, to)));

/** What a navigation sent from the page as `before` was became: the page it
 * reached, a download, or the page staying where it was. Back and Forward go
 * to `entry`, which a web app shows in the document it has. One the directives
 * stopped on its way (a redirect, a window it opened) fails, saying where. */
const outcome = (
  inner: Inner,
  surface: Surface,
  before: PageRecord,
  entry: string | undefined,
  downloaded: Effect.Effect<string>,
) =>
  Effect.gen(function* () {
    const now = SubscriptionRef.get(surface.record);
    const first = yield* Effect.raceFirst(
      until(
        surface,
        (record) =>
          record.core?.document !== before.core?.document ||
          record.blocked !== undefined ||
          (!record.starting && entry !== before.facts.url && record.facts.url === entry),
      ).pipe(Effect.map((record) => ({ record }))),
      downloaded.pipe(Effect.map((name) => ({ name }))),
    ).pipe(Effect.timeoutOption(COMMIT_MS));
    if (Option.isNone(first))
      return { outcome: "stayed", url: (yield* now).facts.url } satisfies WebNavigated;
    if ("name" in first.value)
      return {
        outcome: "download",
        name: first.value.name,
        url: (yield* now).facts.url,
      } satisfies WebNavigated;
    const { record } = first.value;
    if (record.blocked !== undefined && record.core?.document === before.core?.document)
      return yield* stopped(inner, surface, record.blocked);
    // Its title is read before its load ends: the answer is the new page's.
    yield* until(surface, (each) => !coming(each.facts) || !!each.dialog).pipe(
      Effect.timeoutOption(LOAD_MS),
    );
    const [loaded, mirror] = yield* Effect.all([now, Ref.get(surface.mirror)]);
    if (loaded.blocked !== undefined) return yield* stopped(inner, surface, loaded.blocked);
    return reached(loaded, mirror);
  });

/** Goes somewhere for an agent, and answers what it became. */
export const navigate = (inner: Inner, handle: WebHandle, to: WebNavigation, actor: AgentActor) =>
  agentChanges(inner, handle, actor, going(to), (at) =>
    Effect.scoped(
      Effect.gen(function* () {
        // Heard from before it is sent: a navigation that turns out to be a download.
        const happened = yield* PubSub.subscribe(at.surface.happened);
        const downloaded = Effect.gen(function* () {
          while (true) {
            const next = yield* PubSub.take(happened);
            if (next.kind === "download") return next.name;
          }
        });
        const entry = yield* start(at, to);
        if (to.kind === "stop") {
          const [record, mirror] = yield* Effect.all([
            SubscriptionRef.get(at.surface.record),
            Ref.get(at.surface.mirror),
          ]);
          return reached(record, mirror);
        }
        return yield* outcome(inner, at.surface, at.record, entry, downloaded);
      }),
    ),
  );

/** The person's navigation as the page carries it: what it becomes, a load
 * that failed too, shows on the page. */
const carried = (inner: Inner, surface: Surface, to: WebNavigation) =>
  ownCarries(inner, surface, (at) => start(at, to)).pipe(
    Effect.catch((failure) =>
      Effect.logInfo("The person's navigation didn't go on").pipe(
        Effect.annotateLogs({ problem: logged(failure) }),
      ),
    ),
  );

/** Goes somewhere for the person, and answers once the page has it to carry
 * out, never waiting for the page it leads to: Stop, Back or another address
 * can follow at once. The latest is the one the page carries: the one before
 * has ended by the time this is sent, so they reach the page in order. */
export const go = (inner: Inner, handle: WebHandle, to: WebNavigation, actor: OwnActor) =>
  ownChanges(inner, handle, actor, going(to), ({ surface }) =>
    FiberHandle.clear(surface.going).pipe(
      // Where a page that hasn't come was to go no longer stands.
      Effect.andThen(
        change(surface, ({ pending, ...record }) =>
          pending && !going(to).leaves ? { ...record, pending } : record,
        ),
      ),
      Effect.andThen(FiberHandle.run(surface.going, carried(inner, surface, to))),
      Effect.asVoid,
    ),
  );
