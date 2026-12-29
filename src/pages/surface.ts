// One page as Browser's policy keeps it: an immutable record of everything
// its policy stands on, and the lifetimes of what works on it.
//
// What works on a page ends by being interrupted, never by checking a token.
// A page has two sets of fibers: `reads`, ended when who drives it changes,
// and `changes` (an agent's or the person's changes, and the consent cards
// asked for them), ended then too and also when the person touches the page
// or their answers change. A stage of an operation runs as a fiber of the
// sets it stands on (`during`); the fiber that ends a set is never in it.
import type {
  WebDirectives,
  WebHandle,
  WebProfile,
  WebRequestOfPage,
  WebSurfaceState,
} from "@matter/sdk";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberHandle from "effect/FiberHandle";
import type * as FiberMap from "effect/FiberMap";
import * as FiberSet from "effect/FiberSet";
import * as Option from "effect/Option";
import type * as PubSub from "effect/PubSub";
import type * as Ref from "effect/Ref";
import type * as Scope from "effect/Scope";
import type * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { siteOf } from "../addresses.js";
import type { LinkFailure } from "../devtools/link.js";
import type { Mirror } from "../devtools/mirror.js";
import { type Drawn, drawnOf as drawn } from "../drawn.js";
import type { PageSize } from "../sizes.js";
import type {
  PageState,
  WebDriver,
  WebHolder,
  WebPageDialog,
  WebPermissionWaiting,
} from "./model.js";

/** What a page says of itself, read through DevTools: where it is, its
 * title, whether it loads, its history, and a load that failed. */
export interface Facts {
  readonly url: string;
  readonly title: string;
  readonly loading: boolean;
  /** It still loads, and has for long enough to be read and acted on as it is (`usableIn`). */
  readonly usable?: true;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly favicon?: string;
  readonly failed?: { code: number; description: string; url: string };
  /** The document these say: a commit starts them afresh, so nothing of the
   * page before (its title, its failure) is ever said of this one. */
  readonly doc?: string;
}

/** Whether the guest a window draws is set up: its DevTools domains on, its
 * directives applied, and where it was meant to go asked for. */
export type Setup =
  | { readonly state: "none" }
  | { readonly state: "running" }
  | { readonly state: "ready" }
  | { readonly state: "failed"; readonly failure: LinkFailure };

/** Everything a page's policy stands on, replaced whole on each change. */
export interface PageRecord {
  readonly handle: WebHandle;
  readonly profile: WebProfile;
  /** Matter's last word on it: its guest, revision, document, zoom. */
  readonly core?: WebSurfaceState;
  readonly facts: Facts;
  /** The page's own dialog, while it waits for an answer. */
  readonly dialog?: WebPageDialog;
  /** A passkey request of the page's waits. */
  readonly passkey: boolean;
  /** The page is in full screen. */
  readonly fullscreen: boolean;
  readonly setup: Setup;
  readonly driver: WebDriver;
  /** Whom the page's own navigations, popups and downloads are held to. */
  readonly holder: WebHolder;
  /** Where a page that hasn't come goes once its guest is set up, until one
   * commits or nothing comes: a guest drawn anew meanwhile goes there too. */
  readonly pending?: string;
  /** The page's requests Matter holds for an answer, oldest first. */
  readonly asks: readonly WebRequestOfPage[];
  /** When the page asked for each of its latest new tabs. */
  readonly opens: readonly number[];
  /** A navigation started and not yet committed, which a download may end instead. */
  readonly starting: boolean;
  /** Whom Browser's own navigation was for (the person's typed address, an
   * agent's navigate), until it commits or turns out to be a download, whose
   * then that is: no input in the page started it. */
  readonly goingFor?: WebHolder;
  /** Where the page last tried to go and its directives stopped it, until it next commits. */
  readonly blocked?: string;
  /** Where an agent last acted, for the window to show. */
  readonly pointer?: { readonly x: number; readonly y: number; readonly at: number };
  /** The size it is laid out at in place of its window's, until it is cleared
   * or the page closes; a new guest takes it again. `unsure`: a change of it
   * failed and what was before couldn't be put back, until one is picked. */
  readonly size?: PageSize | "unsure";
  /** How much smaller than `size` the window showing it draws it, to fit. */
  readonly fit: number;
  /** The page's own scale (`src/drawn.ts`), as Browser last read it: after
   * each load, size or fit, and right before each agent's step and picture.
   * The page changes it unread when its script changes its viewport tag, or
   * the person pinches; the next of those reads catches up. None read: 1. */
  readonly pageScale?: number;
  /** Its inspector is open, as Matter's last `devtools` event said. */
  readonly inspector?: true;
}

/** What happens on a page that is no state of it, for an operation under way to hear. */
export type Happening =
  | { readonly kind: "download"; readonly name: string }
  | { readonly kind: "popup"; readonly url: string };

export interface Surface {
  readonly handle: WebHandle;
  readonly profile: WebProfile;
  readonly record: SubscriptionRef.SubscriptionRef<PageRecord>;
  /** Full DevTools event mirror (logs, requests, world, statuses); kept off
   * `record` so high-frequency network/console events never wake page subscribers. */
  readonly mirror: Ref.Ref<Mirror>;
  /** The page's own scope: closing it closes Matter's surface and ends everything here. */
  readonly scope: Scope.Scope;
  readonly reads: FiberSet.FiberSet;
  readonly changes: FiberSet.FiberSet;
  /** The set-up of the guest drawn now. */
  readonly settingUp: FiberHandle.FiberHandle;
  /** The navigation the page is carrying out (where it was meant to go, the
   * person's or an agent's): the latest alone. */
  readonly going: FiberHandle.FiberHandle;
  /** What makes the document shown `usable`, while it goes on loading. */
  readonly loads: FiberHandle.FiberHandle;
  /** The cards of the page's own requests, by request. */
  readonly cards: FiberMap.FiberMap<string>;
  readonly happened: PubSub.PubSub<Happening>;
  /** One at a time: Matter applies the page's directives in the order Browser computed them. */
  readonly applying: Semaphore.Semaphore;
  /** The directives Matter last applied to this guest, to skip unchanged re-applies. */
  readonly configured: Ref.Ref<WebDirectives | undefined>;
  /** One at a time: a change of the page's size or fit. */
  readonly sizing: Semaphore.Semaphore;
  /** One at a time: a read of the page's scale, so none answers after a later one. */
  readonly scaling: Semaphore.Semaphore;
}

/** `record` laid out at `size`, or at its window's with none. */
export const laidOutAt = (record: PageRecord, size: PageSize | undefined): PageRecord => {
  const { size: _size, ...rest } = record;
  return size ? { ...rest, size } : rest;
};

/** Whether a page is still to come: it loads, and isn't `usable` yet. */
export const coming = (page: Pick<Facts, "loading" | "usable">) => page.loading && !page.usable;

/** The page once nothing comes in its place. */
export const stays = ({ pending: _pending, ...record }: PageRecord): PageRecord => ({
  ...record,
  starting: false,
  facts: { ...record.facts, loading: false },
});

/** The record once `holds` is true of it. */
export const until = (surface: Surface, holds: (record: PageRecord) => boolean) =>
  SubscriptionRef.changes(surface.record).pipe(
    Stream.filter(holds),
    Stream.runHead,
    // The record's changes end only with Browser's run.
    Effect.flatMap(Option.match({ onNone: () => Effect.never, onSome: Effect.succeed })),
  );

/**
 * Runs `work` as a fiber of every set in `sets`, for as long as none of them
 * is ended: nothing when one was, whatever `work` was doing. Ending a set
 * interrupts its fibers at once and waits for them, so no step of `work`
 * follows what ended it.
 */
export const during = <A, E, R>(
  sets: readonly FiberSet.FiberSet[],
  work: Effect.Effect<A, E, R>,
): Effect.Effect<Option.Option<A>, E, R> =>
  Effect.scoped(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkScoped(work);
      for (const set of sets) yield* FiberSet.add(set, fiber);
      const exit = yield* Fiber.await(fiber);
      if (Exit.isSuccess(exit)) return Option.some(exit.value);
      if (Cause.hasInterruptsOnly(exit.cause)) return Option.none<A>();
      return yield* Effect.failCause(exit.cause);
    }),
  );

/** Ends what stood on the page not being touched: every change and consent card. */
export const endChanges = (surface: Surface) => FiberSet.clear(surface.changes);

/** Ends everything that stood on who drives the page. A navigation not sent
 * yet goes no further; one on its way comes whoever drives, and is heard out,
 * so that it failed shows on the page. */
export const endDrive = (surface: Surface) =>
  Effect.gen(function* () {
    yield* FiberSet.clear(surface.reads);
    yield* FiberSet.clear(surface.changes);
    const { starting, pending } = yield* SubscriptionRef.get(surface.record);
    if (!starting && !pending) yield* FiberHandle.clear(surface.going);
  });

/** A page as Browser's tabs read it. */
/** How the page is drawn now (`src/drawn.ts`). */
export const drawnOf = (record: PageRecord): Drawn =>
  drawn(
    {
      zoom: record.core?.zoom ?? 1,
      ...(typeof record.size === "object" ? { size: record.size } : {}),
      ...(record.pageScale !== undefined ? { pageScale: record.pageScale } : {}),
    },
    record.fit,
  );

export function stateOf(record: PageRecord, denied: (url: string) => boolean): PageState {
  const { core, facts } = record;
  // A request waits on show only while an agent drives: else its card is up.
  const waiting =
    record.driver.kind === "agent"
      ? record.asks.find((each) => each.kind !== "sign-in")
      : undefined;
  const permission: WebPermissionWaiting | undefined = waiting
    ? waiting.kind === "permission"
      ? { kind: "permission", permissions: waiting.permissions, site: waiting.site }
      : { kind: "external-app", site: siteOf(waiting.url) ?? waiting.url }
    : undefined;
  return {
    handle: record.handle,
    profile: record.profile,
    ...(core?.document ? { document: core.document } : {}),
    url: facts.url,
    title: facts.title,
    ...(facts.favicon ? { favicon: facts.favicon } : {}),
    loading: facts.loading,
    ...(facts.usable ? { usable: true as const } : {}),
    ...(record.starting ? { starting: true as const } : {}),
    canGoBack: facts.canGoBack,
    canGoForward: facts.canGoForward,
    zoom: core?.zoom ?? 1,
    shown: core?.shown ?? false,
    driver: record.driver,
    ...(facts.failed ? { failed: facts.failed } : {}),
    ...(record.blocked ? { blocked: { url: record.blocked, denied: denied(record.blocked) } } : {}),
    ...(core?.crashed ? { crashed: core.crashed } : {}),
    ...(record.dialog ? { dialog: record.dialog } : {}),
    ...(permission ? { permission } : {}),
    ...(record.passkey ? { passkey: true as const } : {}),
    ...(record.fullscreen ? { fullscreen: true as const } : {}),
    ...(core?.find ? { find: core.find } : {}),
    audible: core?.audible ?? false,
    ...(record.pointer ? { pointer: record.pointer } : {}),
    ...(record.pageScale !== undefined ? { pageScale: record.pageScale } : {}),
    ...(typeof record.size === "object" ? { size: record.size } : {}),
    ...(record.size === "unsure" ? { sizeUnsure: true as const } : {}),
    ...(record.inspector ? { inspector: true as const } : {}),
    ...(core?.recording ? { recording: { startedAt: core.recording.startedAt } } : {}),
  };
}
