// What Browser's agent tools share: Browser itself, and the reads each tab's
// agent has taken of its pages, with the refs those reads named.
import type { CallAgent } from "@matter/sdk";
import { Call } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import type { Browser } from "../browser.js";
import { NoCaller, RefUnknown } from "../failures.js";
import { agentName } from "../model.js";
import type { AgentActor } from "../pages/model.js";
import { coming } from "../pages/surface.js";
import { stoppedAt } from "../policy.js";
import { naming, nodeNamed, type PageRefs } from "../reading.js";
import { pageOf } from "../tabs/state.js";
import { afterRead, pageKey, type Reading, type Reads, withReading } from "./reads.js";

/** The most a call waits for a page to load, or to be `usable`, before reading
 * it as it is: a little past the longest that takes, so its title is read.
 * Never a failure: the call's own deadline and cancellation bound every other
 * wait. */
export const LOAD_WAIT_MS = 16_000;

export interface Inner {
  readonly browser: typeof Browser.Service;
  readonly reads: Ref.Ref<Reads>;
}

/** The agent behind the call, as Matter stamped it: never an input's word. */
const caller = Effect.gen(function* () {
  const { agent } = yield* Call;
  return agent ?? (yield* new NoCaller());
});
export const actorOf = (agent: CallAgent): AgentActor => ({
  kind: "agent",
  agent,
  name: agentName(agent),
});

/** The agent calling, kept to tell it things later. */
export const who = (inner: Inner) =>
  Effect.gen(function* () {
    const agent = yield* caller;
    yield* inner.browser.remember(agent);
    return actorOf(agent);
  });

/** The tab's page for an agent's call, a window opened to draw it when
 * none of Browser's is open. A page another call is making, and a page on
 * its way, are waited on for as long as the call goes on, and read or
 * acted on once it has come, never as its blank start. */
export const handleOf = Effect.fn(function* (inner: Inner, tab: string) {
  yield* inner.browser.windowFor(tab);
  const handle = yield* inner.browser.handleFor(tab);
  yield* inner.browser.arrived(tab);
  return handle;
});

/** The tab's page went on to a site the directives stopped (a redirect,
 * or a window it opened): the call fails, naming it, and the agent opens
 * it itself if it needs it. */
export const stoppedIn = Effect.fn(function* (inner: Inner, tab: string) {
  const blocked = pageOf(yield* inner.browser.need(tab))?.blocked;
  if (blocked) return yield* stoppedAt(blocked, tab);
});

/** Until the page is done loading or usable, or its dialog holds it,
 * LOAD_WAIT_MS at most. */
export const loaded = (inner: Inner, tab: string) =>
  inner.browser
    .until(tab, (each) => {
      const page = pageOf(each);
      return each.page.state !== "waking" && !(page && coming(page) && !page.dialog);
    })
    .pipe(Effect.timeoutOption(LOAD_WAIT_MS), Effect.asVoid);

/** The tab's reading of the document it shows now, for its refs: none
 * when its last read was of another document. */
export const current = Effect.fn(function* (inner: Inner, tab: string) {
  const reading = (yield* Ref.get(inner.reads)).readings.get(tab);
  return reading && reading.document === (yield* inner.browser.need(tab)).document
    ? reading
    : undefined;
});

/** Writes a read with the refs of `reading`'s page, naming what it shows. */
export const written = <A>(
  inner: Inner,
  tab: string,
  reading: Reading,
  write: (refs: PageRefs) => A,
) =>
  Ref.modify(inner.reads, (all) => {
    const [answer, names] = naming(all.naming, pageKey(tab, reading), write);
    return [answer, { ...all, naming: names }] as const;
  });

export const nodeOf = (inner: Inner, tab: string, reading: Reading | undefined) => (ref: string) =>
  Ref.get(inner.reads).pipe(
    Effect.flatMap((all) => {
      const node = reading && nodeNamed(all.naming, pageKey(tab, reading), ref);
      return node === undefined ? Effect.fail(new RefUnknown({ ref })) : Effect.succeed(node);
    }),
  );

/** Reads the tab's page, kept as the latest under a new id; or goes on in
 * `goOn`, a read of the document it still shows, which stays what it was. */
export const read = Effect.fn(function* (
  inner: Inner,
  tab: string,
  actor: AgentActor,
  extra: {
    logs?: boolean;
    image?: boolean;
    boxes?: boolean;
    goOn?: { id: string; reading: Reading } | undefined;
  } = {},
) {
  const handle = yield* handleOf(inner, tab);
  const seen = (yield* Ref.get(inner.reads)).readings.get(tab)?.seen ?? {
    console: 0,
    network: 0,
  };
  const { goOn } = extra;
  const kept = goOn?.reading.reads.get(goOn.id);
  const page = yield* inner.browser.pages.snapshot(
    handle,
    {
      // Only what `logs` hasn't shown, so a read counts only news.
      ...(extra.logs ? { consoleSince: seen.console, networkSince: seen.network } : {}),
      ...(extra.image ? { screenshot: true } : {}),
      ...(extra.boxes ? { boxes: true } : {}),
      ...(goOn && kept ? { goOn: { ...kept, document: goOn.reading.document } } : {}),
    },
    actor,
  );
  if (goOn && page.lines === kept?.lines)
    return { page, lines: page.lines, ...goOn, fresh: false, reused: true };
  const open = new Set((yield* inner.browser.tabs).map((each) => each.id));
  const taken = yield* Ref.modify(inner.reads, (all) =>
    afterRead(
      all,
      tab,
      {
        handle,
        document: page.document,
        url: page.url,
        lines: page.lines,
        leftOut: page.leftOut,
        frames: page.frames,
        scrollY: Math.round(page.viewport.scrollY),
      },
      open,
    ),
  );
  return { page, lines: page.lines, ...taken, reused: false };
});

/** Which read the tab's latest cursor goes on in: a first view's
 * (`viewed`), or one of its words, whole tree or `find` (`paging`): that of
 * `onlyIfLatest` alone, when given, as another read may have come since. */
export const goesOnIn = (
  inner: Inner,
  tab: string,
  which: Pick<Reading, "viewed" | "paging">,
  onlyIfLatest?: string,
) =>
  Ref.update(inner.reads, (all) =>
    withReading(all, tab, (each) =>
      onlyIfLatest && each.latest?.id !== onlyIfLatest ? each : { ...each, ...which },
    ),
  );
