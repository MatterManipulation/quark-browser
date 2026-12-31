// What Matter says of Browser's pages, taken in order: each event changes the
// page's record, and ends what no longer stands.
import type {
  WebDownload as CoreDownload,
  WebEvent,
  WebHandle,
  WebSurfaceState,
} from "@matter/sdk";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as FiberMap from "effect/FiberMap";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as SubscriptionRef from "effect/SubscriptionRef";
import {
  holdsObjects,
  heard as mirrored,
  needsNothing,
  newDocument,
  newGuest,
} from "../devtools/mirror.js";
import { letGo, whereabouts } from "../devtools/reads.js";
import { contentQuiet } from "../devtools/steps.js";
import { menuOf } from "../menu.js";
import { downloadBy, driverAfter } from "../policy.js";
import { shortcutOf } from "../shortcuts.js";
import {
  change,
  configure,
  type Inner,
  ownLink,
  readScale,
  setUpIfNeeded,
  updateMirror,
} from "./inner.js";
import type { WebDownload, WebOpening } from "./model.js";
import { inspected, recordingEnded } from "./recording.js";
import { asked, requestEnded, syncCards } from "./requests.js";
import { coming, endChanges, endDrive, type PageRecord, type Surface } from "./surface.js";

/** New tabs one page may ask for in a stretch of time; past that it is refused. */
const OPENS = { count: 5, perMs: 10_000 };
/** How long a page may go on logging objects before it lets go of them all. */
const LOGGED_HELD = "1 second";
/** A page that moved to another address in its document is read once it is
 * done moving (one can at every step of a scroll), and again later: apps name
 * what they show a moment after they move, and nothing says so. */
const MOVED = { restMs: 250, namedMs: 1_000 };
/** Downloads whose owner Browser keeps while they go. */
const DOWNLOADS_HELD = 256;

/** Reads what the page says of itself now: its title and history, its
 * icon, and its scale. Said of the document it read, never of one that came
 * since; a page that moved on meanwhile is read again at its next load. */
const learn = (inner: Inner, surface: Surface) =>
  Effect.gen(function* () {
    const { core, facts } = yield* SubscriptionRef.get(surface.record);
    if (!core?.attached) return;
    const link = ownLink(inner, surface, core.revision);
    const { here, ...said } = yield* whereabouts(link);
    yield* change(surface, (record) =>
      record.facts.doc !== facts.doc
        ? record
        : {
            ...record,
            facts: {
              ...record.facts,
              ...(here ? { url: here.url, title: here.title } : {}),
              ...said,
            },
          },
    );
    // Read beside it: a held read never holds the page's load back.
    yield* Effect.forkIn(readScale(link, surface).pipe(Effect.ignore), surface.scope);
  }).pipe(Effect.ignore);

/** When agents read and act on a page that goes on loading: once what it still
 * waits for, `parsedMs` after its document is parsed, is nothing its content
 * needs (a picture that never answers), and that content has stayed for
 * `quietMs`; and whatever it does `committedMs` after it came. */
const USABLE = { parsedMs: 3_000, quietMs: 500, committedMs: 15_000 };

/** Whether the page shown now goes on loading for `ms`, with nothing else on its way. */
const stillLoads = (surface: Surface, doc: string | undefined, ms: number) =>
  Effect.gen(function* () {
    yield* Effect.sleep(ms);
    if ((yield* Ref.get(surface.mirror)).loaded) return false;
    const { starting, facts } = yield* SubscriptionRef.get(surface.record);
    return facts.doc === doc && !starting && coming(facts);
  });

/** The page is `usable`, its title read first, as at a load's end. */
const usable = (inner: Inner, surface: Surface, doc: string | undefined) =>
  learn(inner, surface).pipe(
    Effect.andThen(
      change(surface, (record) =>
        record.facts.doc === doc && !record.starting
          ? { ...record, facts: { ...record.facts, usable: true as const } }
          : record,
      ),
    ),
  );

/** Watches a page once its document is parsed, while it goes on loading: the
 * page itself is asked only once it waits for nothing it needs. */
const parsed = (inner: Inner, surface: Surface) =>
  Effect.gen(function* () {
    const { core, facts } = yield* SubscriptionRef.get(surface.record);
    const link = ownLink(inner, surface, core?.revision ?? "");
    const held = USABLE.parsedMs - USABLE.quietMs;
    let wait = held;
    // Where the network log was as the stretch watched began.
    let from: number | undefined;
    while (yield* stillLoads(surface, facts.doc, wait)) {
      wait = USABLE.quietMs;
      const mirror = yield* Ref.get(surface.mirror);
      const { cursor } = mirror.network;
      if (needsNothing(mirror, (yield* Clock.currentTimeMillis) - held)) {
        const quiet = yield* contentQuiet(link).pipe(Effect.catch(() => Effect.succeed(false)));
        if (quiet && from === cursor) return yield* usable(inner, surface, facts.doc);
        from = cursor;
      } else from = undefined;
    }
  });

/** Matter's word on a page. A guest drawn anew is blank, as moving a surface
 * loads it again: it is set up, and goes back where the page was. */
const coreSaid = (inner: Inner, surface: Surface, core: WebSurfaceState) =>
  Effect.gen(function* () {
    const was = (yield* SubscriptionRef.get(surface.record)).core;
    const anew = core.attached && !was?.attached;
    const docChanged = !!was && was.document !== core.document;
    // Reset mirror and directives before publishing `core.attached: true` so a
    // caller waiting in `ready()` never reads the previous guest's state.
    if (anew || !core.attached) {
      yield* Ref.update(surface.mirror, newGuest);
      yield* Ref.set(surface.configured, undefined);
    } else if (docChanged) {
      yield* Ref.update(surface.mirror, newDocument);
    }
    yield* change(surface, (record) => {
      const back =
        anew && was && !record.pending && /^https?:/.test(record.facts.url)
          ? { pending: record.facts.url }
          : {};
      const { dialog: _dialog, ...withoutDialog } = record;
      const base =
        anew || !core.attached || docChanged
          ? { ...withoutDialog, passkey: false, fullscreen: false }
          : record;
      return {
        ...base,
        ...back,
        core,
        setup: core.attached && !anew ? record.setup : { state: "none" as const },
      };
    });
    if (core.attached) yield* setUpIfNeeded(inner, surface);
    else yield* FiberHandle.clear(surface.settingUp);
  });

const committed = (record: PageRecord, url: string, document: string | undefined): PageRecord => {
  const { goingFor: _goingFor, blocked: _blocked, dialog: _dialog, pending, ...rest } = record;
  return {
    ...rest,
    // A blank guest's own commit is not the page arriving where it goes.
    ...(pending && url === "about:blank" ? { pending } : {}),
    starting: false,
    passkey: false,
    fullscreen: false,
    facts: {
      url,
      title: "",
      loading: true,
      canGoBack: record.facts.canGoBack,
      canGoForward: record.facts.canGoForward,
      ...(document ? { doc: document } : {}),
    },
  };
};

const navigation = (
  inner: Inner,
  surface: Surface,
  event: Extract<WebEvent, { type: "navigation" }>,
) =>
  Effect.gen(function* () {
    if (event.phase !== "commit")
      return yield* change(surface, ({ facts: { usable: _usable, ...facts }, ...record }) => ({
        ...record,
        starting: true,
        facts: { ...facts, loading: true },
      }));
    yield* Ref.update(surface.mirror, newDocument);
    yield* change(surface, (record) => committed(record, event.url, event.document));
    yield* configure(inner, surface);
    // Begun once Matter's state has come after this, with the page's new revision.
    const learning = yield* Effect.forkIn(learn(inner, surface), surface.scope);
    yield* FiberHandle.set(surface.learning, learning);
    yield* stillLoads(surface, event.document, USABLE.committedMs).pipe(
      Effect.flatMap((loads) => (loads ? usable(inner, surface, event.document) : Effect.void)),
      Effect.forkIn(surface.scope),
    );
  });

/** The person's own input in the page takes it over at once: a press, a tap
 * or a key. Scrolling to look isn't acting, and a trackpad goes on sending
 * wheels for seconds after a flick, so a wheel never takes a tab from an
 * agent: its reads aim again by ref. */
const input = (inner: Inner, surface: Surface, event: Extract<WebEvent, { type: "input" }>) =>
  Effect.gen(function* () {
    const before = yield* SubscriptionRef.get(surface.record);
    if (event.kind === "mouseWheel" && before.driver.kind === "agent") return;
    const took = before.driver.kind === "agent";
    yield* change(surface, (record) => ({
      ...record,
      holder: { kind: "person" },
      driver:
        record.driver.kind === "agent"
          ? driverAfter(record.driver, {
              take: {
                kind: "page",
                ...(event.kind ? { input: event.kind } : {}),
                ...(event.from ? { from: event.from } : {}),
              },
            })
          : record.driver,
    }));
    yield* took ? endDrive(surface) : endChanges(surface);
    if (took || before.holder.kind !== "person") yield* configure(inner, surface);
    yield* syncCards(inner, surface);
  });

/** A window the page asked for: at most a few in a stretch, each made from
 * the page as it was when it asked. */
const popup = (inner: Inner, surface: Surface, event: Extract<WebEvent, { type: "popup" }>) =>
  Effect.gen(function* () {
    yield* PubSub.publish(surface.happened, { kind: "popup", url: event.url });
    const now = yield* Clock.currentTimeMillis;
    const from = yield* SubscriptionRef.modify(surface.record, (record) => {
      const lately = record.opens.filter((at) => now - at < OPENS.perMs);
      if (lately.length >= OPENS.count) return [undefined, { ...record, opens: lately }] as const;
      const opening: WebOpening = {
        holder: record.holder,
        ...(record.driver.kind === "agent" ? { drives: record.driver.agent } : {}),
      };
      return [opening, { ...record, opens: [...lately, now] }] as const;
    });
    if (from)
      yield* PubSub.publish(inner.events, {
        type: "open",
        handle: event.handle,
        url: event.url,
        background: event.background,
        from,
      });
  });

/** Whose a download is, decided on its first word and kept until it ends:
 * the person's or an agent's when their input in the page, or Browser's own
 * navigation for them, started it; else nobody's for sure. */
const whose = (inner: Inner, surface: Surface | undefined, download: CoreDownload) =>
  Effect.gen(function* () {
    const known = (yield* Ref.get(inner.downloads)).get(download.id);
    if (known) return { by: known, first: false };
    const record = surface ? yield* SubscriptionRef.get(surface.record) : undefined;
    const holder = record?.goingFor ?? record?.holder ?? { kind: "person" as const };
    const verdict = downloadBy(
      download.gesture || record?.goingFor !== undefined,
      holder.kind === "agent" ? { kind: "agent", agent: holder.agent.id } : holder,
    );
    const by: WebDownload["by"] =
      verdict.kind === "agent" && holder.kind === "agent"
        ? { kind: "agent", agent: holder.agent }
        : verdict.kind === "person"
          ? verdict
          : { kind: "unknown" };
    yield* Ref.update(
      inner.downloads,
      (held) => new Map([...held, [download.id, by] as const].slice(-DOWNLOADS_HELD)),
    );
    return { by, first: true };
  });

const downloading = (inner: Inner, surface: Surface | undefined, download: CoreDownload) =>
  Effect.gen(function* () {
    const { by, first } = yield* whose(inner, surface, download);
    if (download.state !== "progressing")
      yield* Ref.update(inner.downloads, (held) => {
        const left = new Map(held);
        left.delete(download.id);
        return left;
      });
    if (surface) {
      // A navigation that turned out to be a download commits nothing: the
      // page stays as it was, and whoever waits on it hears what it became.
      yield* change(surface, ({ goingFor, ...record }) => ({
        ...record,
        ...(goingFor && !first ? { goingFor } : {}),
        ...(record.starting ? { starting: false, facts: { ...record.facts, loading: false } } : {}),
      }));
      if (first) yield* PubSub.publish(surface.happened, { kind: "download", name: download.name });
    }
    const { gesture: _gesture, path, ...rest } = download;
    yield* PubSub.publish(inner.events, {
      type: "download",
      download: { ...rest, by, ...(path ? { staged: path } : {}) },
    });
  });

/** Has the page let go of the objects it logged, a moment after the first, so
 * once for all that came with it; one at a time. A page that is busy answers
 * late or never, and Matter takes nothing more from Browser while it waits for
 * a command taken back to end: so this is nobody's to interrupt. */
const lettingGo = (inner: Inner, surface: Surface) =>
  Effect.gen(function* () {
    const time = Symbol();
    const { lettingGo: now } = yield* Ref.updateAndGet(surface.mirror, (mirror) =>
      mirror.lettingGo ? mirror : { ...mirror, lettingGo: time },
    );
    if (now !== time) return;
    yield* Effect.sleep(LOGGED_HELD).pipe(
      Effect.andThen(letGo(ownLink(inner, surface, ""))),
      Effect.exit,
      Effect.andThen(
        Ref.update(surface.mirror, (mirror) => {
          const { lettingGo, ...rest } = mirror;
          return lettingGo === time ? rest : mirror;
        }),
      ),
      Effect.forkDetach,
    );
  });

const devtools = (inner: Inner, surface: Surface, event: Extract<WebEvent, { type: "cdp" }>) =>
  Effect.gen(function* () {
    if (event.dropped) return;
    const now = yield* Clock.currentTimeMillis;
    const params = event.params as Readonly<Record<string, unknown>> | undefined;
    // High-frequency events (network, console) update only `surface.mirror`;
    // `surface.record` is notified only when dialog, passkey, or fullscreen changes.
    yield* updateMirror(surface, (mirror) => mirrored(mirror, event.method, params, now));
    if (holdsObjects(event.method, params)) yield* lettingGo(inner, surface);
    // The page moved in the same document (its script's history, a fragment),
    // which Matter commits nothing for and no load follows.
    if (event.method === "Page.navigatedWithinDocument") {
      const read = learn(inner, surface);
      return yield* FiberHandle.run(
        surface.learning,
        Effect.sleep(MOVED.restMs).pipe(
          Effect.andThen(read),
          Effect.andThen(Effect.sleep(MOVED.namedMs)),
          Effect.andThen(read),
        ),
      );
    }
    if (event.method === "Page.domContentEventFired")
      return yield* Effect.asVoid(Effect.forkIn(parsed(inner, surface), surface.scope));
    const { mainFrame, loaded } = yield* Ref.get(surface.mirror);
    const stopped = event.method === "Page.frameStoppedLoading" && params?.frameId === mainFrame;
    if (!stopped && event.method !== "Page.loadEventFired") return;
    const { starting, facts } = yield* SubscriptionRef.get(surface.record);
    // Where it was going came to nothing: the page it shows stays, and goes
    // on loading if it was.
    if (stopped && starting)
      return yield* change(surface, (record) => ({
        ...record,
        starting: false,
        facts: { ...record.facts, loading: !loaded },
      }));
    // Said right after the load event too, which it adds nothing to; with none
    // before it, the connection dropped midway.
    if (stopped && loaded) return;
    // The main frame's load ended: its title and history are read, and only
    // then is it loaded, so whoever waits for the load reads its title.
    const { doc } = facts;
    yield* learn(inner, surface).pipe(
      Effect.andThen(
        change(surface, (record) =>
          record.facts.doc === doc
            ? { ...record, facts: { ...record.facts, loading: false } }
            : record,
        ),
      ),
      Effect.forkIn(surface.scope),
    );
  });

/** A page is gone, by Matter's word or Browser's own: everything on it ends. */
export const gone = (inner: Inner, surface: Surface) =>
  Effect.gen(function* () {
    yield* Ref.update(inner.surfaces, (surfaces) => {
      if (surfaces.get(surface.handle) !== surface) return surfaces;
      const left = new Map(surfaces);
      left.delete(surface.handle);
      return left;
    });
    yield* endDrive(surface);
    yield* FiberMap.clear(surface.cards);
    yield* FiberHandle.clear(surface.settingUp);
  });

/** The page an event of Matter's is about. */
const pageOfEvent = (event: Exclude<WebEvent, { type: "request-ended" }>) =>
  event.type === "state"
    ? event.state.handle
    : event.type === "request"
      ? event.request.handle
      : event.type === "download"
        ? event.download.handle
        : event.handle;

/** An event about one of the pages Browser holds. */
const onPage = (
  inner: Inner,
  surface: Surface,
  handle: WebHandle,
  event: Exclude<WebEvent, { type: "request-ended" | "download" }>,
) =>
  Effect.gen(function* () {
    switch (event.type) {
      case "state":
        return yield* coreSaid(inner, surface, event.state);
      case "navigation":
        return yield* navigation(inner, surface, event);
      case "blocked":
        // Nothing comes in its place: the page is done loading, and whoever
        // waits on it hears where it tried to go.
        if (event.by !== "directive") return;
        return yield* change(surface, (record) => ({
          ...record,
          blocked: event.url,
          starting: false,
          facts: { ...record.facts, loading: false },
        }));
      case "input":
        return yield* input(inner, surface, event);
      case "popup":
        return yield* popup(inner, surface, event);
      case "request":
        return yield* asked(inner, surface, event.request);
      case "context-menu":
        return yield* PubSub.publish(inner.events, {
          type: "context-menu",
          handle,
          menu: menuOf(event),
        });
      case "shortcut": {
        const shortcut = shortcutOf(event, process.platform);
        if (shortcut) yield* PubSub.publish(inner.events, { type: "shortcut", handle, shortcut });
        return;
      }
      case "cdp":
        return yield* devtools(inner, surface, event);
      case "devtools":
        return yield* inspected(inner, surface, event.open);
      case "recording-ended":
        return yield* recordingEnded(inner, surface, event.reason);
      case "closed":
        yield* gone(inner, surface);
        return yield* PubSub.publish(inner.events, {
          type: "closed",
          handle,
          reason: event.reason,
        });
    }
  });

export const heard = (inner: Inner, event: WebEvent): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (event.type === "request-ended") return yield* requestEnded(inner, event.id);
    const handle = pageOfEvent(event);
    const surface = (yield* Ref.get(inner.surfaces)).get(handle);
    if (event.type === "download") return yield* downloading(inner, surface, event.download);
    if (!surface) return;
    return yield* onPage(inner, surface, handle, event);
  });
