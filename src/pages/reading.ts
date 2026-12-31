// Reading a page: an agent's snapshot, pictures, waits and logs, and what
// Browser's own window reads without taking a page from anyone.
import type { WebCapture, WebHandle } from "@matter/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { exactSite } from "../addresses.js";
import { commandFailed } from "../devtools/link.js";
import { since } from "../devtools/mirror.js";
import { metrics, otherFramesFrom, outline } from "../devtools/reads.js";
import { frame, waitText } from "../devtools/steps.js";
import { inSurface } from "../drawn.js";
import { PageChanged, TimedOut } from "../failures.js";
import { type At, agentReads, ownReads } from "./enter.js";
import { type Inner, readScale } from "./inner.js";
import {
  type AgentActor,
  PAGE_LIMITS,
  type WebFind,
  type WebPicture,
  type WebRect,
  type WebSnapshot,
  type WebSnapshotOptions,
  type WebWait,
} from "./model.js";
import { drawnOf, type Surface, until } from "./surface.js";

const now = (surface: Surface) => SubscriptionRef.get(surface.record);

/**
 * A picture of the page that Matter takes, only while Matter's window is
 * drawn on screen, of `area` (the page's CSS pixels) or all of it, over
 * Matter's window colour where the page draws no background of its own, as
 * the person sees it. `scale`: its pixels to one of the page's, which x and
 * y take. Matter's `rect` is in the surface's pixels, where the page's area
 * is drawn (`src/drawn.ts`), with its scale read right before.
 */
const captureRaw = (inner: Inner, at: At, area?: WebRect) =>
  Effect.gen(function* () {
    const { backdrop } = yield* Ref.get(inner.theme);
    const rect = area
      ? yield* readScale(at.link, at.surface).pipe(
          Effect.andThen(now(at.surface)),
          Effect.map((record) => inSurface(area, drawnOf(record))),
        )
      : undefined;
    return (yield* at.command({
      kind: "capture",
      ...(rect
        ? {
            rect: {
              x: Math.max(0, rect.x),
              y: Math.max(0, rect.y),
              width: Math.max(1, rect.width),
              height: Math.max(1, rect.height),
            },
          }
        : {}),
      ...(backdrop ? { background: backdrop } : {}),
    })) as WebCapture;
  });

const picturedOf = (shot: WebCapture, pageWidth: number): WebPicture => ({
  png: shot.data,
  width: shot.width,
  height: shot.height,
  scale: Math.round((shot.width / Math.max(1, pageWidth)) * 100) / 100,
});

const picture = (inner: Inner, at: At, area?: WebRect) =>
  captureRaw(inner, at, area).pipe(
    Effect.map((shot) => picturedOf(shot, area?.width ?? shot.width)),
  );

const NONE = { lines: [], leftOut: { lines: 0, offscreen: 0 }, frames: undefined };
/** The page's outline as `options` asks, or none of it: while the page's own
 * dialog `waiting`, the dialog is what there is, as the page itself, its size
 * even, answers nothing until then; and a read `goneOn` in has its lines, but
 * Matter still says whether the page is the one Browser means. */
const read = (at: At, options: WebSnapshotOptions, waiting: boolean, goneOn: boolean) =>
  waiting
    ? Effect.succeed({ ...NONE, viewport: { width: 0, height: 0, scrollX: 0, scrollY: 0 } })
    : goneOn
      ? metrics(at.link).pipe(Effect.map((viewport) => ({ ...NONE, viewport })))
      : outline(at.link, {
          maxChars: PAGE_LIMITS.outlineChars,
          ...(options.scope !== undefined ? { scope: options.scope } : {}),
          ...(options.interactive ? { interactive: true } : {}),
          ...(options.viewport ? { viewport: true } : {}),
          ...(options.boxes ? { boxes: true } : {}),
        });

/** A read of a page, for an agent. */
export const snapshot = (
  inner: Inner,
  handle: WebHandle,
  options: WebSnapshotOptions,
  actor: AgentActor,
) =>
  agentReads(inner, handle, actor, (at) =>
    Effect.gen(function* () {
      const { dialog, core: shown, facts: shownFacts } = yield* now(at.surface);
      const goOn =
        options.goOn?.document === shown?.document && options.goOn?.url === shownFacts.url
          ? options.goOn
          : undefined;
      const [page, shot] = yield* Effect.all(
        [
          read(at, options, !!dialog, !!goOn),
          options.screenshot ? captureRaw(inner, at) : Effect.succeed(undefined),
        ],
        { concurrency: 2 },
      );
      const frames = page.frames ? otherFramesFrom(page.frames, exactSite) : [];
      const screenshot = shot ? picturedOf(shot, page.viewport.width) : undefined;
      const [{ facts, core }, mirror] = yield* Effect.all([
        now(at.surface),
        Ref.get(at.surface.mirror),
      ]);
      // Where the page is now never heads the lines of the document or address before.
      if (goOn && (core?.document !== goOn.document || facts.url !== goOn.url))
        return yield* new PageChanged();
      return {
        url: facts.url,
        title: facts.title,
        document: core?.document ?? "",
        lines: goOn?.lines ?? page.lines,
        leftOut: goOn?.leftOut ?? page.leftOut,
        viewport: page.viewport,
        frames: goOn?.frames ?? frames,
        ...(dialog ? { dialog } : {}),
        ...(options.consoleSince !== undefined
          ? { console: [...since(mirror.console, options.consoleSince)] }
          : {}),
        consoleCursor: mirror.console.cursor,
        ...(options.networkSince !== undefined
          ? { network: [...since(mirror.network, options.networkSince)] }
          : {}),
        networkCursor: mirror.network.cursor,
        ...(screenshot ? { screenshot } : {}),
      } satisfies WebSnapshot;
    }),
  );

/** A PNG of the page, or an area of it, only of `document` when given: a
 * picture of a document that came since is no picture of that one. */
const pictured = (inner: Inner, area?: WebRect, document?: string) => (at: At) =>
  Effect.gen(function* () {
    if (document !== undefined && at.record.core?.document !== document)
      return yield* new PageChanged();
    const shot = yield* picture(inner, at, area);
    if (document !== undefined && (yield* now(at.surface)).core?.document !== document)
      return yield* new PageChanged();
    return shot;
  });

/** A picture for an agent. */
export const capture = (
  inner: Inner,
  handle: WebHandle,
  actor: AgentActor,
  area?: WebRect,
  document?: string,
) => agentReads(inner, handle, actor, pictured(inner, area, document));

/** A picture for Browser's own window: a note's. */
export const ownPicture = (inner: Inner, handle: WebHandle, area?: WebRect, document?: string) =>
  ownReads(inner, handle, pictured(inner, area, document));

/** The page has drawn a frame: Chromium refuses a picture of one that hasn't
 * since a window gave it a place. */
export const framed = (inner: Inner, handle: WebHandle) =>
  ownReads(inner, handle, ({ link }) => frame(link));

/** Waits until the page has loaded, or its text shows or goes, at most
 * `timeoutMs`; what didn't come in time fails. */
export const waitFor = (inner: Inner, handle: WebHandle, wait: WebWait, actor: AgentActor) =>
  agentReads(inner, handle, actor, ({ surface, link }) =>
    Effect.gen(function* () {
      const ms = Math.min(wait.timeoutMs ?? 10_000, PAGE_LIMITS.waitMs);
      if (wait.load || (!wait.text && !wait.gone)) {
        const loaded = yield* until(surface, (record) => !record.facts.loading).pipe(
          Effect.timeoutOption(ms),
        );
        if (Option.isNone(loaded)) return yield* new TimedOut();
      }
      if (wait.text || wait.gone) {
        // The document it waited in going is its text not having come.
        const met = yield* waitText(link, wait, ms).pipe(
          Effect.catchIf(commandFailed, () => Effect.succeed(false)),
        );
        if (!met) return yield* new TimedOut();
      }
      return { url: (yield* now(surface)).facts.url };
    }),
  );

/** The page's console and network after `cursor`, and the cursors to read on from. */
export const logs = (inner: Inner, handle: WebHandle, actor: AgentActor, cursor: number) =>
  agentReads(inner, handle, actor, ({ surface }) =>
    Ref.get(surface.mirror).pipe(
      Effect.map((mirror) => ({
        console: since(mirror.console, cursor),
        consoleCursor: mirror.console.cursor,
        network: since(mirror.network, cursor),
        networkCursor: mirror.network.cursor,
      })),
    ),
  );

/** Find in page, for Browser's window. */
export const find = (inner: Inner, handle: WebHandle, find: WebFind) =>
  ownReads(inner, handle, (at) =>
    Effect.asVoid(
      at.command(
        find.kind === "find"
          ? {
              kind: "find",
              text: find.text,
              ...(find.forward !== undefined ? { forward: find.forward } : {}),
              ...(find.next !== undefined ? { next: find.next } : {}),
            }
          : { kind: "stop-find", ...(find.keep !== undefined ? { keep: find.keep } : {}) },
      ),
    ),
  );

export const zoom = (inner: Inner, handle: WebHandle, factor: number) =>
  ownReads(inner, handle, (at) => Effect.asVoid(at.command({ kind: "zoom", factor })));
