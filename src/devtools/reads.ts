// What Browser reads of a page, and what it sets up in each guest before
// anything else reaches it.
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type NoteSource, noteSourceSchema } from "../annotations.js";
import { inLayoutViewport, snapshotInView } from "../drawn.js";
import { type AxNode, outlineOf } from "../outline.js";
import { type DomSnapshot, FRAMES_READ, layoutOf, SNAPSHOT_STYLES } from "./dom.js";
import { SOURCE_AT } from "./functions.js";
import {
  CHROME_GLOBALS,
  FULLSCREEN,
  PAGE_WHITE,
  PASSKEY_GUARD,
  PROMPT_RETURNS_NULL,
} from "./guards.js";
import { chromeIdentity, IDENTITY, type PageIdentity } from "./identity.js";
import { commandFailed, evaluate, frames, type Link, viewport } from "./link.js";

const textOf = (value: unknown) => (typeof value === "string" ? value : "");

/**
 * The page's DevTools domains, enabled once for each guest, and every change
 * Browser makes to what a page's own scripts see; nothing else of theirs is
 * Browser's. Each script runs in every document before the page's own.
 * - Focus emulation: `document.hasFocus()` is true whatever window has
 *   focus, so an agent's typing reaches the page while the person's focus
 *   stays theirs.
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
 */
export const enable = Effect.fn(function* (link: Link) {
  yield* Effect.all(
    [
      link.send("Page.enable"),
      link.send("Runtime.enable"),
      link.send("Network.enable"),
      link.send("Emulation.setFocusEmulationEnabled", { enabled: true }),
    ],
    { concurrency: 4, discard: true },
  );
  const read = yield* evaluate<PageIdentity>(link, IDENTITY, { awaitPromise: true });
  const identity = read ? chromeIdentity(read) : undefined;
  if (identity) yield* link.send("Emulation.setUserAgentOverride", identity);
  for (const source of [CHROME_GLOBALS, PASSKEY_GUARD, FULLSCREEN, PROMPT_RETURNS_NULL])
    yield* link.send("Page.addScriptToEvaluateOnNewDocument", { source });
});

/** Paints a plain page white in the guest's documents to come (`PAGE_WHITE`), once. */
export const pageWhite = Effect.fn(function* (link: Link) {
  if ((yield* link.mirror).white) return;
  const { identifier } = yield* link.send<{ identifier: string }>(
    "Page.addScriptToEvaluateOnNewDocument",
    { source: PAGE_WHITE },
  );
  yield* link.remember((mirror) => ({ ...mirror, white: { id: identifier } }));
});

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
  const [{ nodes }, { inside }] = yield* Effect.all(
    [link.send<{ nodes: AxNode[] }>("Accessibility.getFullAXTree"), frames(link)],
    { concurrency: 2 },
  );
  const all = [...nodes];
  for (const frame of inside.slice(0, FRAMES_READ)) {
    const grafted = yield* frameTree(link, frame.id);
    const holder = all.find(
      (node) => node.backendDOMNodeId === grafted?.owner && textOf(node.role?.value) === "Iframe",
    );
    const root = grafted?.nodes.find((node) => !node.parentId);
    if (!grafted || !holder || !root) continue;
    // Its ids are its frame's own: kept apart from every other frame's.
    const id = (nodeId: string) => `${frame.id}:${nodeId}`;
    for (const node of grafted.nodes)
      all.push({
        ...node,
        nodeId: id(node.nodeId),
        ...(node.parentId ? { parentId: id(node.parentId) } : { parentId: holder.nodeId }),
        ...(node.childIds ? { childIds: node.childIds.map(id) } : {}),
      });
    all[all.indexOf(holder)] = {
      ...holder,
      childIds: [...(holder.childIds ?? []), id(root.nodeId)],
    };
  }
  return all;
});

export interface OutlineOptions {
  maxChars: number;
  scope?: number;
  interactive?: boolean;
  viewport?: boolean;
  boxes?: boolean;
}

/** The page's outline, as `options` asks, with its viewport: each node's
 * place comes from one layout read, so what is out of view is said. */
export const outline = Effect.fn(function* (link: Link, options: OutlineOptions) {
  if (!(yield* link.mirror).accessibility) {
    yield* link.send("Accessibility.enable");
    yield* link.remember((mirror) => ({ ...mirror, accessibility: true }));
  }
  const [nodes, snapshot, view] = yield* Effect.all(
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
    viewport: {
      width: view.clientWidth,
      height: view.clientHeight,
      scrollX: view.layoutX,
      scrollY: view.layoutY,
    },
  };
});

/** The frames of other sites in the page, which a snapshot doesn't read. */
export const otherFrames = Effect.fn(function* (
  link: Link,
  siteOf: (url: string) => string | undefined,
) {
  const { main, inside } = yield* frames(link);
  const top = siteOf(main.url);
  const sites = new Set<string>();
  for (const frame of inside) {
    const site = siteOf(frame.url);
    if (site && site !== top) sites.add(site);
  }
  return [...sites].map((site) => ({ site }));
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

/** What the page says of itself now: where it is in its history, its title
 * there, and its icon's address when it names one on the web. */
export const whereabouts = Effect.fn(function* (link: Link) {
  const { currentIndex, entries } = yield* link.send<{
    currentIndex: number;
    entries: { url: string; title: string }[];
  }>("Page.getNavigationHistory");
  const icon = yield* evaluate<unknown>(link, ICON).pipe(
    Effect.catchIf(commandFailed, () => Effect.succeed(undefined)),
  );
  return {
    here: entries[currentIndex],
    canGoBack: currentIndex > 0,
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
