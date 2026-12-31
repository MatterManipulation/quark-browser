// A stand-in for Matter's thin web core: surfaces with revisions and
// documents, a window that draws them, and pages that answer the DevTools
// commands Browser sends as a small page would: a heading, a "Sign in" button
// (DOM node 11), an "Email" field (node 12) and a link to another site (node
// 13). It refuses a command for a revision that moved on, as Matter does, and
// records every command and directive. What it says happened reaches Browser
// in order, as Matter's events do.
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type WebAnswer,
  type WebDirectives,
  type WebDispatch,
  type WebDownload,
  type WebEvent,
  WebFailed,
  type WebHandle,
  type WebInputKind,
  type WebProfile,
  type WebRequestOfPage,
  type WebSurfaceState,
} from "@matter/sdk";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { PageCore } from "../src/core.js";

export const BUTTON = 11;
export const FIELD = 12;
export const LINK = 13;

interface FakePage {
  state: WebSurfaceState;
  /** What the page says of itself, as DevTools reads it. */
  url: string;
  history: string[];
  index: number;
  /** What its history calls an address, when not its host. */
  titles?: Record<string, string>;
  documents: number;
  directives: WebDirectives;
  /** What was done to the page: clicks on nodes, text typed. */
  clicked: number[];
  typed: { node: number; text: string }[];
  /** What the page answers, in turn, when asked what is selected; the last stays. */
  selected: string[];
  /** Nodes the page has disabled. */
  disabled: number[];
  /** Nodes the keyboard was moved to, in turn. */
  focused: number[];
  /** Where a scroll key would scroll, and where the page is after it. */
  scrollKey?: { before: Record<string, unknown>; after: Record<string, unknown> };
  /** A field its form holds back from submitting, and why. */
  invalid?: { field: string; message: string };
  /** What each node says in words, read when it has no name of its own. */
  words?: Record<number, string>;
  /** Nodes that open the system's file picker. */
  picksFile?: number[];
  /** The file field each node names (itself, its label's, the one inside
   * it), and what that field takes. */
  fileFields?: Record<number, { field: number; multiple?: boolean; accept?: string }>;
  /** The label pressed for each checkbox or radio that isn't at its own middle. */
  labels?: Record<number, number>;
  /** File fields the page let go of, as a re-render does: Browser may still hold them. */
  detached?: number[];
  /** What DevTools set on Browser's own file field, which the page never holds. */
  own?: string[];
  /** Files given to file fields, as Browser's own field's moved there. */
  uploaded: { node: number; files: string[] }[];
  /** Which node holds which ([outer, inner]); none said: every node holds every other. */
  holds?: [number, number][];
  /** What Browser watches its next presses (or a hover's move) for
   * (`NOTE_LANDING`): the element, the one its hit test named, and each
   * press's answer as it was dispatched (true, or the node it reached). */
  landing?: {
    target: number;
    aimed: number;
    judging: "press" | "move";
    answers: (true | number)[];
    /** The operation whose word ends it. */
    name?: unknown;
  };
}

const refused = (reason: string, description = reason) => new WebFailed({ reason, description });

const exactSite = (url: string) => {
  const site = new URL(url);
  return `${site.protocol}//${site.hostname}:${site.port || (site.protocol === "https:" ? "443" : "80")}`;
};

let made = 0;

/** The node the page draws at a point of its view. */
const nodeAt = ({ x, y }: { x: number; y: number }) => (y >= 60 ? FIELD : x >= 100 ? LINK : BUTTON);

export function fakeCore() {
  const pages = new Map<WebHandle, FakePage>();
  const events = Effect.runSync(Queue.unbounded<WebEvent>());
  const sent: {
    handle: WebHandle;
    method: string;
    revision: string;
    params: Record<string, unknown>;
  }[] = [];
  const captures: {
    handle: WebHandle;
    command: Extract<WebDispatch["command"], { kind: "capture" }>;
  }[] = [];
  const order: string[] = [];
  const answered: { id: string; answer: WebAnswer }[] = [];
  /** Each answer to a page's request as Matter gets it, for a test to take in order. */
  const answers = Effect.runSync(Queue.unbounded<{ id: string; answer: WebAnswer }>());
  const cancelled: string[] = [];
  const cleared: WebProfile[] = [];
  const closed: WebHandle[] = [];
  let revisions = 0;
  let recorded = 0;
  /** Recordings at their limit, whose file waits for `stop`. */
  const waiting = new Set<string>();
  const inspectors: { handle: WebHandle; open: boolean }[] = [];
  const knobs = {
    /** Whether a window draws a new page at once. */
    drawn: true,
    /** Whether a page a window draws shows there: true as for the tab in
     * front; false as for the tabs behind it, attached and drawn nowhere. */
    shown: true,
    /** Matter ends a recording with its page as it starts, before it answers. */
    recordingEndsAtOnce: false,
    /** Where a stopped recording's file is handed over. */
    recordingsAt: join(tmpdir(), `browser-recordings-${process.pid}`),
    /** Where an address ending /moved sends the page, as a server's redirect does. */
    redirectsTo: "https://b.test/",
    /** Where the page's link goes. */
    link: "https://b.test/",
    /** Held as Matter closes a page, before it is gone, for a test to stop at. */
    closing: (_handle: WebHandle): Effect.Effect<void> => Effect.void,
    /** Held before Matter makes a page, for a test to stop at. */
    creating: Effect.void as Effect.Effect<void, WebFailed>,
    /** Held before each directive is applied, for a test to stop at. */
    configuring: Effect.void as Effect.Effect<void>,
    /** Whether Matter refuses a directive, as it may: it is not applied. */
    refuses: (_handle: WebHandle, _directives: WebDirectives): boolean => false,
    /** Runs once a directive is applied, for a test to wait on. */
    configured: (_handle: WebHandle, _directives: WebDirectives): Effect.Effect<void> =>
      Effect.void,
    /** Runs as a DevTools command reaches Matter, before Matter looks at the
     * page: what happens to the page as the command is on its way. */
    sending: (_sent: { handle: WebHandle; method: string }): void => undefined,
    /** The node a mouse event at a point reaches: the one the hit test names there. */
    lands: (point: { x: number; y: number }): number => nodeAt(point),
    /** Answers a DevTools command in place of the page, as a page that
     * behaves otherwise would (nothing: the page answers it). */
    instead: (_sent: {
      handle: WebHandle;
      method: string;
      params: Record<string, unknown>;
    }): Effect.Effect<unknown, WebFailed> | undefined => undefined,
    /** Runs after each DevTools command is answered: what happens mid-action. */
    after: (_sent: {
      handle: WebHandle;
      method: string;
      params: Record<string, unknown>;
    }): Effect.Effect<void> => Effect.void,
  };

  const emit = (event: WebEvent) => {
    Queue.offerUnsafe(events, event);
  };
  const need = (handle: WebHandle) => {
    const page = pages.get(handle);
    if (!page) throw refused("WEB_SURFACE_GONE", "That surface is closed.");
    return page;
  };
  const change = (handle: WebHandle, patch: Partial<WebSurfaceState>, revise = false) => {
    const page = need(handle);
    page.state = {
      ...page.state,
      ...patch,
      ...(revise ? { revision: `r${++revisions}` } : {}),
    };
    emit({ type: "state", state: structuredClone(page.state) });
  };

  /** A place draws the page, in front or out of sight: a guest of its own, blank. */
  const draw = (handle: WebHandle) => {
    const page = need(handle);
    page.documents += 1;
    change(
      handle,
      { attached: true, shown: knobs.shown, document: `${handle.slice(-4)}.${page.documents}` },
      true,
    );
  };

  const commit = (handle: WebHandle) => {
    const page = need(handle);
    const url = page.history[page.index] as string;
    // The server's answer for the document, as DevTools tells it before the commit.
    emit({
      type: "cdp",
      handle,
      method: "Network.responseReceived",
      params: {
        type: "Document",
        requestId: `r${page.documents}`,
        response: { url, status: url.includes("/500") ? 500 : 200 },
      },
    });
    page.documents += 1;
    const document = `${handle.slice(-4)}.${page.documents}`;
    page.clicked = [];
    page.url = url;
    // As Matter does: the revision moves at once, the commit is said, then the
    // state, which a page that loads again no longer says crashed.
    const { crashed: _crashed, ...was } = page.state;
    page.state = { ...was, document, revision: `r${++revisions}` };
    const says = (method: string, params = {}) => emit({ type: "cdp", handle, method, params });
    // DevTools' own word comes another way than Matter's, and may come first.
    says("Page.frameNavigated", { frame: { id: "main", url } });
    emit({ type: "navigation", handle, phase: "commit", url, document });
    emit({ type: "state", state: structuredClone(page.state) });
    // Its script sends it on to another site before it has loaded, which
    // goes only where the directives let it.
    if (url.endsWith("/later")) return wander(handle, knobs.redirectsTo);
    // A page whose document never comes whole: a stream.
    if (url.endsWith("/slow")) return;
    // Its connection dropped midway: it stops, with no load event.
    if (url.endsWith("/dropped")) return says("Page.frameStoppedLoading", { frameId: "main" });
    says("Page.domContentEventFired");
    // A frame of its own stops, and a picture of its never answers.
    if (url.endsWith("/picture")) {
      says("Network.requestWillBeSent", { requestId: "picture", type: "Image", request: { url } });
      return says("Page.frameStoppedLoading", { frameId: "inner" });
    }
    says("Page.loadEventFired");
    says("Page.frameStoppedLoading", { frameId: "main" });
  };
  const load = (handle: WebHandle, url: string) => {
    const page = need(handle);
    page.history = [...page.history.slice(0, page.index + 1), url];
    page.index = page.history.length - 1;
    commit(handle);
  };
  /** The page goes somewhere by itself, as a script or a redirect takes it,
   * unless its directive keeps it from there. */
  const wander = (handle: WebHandle, url: string) => {
    const { navigation } = need(handle).directives;
    const exact = exactSite(url);
    if (
      (navigation?.kind === "sites" && !navigation.sites.includes(exact)) ||
      (navigation?.kind === "any" && navigation.except?.includes(exact))
    )
      return emit({ type: "blocked", handle, url, by: "directive" });
    load(handle, url);
  };

  const tree = (page: FakePage) => {
    const signedIn = page.clicked.includes(BUTTON);
    const host = new URL(page.url || "https://blank.test/").host;
    return [
      {
        nodeId: "1",
        role: { value: "RootWebArea" },
        name: { value: host },
        childIds: ["2", "3", "4", "5", "6"],
      },
      {
        nodeId: "2",
        parentId: "1",
        role: { value: "heading" },
        name: { value: host },
        properties: [{ name: "level", value: { value: 1 } }],
      },
      {
        nodeId: "3",
        parentId: "1",
        role: { value: "button" },
        name: { value: signedIn ? "Sign out" : "Sign in" },
        backendDOMNodeId: BUTTON,
      },
      {
        nodeId: "4",
        parentId: "1",
        role: { value: "textbox" },
        name: { value: "Email" },
        backendDOMNodeId: FIELD,
      },
      {
        nodeId: "5",
        parentId: "1",
        role: { value: "link" },
        name: { value: "Elsewhere" },
        backendDOMNodeId: LINK,
      },
      ...(signedIn
        ? [
            {
              nodeId: "6",
              parentId: "1",
              role: { value: "StaticText" },
              name: { value: "Signed in." },
            },
          ]
        : []),
    ];
  };

  const navigate = (handle: WebHandle, url: string) => {
    // An address that doesn't resolve: no page comes.
    if (url.includes("fail.test")) return { errorText: "net::ERR_NAME_NOT_RESOLVED" };
    // A file: Matter stages it, and the page stays as it was.
    if (url.endsWith(".csv")) {
      download({
        id: "nav-download",
        handle,
        state: "progressing",
        name: "report.csv",
        url,
        gesture: false,
      });
      return { errorText: "net::ERR_ABORTED" };
    }
    emit({ type: "navigation", handle, phase: "start", url });
    // A page that never comes: nothing commits.
    if (url.endsWith("/never")) return { frameId: "main" };
    // Its server answers with no page (204): the one shown stays.
    if (url.endsWith("/nothing")) {
      emit({
        type: "cdp",
        handle,
        method: "Page.frameStoppedLoading",
        params: { frameId: "main" },
      });
      return { frameId: "main", errorText: "net::ERR_ABORTED" };
    }
    // Its server sends it on to another site, which goes only where the directives let it.
    if (url.endsWith("/moved")) wander(handle, knobs.redirectsTo);
    else load(handle, url);
    return { frameId: "main" };
  };

  const called = (page: FakePage, params: Record<string, unknown>) => {
    const declaration = String(params.functionDeclaration);
    const args = (params.arguments as { value?: unknown; objectId?: string }[] | undefined) ?? [];
    const node = Number(String(params.objectId).slice(5));
    // Combined pre-action check: coverage, disabled, file picker, and landing watch.
    if (declaration.includes("file-picker")) {
      const over = args[0]?.objectId ? Number(String(args[0].objectId).slice(5)) : undefined;
      if (over !== undefined && over !== node && page.holds) {
        const same =
          page.holds.some(([outer, inner]) => outer === node && inner === over) ||
          page.holds.some(([outer, inner]) => outer === over && inner === node) ||
          (args[2]?.value === true && page.labels?.[node] === over);
        if (!same) return "covered";
      }
      if (args[1]?.value && page.disabled.includes(node)) return "disabled";
      if (args[2]?.value && (page.picksFile ?? []).includes(node)) return "file-picker";
      if (args[3]?.value)
        page.landing = {
          target: node,
          aimed: over ?? node,
          judging: args[3].value === "move" ? "move" : "press",
          answers: [],
          name: args[4]?.value,
        };
      return "ok";
    }
    // Where Browser's input landed: noted, then asked whether it reached `node`.
    if (declaration.includes("browser.landed")) {
      if (declaration.includes("addEventListener")) {
        page.landing = {
          target: node,
          aimed: Number(String(args[0]?.objectId).slice(5)),
          judging: args[1]?.value === "move" ? "move" : "press",
          answers: [],
        };
        return undefined;
      }
      const answers = page.landing?.answers ?? [];
      const missed = answers.findIndex((answer) => answer !== true);
      return missed < 0 ? null : { press: missed + 1, of: answers.length, body: false };
    }
    if (declaration.includes("getRootNode"))
      return page.words?.[node] ? { words: page.words[node] } : { tag: "<div>" };
    if (declaration.includes('"file"')) return (page.picksFile ?? []).includes(node);
    if (declaration.includes("this.accept")) {
      const field = Object.values(page.fileFields ?? {}).find((each) => each.field === node);
      return {
        multiple: !!field?.multiple,
        accept: field?.accept ?? "",
        disabled: page.disabled.includes(node),
      };
    }
    if (declaration.includes(":disabled")) return page.disabled.includes(node);
    if (declaration.includes("node.host") && page.holds) {
      const other = Number(String(args[0]?.objectId).slice(5));
      return (
        node === other || page.holds.some(([outer, inner]) => outer === node && inner === other)
      );
    }
    if (declaration.includes("validationMessage")) return page.invalid ?? null;
    if (declaration.includes("insertText")) {
      page.typed.push({ node, text: String(args[0]?.value) });
      return "typed";
    }
    if (declaration.includes("focus()")) {
      page.focused.push(node);
      return true;
    }
    return true;
  };

  /** Browser's own field's files moved to the field `this` is, when `ref`
   * still names it, the page still has it, enabled, taking what it took. */
  const give = (page: FakePage, params: Record<string, unknown>) => {
    const node = Number(String(params.objectId).slice(5));
    const [ref, , multiple, accept] = params.arguments as { value?: unknown; objectId?: string }[];
    const named = page.fileFields?.[Number(String(ref?.objectId).slice(5))];
    const given =
      named?.field === node &&
      !(page.detached ?? []).includes(node) &&
      !page.disabled.includes(node) &&
      !!named.multiple === multiple?.value &&
      (named.accept ?? "") === accept?.value;
    if (given) page.uploaded.push({ node, files: page.own ?? [] });
    return given;
  };

  const evaluated = (page: FakePage, expression: string) => {
    if (expression.includes("MutationObserver")) return { value: true };
    if (expression.includes("matter.scroll"))
      return {
        value: expression.includes("delete window")
          ? (page.scrollKey?.after ?? null)
          : page.scrollKey?.before,
      };
    // A page's own edit, done.
    if (expression.includes("execCommand")) return { value: true };
    if (expression.includes("selectionStart"))
      return { value: page.selected.length > 1 ? page.selected.shift() : page.selected[0] };
    return { objectId: "document" };
  };

  const devtools = (
    handle: WebHandle,
    page: FakePage,
    method: string,
    params: Record<string, unknown>,
  ) => {
    switch (method) {
      case "Page.navigate":
        return navigate(handle, String(params.url));
      case "Page.getNavigationHistory":
        return {
          currentIndex: page.index,
          entries: page.history.map((url, id) => ({
            id,
            url,
            title: page.titles?.[url] ?? new URL(url).host,
          })),
        };
      case "Page.navigateToHistoryEntry":
        page.index = Number(params.entryId);
        commit(handle);
        return {};
      case "Accessibility.getFullAXTree":
        return { nodes: tree(page) };
      case "Accessibility.getPartialAXTree":
        return {
          nodes: tree(page).filter((node) => node.backendDOMNodeId === params.backendNodeId),
        };
      case "DOMSnapshot.captureSnapshot":
        return {
          documents: [
            {
              nodes: { backendNodeId: [BUTTON, FIELD, LINK] },
              layout: {
                nodeIndex: [0, 1, 2],
                styles: [[0], [0], [0]],
                bounds: [
                  [10, 20, 80, 30],
                  [10, 900, 200, 30],
                  [100, 20, 60, 20],
                ],
              },
            },
          ],
          strings: ["1"],
        };
      case "Page.getLayoutMetrics":
        return {
          cssVisualViewport: {
            clientWidth: 1000,
            clientHeight: 700,
            pageX: 0,
            pageY: 0,
            offsetX: 0,
            offsetY: 0,
            scale: 1,
          },
          cssLayoutViewport: { pageX: 0, pageY: 0, clientWidth: 1000 },
          layoutViewport: { clientWidth: 1000 },
        };
      case "Page.getFrameTree":
        return { frameTree: { frame: { id: "main", url: page.url } } };
      case "Page.createIsolatedWorld":
        return { executionContextId: 7 };
      case "Page.addScriptToEvaluateOnNewDocument":
        return { identifier: `script-${sent.length}` };
      case "DOM.resolveNode":
        return { object: { objectId: `node-${params.backendNodeId}` } };
      case "DOM.getContentQuads": {
        const node = Number(params.backendNodeId ?? String(params.objectId).slice(5));
        const [x, y, w, h] =
          node === BUTTON
            ? [10, 20, 80, 30]
            : node === LINK
              ? [100, 20, 60, 20]
              : [10, 100, 200, 30];
        return { quads: [[x, y, x + w, y, x + w, y + h, x, y + h]] };
      }
      case "DOM.getNodeForLocation":
        return { backendNodeId: nodeAt({ x: Number(params.x), y: Number(params.y) }) };
      case "Runtime.evaluate": {
        const expression = String(params.expression);
        // An operation's word that its landing watch is over: its own, when it names one.
        if (expression.includes("browser.landed")) {
          const name = /\("([^"]*)"\)$/.exec(expression)?.[1];
          if (name === undefined || name === page.landing?.name) delete page.landing;
          return { result: {} };
        }
        if (expression.includes("browser.content")) return { result: { value: true } };
        if (expression.includes("browser.quiet"))
          return {
            result: {
              value: expression.includes("MutationObserver")
                ? undefined
                : { done: true, idle: 120, active: false },
            },
          };
        return { result: evaluated(page, expression) };
      }
      case "Runtime.callFunctionOn":
        // Browser's own file field, which the page never holds.
        if (String(params.functionDeclaration).includes("own.multiple = true"))
          return { result: { objectId: "own" } };
        // Its files moved to the field the card was about, if the page still has it so.
        if (String(params.functionDeclaration).includes("own.files"))
          return { result: { value: give(page, params) } };
        // The file field an element names, as an object of the page.
        if (String(params.functionDeclaration).includes('input[type="file"]')) {
          const field = page.fileFields?.[Number(String(params.objectId).slice(5))];
          return { result: field ? { objectId: `node-${field.field}` } : { type: "object" } };
        }
        // The label a person presses for a checkbox, as an object of the page.
        if (String(params.functionDeclaration).includes("offsetWidth")) {
          const label = page.labels?.[Number(String(params.objectId).slice(5))];
          return { result: label ? { objectId: `node-${label}` } : { type: "object" } };
        }
        // The element a noted mouse event reached, as an object of the page.
        if (params.returnByValue === false) {
          const press = Number(
            (params.arguments as { value?: unknown }[] | undefined)?.[0]?.value ?? 1,
          );
          const hit = page.landing?.answers[press - 1];
          return { result: typeof hit === "number" ? { objectId: `node-${hit}` } : {} };
        }
        return { result: { value: called(page, params) } };
      case "DOM.setFileInputFiles":
        if (params.objectId === "own") page.own = [...(params.files as string[])];
        return {};
      case "DOM.describeNode":
        return { node: { backendNodeId: Number(String(params.objectId).slice(5)) } };
      case "Input.dispatchMouseEvent": {
        const node = knobs.lands({ x: Number(params.x), y: Number(params.y) });
        // Decided as the page dispatches it: the element, or what its hit test named, or inside it.
        const watch = page.landing;
        if (
          watch &&
          (watch.judging === "press"
            ? params.type === "mousePressed"
            : params.type === "mouseMoved" && !watch.answers.length)
        )
          watch.answers.push(
            node === watch.target ||
              node === watch.aimed ||
              (page.holds ?? []).some(([outer, inner]) => outer === watch.target && inner === node)
              ? true
              : node,
          );
        if (params.type !== "mouseReleased") return {};
        page.clicked.push(node);
        if (node === LINK) wander(handle, knobs.link);
        return {};
      }
      default:
        return {};
    }
  };

  const dispatch = (handle: WebHandle, { expectedRevision, command }: WebDispatch) => {
    const page = need(handle);
    if (!page.state.attached) throw refused("WEB_NOT_SHOWN", "No window draws that page.");
    if (command.kind === "cdp") knobs.sending({ handle, method: command.method });
    if (expectedRevision !== page.state.revision)
      throw refused("WEB_STALE_REVISION", "The page moved on.");
    if (command.kind === "zoom") return change(handle, { zoom: command.factor });
    if (command.kind === "reload") return commit(handle);
    // Matter's picture, at twice the page's pixels, as on most screens.
    if (command.kind === "capture") {
      captures.push({ handle, command });
      return {
        data: "iVBORw0KGgo=",
        width: (command.rect?.width ?? 1000) * 2,
        height: (command.rect?.height ?? 700) * 2,
      };
    }
    if (command.kind !== "cdp") return undefined;
    const params = (command.params ?? {}) as Record<string, unknown>;
    sent.push({ handle, method: command.method, revision: expectedRevision, params });
    order.push(`send ${command.method}`);
    return (
      knobs.instead({ handle, method: command.method, params }) ??
      devtools(handle, page, command.method, params)
    );
  };

  /** A download, as Matter stages it. */
  const download = (
    download: Partial<WebDownload> & Pick<WebDownload, "id" | "handle" | "state">,
  ) =>
    emit({
      type: "download",
      download: {
        name: "file.bin",
        url: "https://a.test/file.bin",
        mime: "application/octet-stream",
        received: 0,
        total: 0,
        gesture: true,
        ...download,
      },
    });

  const attempt = <A>(work: () => A) =>
    Effect.try({
      try: work,
      catch: (failure) => {
        if (failure instanceof WebFailed) return failure;
        throw failure;
      },
    });
  const close = (handle: WebHandle) =>
    Effect.suspend(() => knobs.closing(handle)).pipe(
      Effect.andThen(
        Effect.sync(() => {
          if (!pages.delete(handle)) return;
          closed.push(handle);
          emit({ type: "closed", handle, reason: "closed" });
        }),
      ),
    );
  const service = PageCore.of({
    create: (profile) =>
      Effect.acquireRelease(
        Effect.suspend(() => knobs.creating).pipe(
          Effect.andThen(
            Effect.sync(() => {
              made += 1;
              const handle = made.toString(16).padStart(32, "0");
              pages.set(handle, {
                state: {
                  handle,
                  profile,
                  attached: false,
                  shown: false,
                  revision: `r${++revisions}`,
                  zoom: 1,
                  audible: false,
                },
                url: "",
                history: ["about:blank"],
                index: 0,
                documents: 0,
                directives: {},
                clicked: [],
                typed: [],
                uploaded: [],
                selected: [""],
                disabled: [],
                focused: [],
              });
              if (knobs.drawn) draw(handle);
              return handle;
            }),
          ),
        ),
        close,
      ),
    clearProfile: (profile) => Effect.sync(() => void cleared.push(profile)),
    dispatch: (handle, sent) =>
      attempt(() => dispatch(handle, sent)).pipe(
        // A command a test answers in place of the page answers when that does.
        Effect.flatMap((answer) => (Effect.isEffect(answer) ? answer : Effect.succeed(answer))),
        Effect.tap(() =>
          sent.command.kind === "cdp"
            ? knobs.after({
                handle,
                method: sent.command.method,
                params: (sent.command.params ?? {}) as Record<string, unknown>,
              })
            : Effect.void,
        ),
      ),
    configure: (handle, directives) =>
      Effect.suspend(() => knobs.configuring).pipe(
        Effect.andThen(
          attempt(() => {
            const page = need(handle);
            if (knobs.refuses(handle, directives))
              throw refused("WEB_BAD_DIRECTIVES", "Matter refused the directives.");
            page.directives = { ...page.directives, ...directives };
            order.push(`configure ${JSON.stringify(directives.navigation ?? null)}`);
          }),
        ),
        Effect.andThen(Effect.suspend(() => knobs.configured(handle, directives))),
      ),
    answer: (id, answer) =>
      Effect.sync(() => void answered.push({ id, answer })).pipe(
        Effect.andThen(Queue.offer(answers, { id, answer })),
        Effect.asVoid,
      ),
    cancelDownload: (id) => Effect.sync(() => void cancelled.push(id)),
    // As Matter's, in the revision the person saw (whose call it is, Matter
    // checks: a test of that is Matter's); each opening or closing moves the
    // revision and is said.
    devTools: (handle, input) =>
      attempt(() => {
        const page = need(handle);
        if (input.open && page.state.revision !== input.expectedRevision)
          throw refused("WEB_STALE_REVISION", "The page changed.");
        inspectors.push({ handle, open: input.open });
        page.state = { ...page.state, revision: `r${++revisions}` };
        emit({ type: "devtools", handle, open: input.open });
      }),
    // As Matter's: one at a time per page, in the revision named, ending with
    // the scope it is asked in; `stop` hands over a file under `recordingsAt`.
    record: (handle, options) =>
      Effect.acquireRelease(
        attempt(() => {
          const page = need(handle);
          if (page.state.revision !== options.expectedRevision)
            throw refused("WEB_STALE_REVISION", "The page changed.");
          if (page.state.recording) throw refused("WEB_RECORDING", "The page is being recorded.");
          const id = `rec${++recorded}`;
          change(handle, { recording: { id, startedAt: Date.now() } });
          if (knobs.recordingEndsAtOnce) {
            change(handle, { recording: undefined });
            emit({ type: "recording-ended", handle, id, reason: "page-ended" });
          }
          return id;
        }),
        // As Matter's: its scope ending discards it, a video waiting at its
        // limit included, so a later `stop` finds it gone.
        // and says it ended with its page, as Matter does of one discarded.
        (id) =>
          Effect.sync(() => {
            waiting.delete(id);
            const page = pages.get(handle);
            if (page?.state.recording?.id !== id) return;
            change(handle, { recording: undefined });
            emit({ type: "recording-ended", handle, id, reason: "page-ended" });
          }),
      ).pipe(
        Effect.map((id) => ({
          id,
          stop: attempt(() => {
            const page = need(handle);
            // At its limit the page records no longer, though its file waits.
            if (page.state.recording?.id !== id && !waiting.has(id))
              throw refused("WEB_RECORDING_GONE", "That recording ended.");
            waiting.delete(id);
            mkdirSync(knobs.recordingsAt, { recursive: true });
            const path = join(knobs.recordingsAt, `${id}.webm`);
            writeFileSync(path, "webm");
            change(handle, { recording: undefined });
            emit({ type: "recording-ended", handle, id, reason: "stopped" });
            return { path, bytes: 4, durationMs: 1_000, mimeType: "video/webm" as const };
          }),
        })),
      ),
    surfaces: Effect.sync(() => [...pages.values()].map((page) => structuredClone(page.state))),
    events: Stream.fromQueue(events),
  });

  return {
    service,
    layer: Layer.succeed(PageCore, service),
    knobs,
    /** Each opening and closing of an inspector Matter took. */
    inspectors,
    /** Matter ends a page's recording by itself: at its limit, or with its page. */
    recordingEnded: (handle: WebHandle, reason: "limit" | "page-ended" | "failed") => {
      const id = need(handle).state.recording?.id ?? "";
      // As Matter's: the page records no longer; at its limit its file waits for `stop`.
      if (reason === "limit") waiting.add(id);
      change(handle, { recording: undefined });
      emit({ type: "recording-ended", handle, id, reason });
    },
    pages,
    page: need,
    sent,
    captures,
    order,
    answered,
    /** The next answer to a page's request Matter gets, once it has. */
    nextAnswer: Queue.take(answers),
    /** The answers to pages' requests Matter got that no test took yet. */
    unanswered: Queue.size(answers),
    cancelled,
    cleared,
    closed,
    emit,
    draw,
    wander,
    download,
    /** The commands that reached the page as input. */
    inputs: () => sent.filter((each) => each.method.startsWith("Input.")),
    /** The page's guest ended and Matter made it one anew, blank. */
    moved: (handle: WebHandle) => {
      const page = need(handle);
      change(handle, { attached: false, document: undefined }, true);
      page.url = "";
      page.history = ["about:blank"];
      page.index = 0;
      draw(handle);
    },
    /** Matter's word on the surface changes (its sound, its crash). */
    said: (handle: WebHandle, patch: Partial<WebSurfaceState>) => change(handle, patch, true),
    /** The person's own input in the page: its revision moves on. Matter says
     * what it was (`kind`) and whether in the page or on its cover (`from`). */
    personInput: (
      handle: WebHandle,
      input: { kind?: WebInputKind; from?: "page" | "cover" } = {},
    ) => {
      const page = need(handle);
      // As Matter does: the revision moves at once, the input is said, then the state.
      page.state = { ...page.state, revision: `r${++revisions}` };
      emit({ type: "input", handle, ...input });
      emit({ type: "state", state: structuredClone(page.state) });
    },
    /** A page's request, as Matter holds it for the quark. */
    request: (request: WebRequestOfPage) => emit({ type: "request", request }),
  };
}
export type FakeCore = ReturnType<typeof fakeCore>;
