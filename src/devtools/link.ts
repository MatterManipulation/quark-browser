// How Browser reaches one page through Matter's DevTools forwarding: a link
// sends one command at a time for the page as its holder saw it, and reads
// and keeps what Browser set up in the document shown. Nothing outside
// `devtools/` names a DevTools method; only Browser's own functions run in a
// page, and none takes anything but values, apart from an agent's own script
// in a tab it opened (`script.ts`), run in the page's own world.
import type { WebFailed } from "@matter/sdk";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import type { Drawn } from "../drawn.js";
import type { PageChanged } from "../failures.js";
import type { Mirror } from "./mirror.js";

/** What sending to a page fails with: Matter's refusal, or the page having
 * moved on from the revision the sender found it at. */
export type LinkFailure = WebFailed | PageChanged;

/** The page opened a dialog of its own, which holds its scripts: input can't
 * go on, and the step that opened it answers with the dialog. */
export class DialogOpened extends Data.TaggedError("DialogOpened") {}

export interface Link {
  /** One DevTools command, answered as Chromium's protocol shapes it: `T` is
   * that documented shape, read as given. */
  readonly send: <T = Record<string, unknown>>(
    method: string,
    params?: object,
  ) => Effect.Effect<T, LinkFailure>;
  /** What the page's events have said, now. */
  readonly mirror: Effect.Effect<Mirror>;
  /** Keeps what Browser set up in the document shown (its world, its white script). */
  readonly remember: (change: (mirror: Mirror) => Mirror) => Effect.Effect<void>;
  /** The group of the page's objects this link's operation resolves: the page
   * can't free one, nor the view it was in, until it is let go (`letGo`). */
  readonly objects: string;
  /** Fails once the page's own dialog is open; never succeeds. */
  readonly dialogOpened: Effect.Effect<never, DialogOpened>;
  /** How the page is drawn now, which its input goes through (`src/drawn.ts`). */
  readonly drawn: Effect.Effect<Drawn>;
}

/** Whether Chromium itself refused the command (a node gone, a context
 * destroyed), as against Matter refusing to send it. */
export const commandFailed = (failure: LinkFailure): failure is WebFailed =>
  failure._tag === "WEB_FAILED" && failure.reason === "WEB_COMMAND_FAILED";

interface FrameTree {
  frame: { id: string; url: string };
  childFrames?: FrameTree[];
}

/** The page's frames, the main one first, then every frame inside it. */
export const frames = (link: Link) =>
  link.send<{ frameTree: FrameTree }>("Page.getFrameTree").pipe(
    Effect.map(({ frameTree }) => {
      const inside: FrameTree["frame"][] = [];
      const walk = (tree: FrameTree) => {
        for (const child of tree.childFrames ?? []) {
          inside.push(child.frame);
          walk(child);
        }
      };
      walk(frameTree);
      return { main: frameTree.frame, inside };
    }),
    Effect.tap(({ main }) =>
      link.mirror.pipe(
        Effect.flatMap((mirror) =>
          mirror.mainFrame === main.id
            ? Effect.void
            : link.remember((each) => ({ ...each, mainFrame: main.id })),
        ),
      ),
    ),
  );

/** Browser's isolated world in the document shown, made on first use. */
export const isolated = Effect.fn(function* (link: Link) {
  const { world, mainFrame } = yield* link.mirror;
  if (world !== undefined) return world;
  const frameId = mainFrame ?? (yield* frames(link)).main.id;
  const { executionContextId } = yield* link.send<{ executionContextId: number }>(
    "Page.createIsolatedWorld",
    { frameId, worldName: "browser", grantUniveralAccess: false },
  );
  yield* link.remember((mirror) => ({
    ...mirror,
    mainFrame: frameId,
    world: executionContextId,
  }));
  return executionContextId;
});

/** `node` as an object Browser's functions take, in Browser's isolated world.
 * What a function called on it answers as an object joins its group. */
export const objectOf = Effect.fn(function* (link: Link, node: number) {
  const { object } = yield* link.send<{ object: { objectId: string } }>("DOM.resolveNode", {
    backendNodeId: node,
    executionContextId: yield* isolated(link),
    objectGroup: link.objects,
  });
  return object.objectId;
});

/** Calls one of Browser's own functions (`functions.ts`) on an object of the
 * page. One that throws there is Browser's bug, never the page's doing: its
 * world is its own. */
export const call = <T>(
  link: Link,
  objectId: string,
  declaration: string,
  args: readonly unknown[] = [],
  options: { awaitPromise?: boolean; userGesture?: boolean } = {},
): Effect.Effect<T, LinkFailure> =>
  link
    .send<{ result: { value?: unknown }; exceptionDetails?: unknown }>("Runtime.callFunctionOn", {
      objectId,
      functionDeclaration: declaration,
      arguments: args.map((value) =>
        typeof value === "object" && value !== null && "objectId" in value ? value : { value },
      ),
      returnByValue: true,
      ...(options.awaitPromise ? { awaitPromise: true } : {}),
      ...(options.userGesture ? { userGesture: true } : {}),
    })
    .pipe(
      Effect.flatMap(({ result, exceptionDetails }) =>
        exceptionDetails
          ? Effect.die(new Error("Browser's function failed in the page"))
          : Effect.succeed(result.value as T),
      ),
    );

/** An expression's value in the page, by value. */
export const evaluate = <T>(
  link: Link,
  expression: string,
  options: { userGesture?: boolean; awaitPromise?: boolean; contextId?: number } = {},
): Effect.Effect<T | undefined, LinkFailure> =>
  link
    .send<{ result?: { value?: unknown } }>("Runtime.evaluate", {
      expression,
      returnByValue: true,
      ...options,
    })
    .pipe(Effect.map((answer) => answer.result?.value as T | undefined));

/** The viewport, in CSS pixels, how many device pixels make one, and the
 * page's own scale (`src/drawn.ts`). */
export const viewport = (link: Link) =>
  link
    .send<{
      cssVisualViewport: {
        clientWidth: number;
        clientHeight: number;
        pageX: number;
        pageY: number;
        offsetX: number;
        offsetY: number;
        scale: number;
      };
      cssLayoutViewport: { pageX: number; pageY: number; clientWidth: number };
      layoutViewport: { clientWidth: number };
    }>("Page.getLayoutMetrics")
    .pipe(
      Effect.map(({ cssVisualViewport, cssLayoutViewport, layoutViewport }) => {
        const ratio =
          cssLayoutViewport.clientWidth > 0
            ? layoutViewport.clientWidth / cssLayoutViewport.clientWidth
            : 1;
        return {
          ...cssVisualViewport,
          layoutX: cssLayoutViewport.pageX,
          layoutY: cssLayoutViewport.pageY,
          ratio: ratio > 0 ? ratio : 1,
        };
      }),
    );

export type Viewport = Effect.Success<ReturnType<typeof viewport>>;
