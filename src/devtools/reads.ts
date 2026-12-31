// What Browser reads of a page, and what it sets up in each guest before
// anything else reaches it.
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type NoteSource, noteSourceSchema } from "../annotations.js";
import { inLayoutViewport, snapshotInView } from "../drawn.js";
import { type AxNode, outlineOf, UNREAD } from "../outline.js";
import { type DomSnapshot, FRAMES_READ, layoutOf, SNAPSHOT_STYLES } from "./dom.js";
import { HOLDS_MORE, SOURCE_AT } from "./functions.js";
import {
  CHROME_GLOBALS,
  FULLSCREEN,
  PAGE_WHITE,
  PASSKEY_GUARD,
  PROMPT_RETURNS_NULL,
} from "./guards.js";
import { chromeIdentity, IDENTITY, type PageIdentity } from "./identity.js";
import {
  commandFailed,
  evaluate,
  frames,
  isolated,
  type Link,
  type LinkFailure,
  viewport,
} from "./link.js";

const textOf = (value: unknown) => (typeof value === "string" ? value : "");

/** Combined document-init guard scripts: one compilation per document and iframe,
 * with each guard isolated so one throwing never aborts the rest. */
const GUARDS = [CHROME_GLOBALS, PASSKEY_GUARD, FULLSCREEN, PROMPT_RETURNS_NULL]
  .map((script) => `try { ${script} } catch {}`)
  .join("\n");

/** Chrome user agent and client hints cached once per run (constant for Chromium's process). */
export type ChromeIdentity = NonNullable<ReturnType<typeof chromeIdentity>>;

/** Chromium keeps what a page downloads for DevTools to read, about 100 MB a
 * page and past the page's leaving, and tells what it posts, twice over, in
 * the event of each request. Browser reads only what was asked and answered.
 * (0 would mean no limit for what is posted.) */
const UNKEPT = { maxTotalBufferSize: 0, maxResourceBufferSize: 0, maxPostDataSize: 1 };

/**
 * The page's DevTools domains, enabled once for each guest, and every change
 * Browser makes to what a page's own scripts see; nothing else of theirs is
 * Browser's. Each script runs in every document before the page's own.
 * - User agent and client hints (IDENTITY, `chromeIdentity`): Chrome's
 *   brand, not the app's, as sites expect of the person's browser.
 * - CHROME_GLOBALS: `window.chrome`'s app, csi and loadTimes, which
 *   Google's sign-in requires.
 * - PASSKEY_GUARD: wraps `navigator.credentials` get and create, so a
 *   passkey step Browser can't serve ends as a refusal the site gets past.
 * - FULLSCREEN: Element's and Document's full-screen members, so a page's
 *   full screen fills its tab, not Matter's whole page.
 * - PROMPT_RETURNS_NULL: `window.prompt` answers null, as a cancelled one
 *   does, where Electron throws; Browser hears it was asked.
 *
 * When `known` is given, its cached identity is applied in the same batch;
 * otherwise `IDENTITY` is read in that batch and returned for caching.
 */
export const enable = Effect.fn(function* (
  link: Link,
  known?: ChromeIdentity,
  extra: readonly Effect.Effect<unknown, LinkFailure>[] = [],
) {
  const mirror = yield* link.mirror;
  const needsWhite = !mirror.white;
  const needsGuards = !mirror.guards;
  let read: PageIdentity | undefined;
  yield* Effect.all(
    [
      link.send("Page.enable"),
      // Where a log was made is all Browser reads of its stack (`consoleCalled`);
      // the page's own errors keep theirs. Refused until the domain is on.
      link.send("Runtime.enable").pipe(
        Effect.andThen(
          link
            .send("Runtime.setMaxCallStackSizeToCapture", { size: 1 })
            // An experimental command: a Chromium without it only sends more.
            .pipe(Effect.catchIf(commandFailed, () => Effect.void)),
        ),
      ),
      link.send("Network.enable", UNKEPT),
      needsWhite
        ? link
            .send<{ identifier: string }>("Page.addScriptToEvaluateOnNewDocument", {
              source: PAGE_WHITE,
            })
            .pipe(
              Effect.tap(({ identifier }) =>
                link.remember((each) => ({ ...each, white: { id: identifier } })),
              ),
            )
        : Effect.void,
      needsGuards
        ? link
            .send("Page.addScriptToEvaluateOnNewDocument", { source: GUARDS })
            .pipe(Effect.tap(() => link.remember((each) => ({ ...each, guards: true as const }))))
        : Effect.void,
      known
        ? link.send("Emulation.setUserAgentOverride", known)
        : evaluate<PageIdentity>(link, IDENTITY, { awaitPromise: true }).pipe(
            Effect.tap((value) =>
              Effect.sync(() => {
                read = value;
              }),
            ),
          ),
      ...extra,
    ],
    { concurrency: 10, discard: true },
  );
  if (known) return known;
  const identity = read ? chromeIdentity(read) : undefined;
  if (identity) yield* link.send("Emulation.setUserAgentOverride", identity);
  return identity;
});

/** Has the page think it is seen and has focus, whatever Matter's windows
 * show, so an agent's typing reaches it, and it draws, while the person's
 * focus stays theirs. Any other page rests while nobody sees it, as in Chrome. */
export const attend = (link: Link) =>
  link.send("Emulation.setFocusEmulationEnabled", { enabled: true });

/** Has the page let go of every object its console events named: Browser
 * keeps their words alone. Chromium's own last 1,000 messages stay, and what
 * the person's DevTools holds. */
export const letGo = (link: Link) =>
  link.send("Runtime.releaseObjectGroup", { objectGroup: "console" });

/** One frame's tree and the iframe element that holds it, when its document
 * is in this page's process; nothing for a frame Chromium won't read here. */
const frameTree = (link: Link, frameId: string) =>
  Effect.all(
    [
      link.send<{ nodes: AxNode[] }>("Accessibility.getFullAXTree", { frameId }),
      link.send<{ backendNodeId: number }>("DOM.getFrameOwner", { frameId }),
    ],
    { concurrency: 2 },
  ).pipe(
    Effect.map(([{ nodes }, { backendNodeId }]) => ({ nodes, owner: backendNodeId })),
    Effect.catchIf(commandFailed, () => Effect.succeed(undefined)),
  );

/** The page's accessibility tree, with each of its frames in this page's
 * process grafted under the iframe that holds it; a frame in a process of
 * its own (another site's) can't be read from here, and stays a bare frame. */
const tree = Effect.fn(function* (link: Link) {
  const [{ nodes }, frameList] = yield* Effect.all(
    [link.send<{ nodes: AxNode[] }>("Accessibility.getFullAXTree"), frames(link)],
    { concurrency: 2 },
  );
  const all = [...nodes];
  const targets = frameList.inside.slice(0, FRAMES_READ);
  if (!targets.length) return { nodes: all, frames: frameList };
  const graftedAll = yield* Effect.forEach(targets, (frame) => frameTree(link, frame.id), {
    concurrency: 6,
  });
  const iframes = new Map<number, number>();
  for (let i = 0; i < all.length; i += 1) {
    const node = all[i];
    if (node?.backendDOMNodeId !== undefined && textOf(node.role?.value) === "Iframe")
      iframes.set(node.backendDOMNodeId, i);
  }
  for (let t = 0; t < targets.length; t += 1) {
    const frame = targets[t];
    const grafted = graftedAll[t];
    if (!frame || !grafted) continue;
    const holderAt = iframes.get(grafted.owner);
    const holder = holderAt === undefined ? undefined : all[holderAt];
    const root = grafted.nodes.find((node) => !node.parentId);
    if (holderAt === undefined || !holder || !root) continue;
    // Its ids are its frame's own: kept apart from every other frame's.
    const id = (nodeId: string) => `${frame.id}:${nodeId}`;
    for (const node of grafted.nodes) {
      const idx = all.length;
      const mapped: AxNode = {
        ...node,
        nodeId: id(node.nodeId),
        ...(node.parentId ? { parentId: id(node.parentId) } : { parentId: holder.nodeId }),
        ...(node.childIds ? { childIds: node.childIds.map(id) } : {}),
      };
      all.push(mapped);
      if (mapped.backendDOMNodeId !== undefined && textOf(mapped.role?.value) === "Iframe")
        iframes.set(mapped.backendDOMNodeId, idx);
    }
    all[holderAt] = {
      ...holder,
      childIds: [...(holder.childIds ?? []), id(root.nodeId)],
    };
  }
  return { nodes: all, frames: frameList };
});

export interface OutlineOptions {
  maxChars: number;
  scope?: number;
  interactive?: boolean;
  viewport?: boolean;
  boxes?: boolean;
}

/** The most pieces (HOLDS_MORE) a page read here holds: its tree comes as
 * one message of about 500 bytes each, and Matter's connection to its
 * pages closes for good on one of 100 MiB. */
const NODES_READ = 150_000;

/** The page's outline, as `options` asks, with its viewport and frames: each
 * node's place comes from one layout read, so what is out of view is said. */
export const outline = Effect.fn(function* (link: Link, options: OutlineOptions) {
  const contextId = yield* isolated(link);
  if (yield* evaluate<boolean>(link, `(${HOLDS_MORE})(${NODES_READ})`, { contextId })) {
    const [viewport, frameList] = yield* Effect.all([metrics(link), frames(link)], {
      concurrency: 2,
    });
    return { lines: [UNREAD], leftOut: { lines: 0, offscreen: 0 }, frames: frameList, viewport };
  }
  if (!(yield* link.mirror).accessibility) {
    yield* link.send("Accessibility.enable");
    yield* link.remember((mirror) => ({ ...mirror, accessibility: true }));
  }
  const [{ nodes, frames: frameList }, snapshot, view] = yield* Effect.all(
    [
      tree(link),
      link.send<DomSnapshot>("DOMSnapshot.captureSnapshot", { computedStyles: SNAPSHOT_STYLES }),
      viewport(link),
    ],
    { concurrency: 3 },
  );
  const { boxes, facts } = layoutOf(snapshot);
  const read = outlineOf(nodes, {
    factsOf: (node) => facts.get(node),
    maxChars: options.maxChars,
    ...(options.scope !== undefined ? { scope: options.scope } : {}),
    ...(options.interactive ? { interactive: true } : {}),
    ...(options.viewport ? { onlyViewport: true } : {}),
    ...(options.boxes ? { boxes: true } : {}),
    viewport: { width: view.clientWidth, height: view.clientHeight },
    boxOf: (node) => {
      const bounds = boxes.get(node);
      return bounds && bounds.length >= 4 ? snapshotInView(bounds, view) : undefined;
    },
  });
  return {
    ...read,
    frames: frameList,
    viewport: {
      width: view.clientWidth,
      height: view.clientHeight,
      scrollX: view.layoutX,
      scrollY: view.layoutY,
    },
  };
});

/** The frames of other sites in a frame tree, which a snapshot doesn't read. */
export function otherFramesFrom(
  frameList: {
    readonly main: { readonly url: string };
    readonly inside: readonly { readonly url: string }[];
  },
  siteOf: (url: string) => string | undefined,
) {
  const top = siteOf(frameList.main.url);
  const sites = new Set<string>();
  for (const frame of frameList.inside) {
    const site = siteOf(frame.url);
    if (site && site !== top) sites.add(site);
  }
  return [...sites].map((site) => ({ site }));
}

/** The frames of other sites in the page, which a snapshot doesn't read. */
export const otherFrames = Effect.fn(function* (
  link: Link,
  siteOf: (url: string) => string | undefined,
) {
  return otherFramesFrom(yield* frames(link), siteOf);
});

/** What an element is, as a person reads it: its role and name. One
 * Chromium no longer has is an element with no name. */
export const describe = (link: Link, node: number) =>
  link
    .send<{ nodes: AxNode[] }>("Accessibility.getPartialAXTree", {
      backendNodeId: node,
      fetchRelatives: false,
    })
    .pipe(
      Effect.map(({ nodes: [own] }) => ({
        role: typeof own?.role?.value === "string" ? own.role.value : "element",
        name: typeof own?.name?.value === "string" ? own.name.value.trim().slice(0, 120) : "",
      })),
      Effect.catchIf(commandFailed, () => Effect.succeed({ role: "element", name: "" })),
    );

/** The viewport's size and scroll, in CSS pixels. */
export const metrics = (link: Link) =>
  viewport(link).pipe(
    Effect.map((view) => ({
      width: view.clientWidth,
      height: view.clientHeight,
      scrollX: view.pageX,
      scrollY: view.pageY,
    })),
  );

const ICON = `(() => { const link = document.querySelector('link[rel~="icon"]'); return link ? link.href : null; })()`;

/** Whether no page the tab went to is before the one at `at` in its history:
 * each starts on a blank one of Matter's own, which nobody went to. */
export const isFirst = (at: number, entries: readonly { url: string }[]) =>
  at === 0 || (at === 1 && entries[0]?.url === "about:blank");

/** What the page says of itself now: where it is in its history, its title
 * there, and its icon's address when it names one on the web. */
export const whereabouts = Effect.fn(function* (link: Link) {
  const history = link.send<{
    currentIndex: number;
    entries: { url: string; title: string }[];
  }>("Page.getNavigationHistory");
  const iconRead: Effect.Effect<unknown, LinkFailure> = evaluate<unknown>(link, ICON).pipe(
    Effect.catchIf(commandFailed, () => Effect.succeed(undefined)),
  );
  const [{ currentIndex, entries }, icon] = yield* Effect.all([history, iconRead], {
    concurrency: 2,
  });
  return {
    here: entries[currentIndex],
    canGoBack: !isFirst(currentIndex, entries),
    canGoForward: currentIndex < entries.length - 1,
    ...(typeof icon === "string" && /^https?:/.test(icon) ? { favicon: icon } : {}),
  };
});

/** What a development build says draws a point of the page's view, in its
 * CSS pixels (`SOURCE_AT`): asked in the page's own world, within a moment,
 * and nothing when the page names nothing there, throws or takes too long. */
export const sourceAt = Effect.fn(function* (link: Link, point: { x: number; y: number }) {
  // The page's script measures in its layout viewport, which a zoomed-in view sits inside.
  const at = inLayoutViewport(point, yield* viewport(link));
  const { result, exceptionDetails } = yield* link.send<{
    result?: { value?: unknown };
    exceptionDetails?: unknown;
  }>("Runtime.evaluate", {
    expression: `(${SOURCE_AT})(${Math.round(at.x)}, ${Math.round(at.y)})`,
    returnByValue: true,
    timeout: SOURCE_MS,
  });
  return exceptionDetails ? undefined : sourceOf(result?.value);
});

/** How long a page is given to say what draws a point. */
const SOURCE_MS = 500;

/** The page's answer, kept only as far as it fits a note's source. */
const sourceOf = (value: unknown): NoteSource | undefined => {
  const decoded = Schema.decodeUnknownOption(noteSourceSchema)(value, {
    onExcessProperty: "ignore",
  });
  if (Option.isNone(decoded)) return undefined;
  const { component, file, line } = decoded.value;
  return component || file
    ? {
        ...(component ? { component } : {}),
        ...(file ? { file } : {}),
        ...(line && file ? { line } : {}),
      }
    : undefined;
};
