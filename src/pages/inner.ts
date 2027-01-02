// What Browser's pages share among their parts: the pages there are, Matter's
// core, the person's answers, and Browser's own way to a page.
import type { WebFailed, WebHandle } from "@matter/sdk";
import type { Person, Quark } from "@matter/sdk/backend";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberHandle from "effect/FiberHandle";
import * as FiberSet from "effect/FiberSet";
import * as Option from "effect/Option";
import type * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { exactSite } from "../addresses.js";
import type { PageCore } from "../core.js";
import { emulate } from "../devtools/emulation.js";
import { DialogOpened, type Link, type LinkFailure, viewport } from "../devtools/link.js";
import { type Mirror, newDocument } from "../devtools/mirror.js";
import { attend, type ChromeIdentity, enable } from "../devtools/reads.js";
import { goTo } from "../devtools/steps.js";
import { logged, SurfaceGone } from "../failures.js";
import type { Grants } from "../grants.js";
import type { OwnCards } from "../own-cards.js";
import type { Agents } from "./agents.js";
import { closedDirectives, directivesOf, sameDirectives } from "./directives.js";
import type { PageEvent, PageState, WebDownload } from "./model.js";
import {
  drawnOf,
  endChanges,
  laidOutAt,
  type PageRecord,
  type Surface,
  stateOf,
  until,
} from "./surface.js";

export interface Inner {
  readonly core: typeof PageCore.Service;
  readonly grants: typeof Grants.Service;
  readonly person: typeof Person.Service;
  readonly quark: typeof Quark.Service;
  readonly ownCards: typeof OwnCards.Service;
  readonly agents: Agents;
  readonly surfaces: Ref.Ref<ReadonlyMap<WebHandle, Surface>>;
  /** Cards asking whether an agent may open a page not made yet: they stand
   * on the person's answers, as a page's consent cards do on its `changes`. */
  readonly opening: FiberSet.FiberSet;
  /** The cards up that ask about a site, each by its `siteKey`, and what closes it. */
  readonly siteCards: Ref.Ref<ReadonlyMap<Deferred.Deferred<void>, string>>;
  readonly events: PubSub.PubSub<PageEvent>;
  /** Matter's theme, as Browser's windows say it: the colour of its windows
   * (`#rrggbb`), which pictures are taken over. */
  readonly theme: Ref.Ref<{ readonly backdrop?: string }>;
  readonly downloads: Ref.Ref<DownloadsBy>;
  /** The sites the person answered Not now about in this run, as
   * `profile site`: their next card offers Block this site. Nothing stored. */
  readonly notNow: Ref.Ref<ReadonlySet<string>>;
  /** Sites' icons as data, by `profile address`: each read once in this run,
   * until its profile is cleared. */
  readonly icons: Map<string, Effect.Effect<string | undefined>>;
  /** Chromium's Chrome user-agent identity, read once per Browser run. */
  readonly identity: Ref.Ref<ChromeIdentity | undefined>;
}

/** Whose each download going on is, by its id, as its first word decided. */
export type DownloadsBy = ReadonlyMap<string, WebDownload["by"]>;

export const need = (inner: Inner, handle: WebHandle) =>
  Ref.get(inner.surfaces).pipe(
    Effect.flatMap((surfaces) => {
      const surface = surfaces.get(handle);
      return surface ? Effect.succeed(surface) : Effect.fail(new SurfaceGone());
    }),
  );

export const change = (surface: Surface, to: (record: PageRecord) => PageRecord) =>
  SubscriptionRef.update(surface.record, to);

/** Reads the page's own scale now (`src/drawn.ts`) and keeps it for the
 * windows to draw with: one read at a time, kept only for the document it
 * was asked of (the one its facts are said of, from its commit), so a reply
 * that comes after the page went on to another is dropped, as one that
 * isn't a scale is. Answers what it read of the page's view. */
export const readScale = (link: Link, surface: Surface) =>
  surface.scaling.withPermit(
    Effect.gen(function* () {
      const asked = (yield* SubscriptionRef.get(surface.record)).facts.doc;
      const view = yield* viewport(link);
      const { scale } = view;
      if (Number.isFinite(scale) && scale > 0)
        yield* change(surface, (record) =>
          record.facts.doc !== asked || (record.pageScale ?? 1) === scale
            ? record
            : { ...record, pageScale: scale },
        );
      return view;
    }),
  );

/** Updates the page's mirror, notifying `surface.record` only when one of
 * its reactive fields (dialog, passkey, fullscreen) actually changed. Reads
 * the current mirror when syncing `record` so a concurrent reset can never
 * be overwritten by a pre-yield snapshot. */
export const updateMirror = (surface: Surface, to: (mirror: Mirror) => Mirror) =>
  Ref.modify(surface.mirror, (before) => {
    const next = to(before);
    const reactiveChanged =
      next.dialog !== before.dialog ||
      next.passkey !== before.passkey ||
      next.fullscreen !== before.fullscreen;
    return [reactiveChanged, next] as const;
  }).pipe(
    Effect.flatMap((reactiveChanged) =>
      reactiveChanged
        ? Ref.get(surface.mirror).pipe(
            Effect.flatMap((current) =>
              change(surface, ({ dialog: _dialog, ...record }) => ({
                ...record,
                ...(current.dialog ? { dialog: current.dialog } : {}),
                passkey: current.passkey,
                fullscreen: current.fullscreen,
              })),
            ),
          )
        : Effect.void,
    ),
  );

const remember = (surface: Surface) => (to: (mirror: Mirror) => Mirror) =>
  Ref.update(surface.mirror, to);

/** Fails once the page's own dialog is open. */
const dialogOpened = (surface: Surface) =>
  SubscriptionRef.changes(surface.record).pipe(
    Stream.filter((record) => record.dialog !== undefined),
    Stream.runHead,
    Effect.andThen(Effect.fail(new DialogOpened())),
  );

/** How many links were made in this run: each names its page objects its own. */
let links = 0;

/** A link to the page that sends each command for `revisionOf` the page;
 * `refused` says what Matter's refusal of one is to the sender. */
export const linkTo = (
  inner: Inner,
  surface: Surface,
  revisionOf: Effect.Effect<string>,
  refused: (failure: WebFailed) => Effect.Effect<never, LinkFailure>,
): Link => ({
  send: <T>(method: string, params?: object) =>
    revisionOf.pipe(
      Effect.flatMap((expectedRevision) =>
        inner.core.dispatch(surface.handle, {
          expectedRevision,
          command: {
            kind: "cdp",
            method,
            ...(params ? { params: params as Record<string, unknown> } : {}),
          },
        }),
      ),
      Effect.map((answer) => answer as T),
      Effect.catch(refused),
    ),
  mirror: Ref.get(surface.mirror),
  remember: remember(surface),
  objects: `browser-${++links}`,
  dialogOpened: dialogOpened(surface),
  drawn: SubscriptionRef.get(surface.record).pipe(Effect.map(drawnOf)),
});

/** Browser's own link to a page, for what no one asked of it: each command
 * goes for the page as Matter last said it is. */
export const ownLink = (inner: Inner, surface: Surface, fallback: string): Link =>
  linkTo(
    inner,
    surface,
    SubscriptionRef.get(surface.record).pipe(
      Effect.map((record) => record.core?.revision ?? fallback),
    ),
    Effect.fail,
  );

/** Whether the person denied agents the site `url` is on, in `profile`. */
export const deniedIn = (inner: Inner, profile: string) =>
  inner.grants.answers.pipe(
    Effect.map((answers) => (url: string) => {
      const site = exactSite(url);
      return !!site && answers.get(profile, site, "agents") === false;
    }),
  );

export const pageState = (inner: Inner, surface: Surface): Effect.Effect<PageState> =>
  Effect.all([SubscriptionRef.get(surface.record), deniedIn(inner, surface.profile.id)]).pipe(
    Effect.map(([record, denied]) => stateOf(record, denied)),
  );

/** Has Matter apply the page's directives, as they follow from the page and
 * the person's answers now. When Matter refuses them, the page keeps none of
 * the person's permits rather than older ones, and an agent's page goes
 * nowhere by itself; the refusal still fails. */
const applyNow = (inner: Inner, surface: Surface) =>
  Semaphore.withPermit(
    surface.applying,
    Effect.gen(function* () {
      const record = yield* SubscriptionRef.get(surface.record);
      const directives = directivesOf(record, yield* inner.grants.answers, yield* inner.agents.now);
      const applied = yield* Ref.get(surface.configured);
      if (applied && sameDirectives(applied, directives)) return;
      yield* inner.core.configure(surface.handle, directives).pipe(
        Effect.tap(() => Ref.set(surface.configured, directives)),
        Effect.tapError(() =>
          Ref.set(surface.configured, undefined).pipe(
            Effect.andThen(
              Effect.ignore(
                inner.core.configure(surface.handle, closedDirectives(record, directives)),
              ),
            ),
          ),
        ),
      );
    }),
  );

/** Has Matter apply the page's directives and waits for it, as the page's own
 * work: whoever waits may end first (a call stopped, a stage ended), and
 * Matter still hears what follows from who holds the page. */
export const apply = (inner: Inner, surface: Surface) =>
  applyNow(inner, surface).pipe(Effect.forkIn(surface.scope), Effect.flatMap(Fiber.join));

/** Keeps Matter's directives in step with the page and the person's answers,
 * as Browser's own work in the page's scope: whatever changed them (a Sites
 * answer, a takeover) may end first, and what follows still goes. */
export const configure = (inner: Inner, surface: Surface) =>
  Effect.gen(function* () {
    const record = yield* SubscriptionRef.get(surface.record);
    if (!record.core?.attached) return;
    yield* applyNow(inner, surface).pipe(
      Effect.catch((failure) =>
        Effect.logWarning("A page's directives weren't set").pipe(
          Effect.annotateLogs({ problem: logged(failure) }),
        ),
      ),
      Effect.forkIn(surface.scope),
    );
  });

/** A load that failed, said on the page until another commits. One aborted
 * (a download, or another navigation taking its place) didn't fail. */
export const loadFailed = (surface: Surface, url: string, description: string) =>
  description === "net::ERR_ABORTED"
    ? Effect.void
    : change(surface, (record) => ({
        ...record,
        facts: { ...record.facts, loading: false, failed: { code: 0, description, url } },
      }));

/** How many times guest setup retries if Matter moves the guest's revision while
 * setup is in flight (e.g. Electron's initial about:blank did-navigate right after attach). */
const SETUP_RETRIES = 4;

const isStaleRevision = (failure: LinkFailure) =>
  failure._tag === "WEB_FAILED" && failure.reason === "WEB_STALE_REVISION";

/** Sets up the guest a window draws now, once, before anything else reaches
 * it: Matter's directives, the DevTools domains, the theme, and where the
 * page was meant to go. Browser's own, never the call's that saw it drawn. */
const setUp = (inner: Inner, surface: Surface, revision: string) => {
  const attempt = (expected: string): Effect.Effect<void, LinkFailure> =>
    Effect.gen(function* () {
      const link = linkTo(inner, surface, Effect.succeed(expected), Effect.fail);
      const { size, fit, driver, attended } = yield* SubscriptionRef.get(surface.record);
      // A page made for an agent loads as one that is seen.
      const seen = attended ?? driver.kind === "agent";
      const known = yield* Ref.get(inner.identity);
      // Directives, DevTools domains, init scripts, and any custom page size run
      // in one batch before the first navigation starts.
      const identity = yield* enable(link, known, [
        apply(inner, surface),
        ...(seen ? [attend(link)] : []),
        ...(typeof size === "object" ? [emulate(link, size, fit)] : []),
      ]);
      if (!known && identity) yield* Ref.set(inner.identity, identity);
      if (size === "unsure") yield* change(surface, (record) => laidOutAt(record, undefined));
      // Kept until the page commits there or fails to: a guest drawn anew
      // before then (a window restoring, the place that asks moving) is set up
      // again and goes there, never left blank and loading.
      const { pending } = yield* SubscriptionRef.get(surface.record);
      if (pending) {
        const going = yield* Effect.forkChild(goTo(link, pending), { startImmediately: true });
        yield* change(surface, (record) => ({
          ...record,
          setup: { state: "running", asked: true },
        }));
        const error = yield* Fiber.join(going);
        // The person may have gone elsewhere, or stopped it, meanwhile.
        if (error && (yield* SubscriptionRef.get(surface.record)).pending === pending) {
          yield* change(surface, ({ pending: _pending, ...record }) => record);
          yield* loadFailed(surface, pending, error);
        }
      }
      yield* change(surface, (record) => ({
        ...record,
        attended: record.attended ?? seen,
        setup: { state: "ready" },
      }));
    });

  return Effect.gen(function* () {
    let expected = (yield* SubscriptionRef.get(surface.record)).core?.revision ?? revision;
    for (let tries = 0; ; tries += 1) {
      const result = yield* Effect.result(attempt(expected));
      if (result._tag === "Success") return;
      if (!isStaleRevision(result.failure) || tries >= SETUP_RETRIES) {
        return yield* Effect.fail(result.failure);
      }
      const next = yield* until(
        surface,
        (record) => !record.core?.attached || record.core.revision !== expected,
      ).pipe(Effect.timeoutOption(2_000));
      if (Option.isNone(next)) return yield* Effect.fail(result.failure);
      if (!next.value.core?.attached) return;
      expected = next.value.core.revision;
    }
  }).pipe(
    Effect.catch((failure) =>
      Effect.logWarning("A page wasn't set up").pipe(
        Effect.annotateLogs({ problem: logged(failure) }),
        Effect.andThen(
          change(surface, (record) => ({ ...record, setup: { state: "failed", failure } })),
        ),
      ),
    ),
  );
};

/** Starts the set-up of the page's guest when it has one that isn't set up
 * and none is under way: a set-up that failed is tried again by whoever
 * needs the page next. */
export const setUpIfNeeded = (inner: Inner, surface: Surface) =>
  SubscriptionRef.modify(surface.record, (record) => {
    const revision = record.core?.attached ? record.core.revision : undefined;
    const due =
      revision !== undefined && record.setup.state !== "running" && record.setup.state !== "ready";
    if (!due) return [Option.none<string>(), record] as const;
    const { dialog: _dialog, ...rest } = record;
    return [
      Option.some(revision),
      { ...rest, setup: { state: "running" as const }, passkey: false, fullscreen: false },
    ] as const;
  }).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.void,
        onSome: (revision) =>
          Ref.update(surface.mirror, newDocument).pipe(
            Effect.andThen(FiberHandle.run(surface.settingUp, setUp(inner, surface, revision))),
            Effect.asVoid,
          ),
      }),
    ),
  );

/** A site in a profile, as cards and answers about it are told apart. */
export const siteKey = (profile: string, site: string) => `${profile} ${site}`;

/** The person allowed more, written: nothing that goes on ends for it, and
 * Matter hears what follows for each page. Where it is agents they always
 * allow, on `site` (its `siteKey`), the cards that ask about that site close,
 * and their agents ask anew, as their modes then say. */
export const answersAllow = (inner: Inner, site?: string) =>
  Effect.gen(function* () {
    for (const [close, asked] of yield* Ref.get(inner.siteCards))
      if (asked === site) yield* Deferred.succeed(close, undefined);
    for (const surface of (yield* Ref.get(inner.surfaces)).values())
      yield* configure(inner, surface);
  });

/** The person's answers changed otherwise: every change and consent card that stood on
 * them ends, and Matter hears what follows for each page. Whoever writes an
 * answer says so here once it is written, so what it ends has ended before
 * the writer goes on. */
export const answersChanged = (inner: Inner) =>
  FiberSet.clear(inner.opening).pipe(
    Effect.andThen(Ref.get(inner.surfaces)),
    Effect.flatMap((surfaces) =>
      Effect.forEach(
        surfaces.values(),
        (surface) => Effect.andThen(endChanges(surface), configure(inner, surface)),
        { discard: true },
      ),
    ),
  );
