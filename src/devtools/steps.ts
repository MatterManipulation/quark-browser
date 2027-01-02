// What Browser does on a page: each step aimed and checked right before it
// goes, done as real input the page sees.
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { forInput, fromLayoutViewport, inDocument, middleOf } from "../drawn.js";
import {
  BadInput,
  BadValue,
  CantTypeHere,
  EditRefused,
  FilePicker,
  FocusMoved,
  LandedElsewhere,
  NoOption,
  NotSelect,
  NoVideo,
  PointOutside,
  TargetCovered,
  TargetDisabled,
  TargetHidden,
  Unreachable,
} from "../failures.js";
import type { EditAction } from "../model.js";
import type { Box } from "../outline.js";
import type { Point, WebAction, WebWait } from "../pages/model.js";
import {
  CONTENT_QUIET,
  COVERING,
  EDIT,
  EDIT_WORDS,
  EDITING,
  FOCUS,
  HELD_BACK,
  LABEL_TO_PRESS,
  LANDED,
  LANDED_ON,
  PICTURE_IN_PICTURE,
  POLL_QUIET,
  PREPARE_ACT,
  SELECT_VALUES,
  SELECT_WORD,
  STOP_LANDING,
  VALUE_FORMS,
  WAIT_FOR,
  WATCH_QUIET,
} from "./functions.js";
import { FULLSCREEN_EXIT, PASSKEY_STOP } from "./guards.js";
import {
  KEYS,
  MODIFIER_BITS,
  modifierBits,
  SCROLL_AFTER,
  SCROLL_KEY_WAIT_MS,
  SCROLL_KEYS,
  SCROLL_STATE,
} from "./keys.js";
import {
  call,
  commandFailed,
  DialogOpened,
  evaluate,
  isolated,
  type Link,
  type LinkFailure,
  objectOf,
  type Viewport,
  viewport,
} from "./link.js";
import { describe, isFirst } from "./reads.js";

/** The element the page draws at a point of its view, as DevTools' hit
 * test finds it in its document (`src/drawn.ts`). */
const nodeAt = Effect.fn(function* (link: Link, point: Point, view: Viewport) {
  const at = inDocument(point, view);
  const { backendNodeId } = yield* link
    .send<{ backendNodeId: number }>("DOM.getNodeForLocation", {
      x: Math.round(at.x),
      y: Math.round(at.y),
      includeUserAgentShadowDOM: false,
    })
    // It has none there to give: a closed shadow root, a point it can't reach.
    .pipe(Effect.catchIf(commandFailed, () => new Unreachable()));
  return backendNodeId;
});

/** What is drawn over an element, as the page names it, else by its words
 * or its component's, else its tag. */
const coveredBy = Effect.fn(function* (link: Link, hit: number, over: string) {
  const covering = yield* describe(link, hit);
  if (covering.name) return `${covering.role} "${covering.name}"`;
  const said = yield* call<{ words?: string; within?: string; tag?: string }>(
    link,
    over,
    COVERING,
  ).pipe(Effect.catchIf(commandFailed, () => Effect.succeed(undefined)));
  return said?.words ? `"${said.words}"${said.within ? `, in ${said.within}` : ""}` : said?.tag;
});

/** What an action needs checked on its target element before input goes. */
export interface ActChecks {
  readonly disabled?: boolean;
  readonly picksFile?: boolean;
  readonly judging?: "press" | "move";
}

const resolveOptional = (
  link: Link,
  node: number,
): Effect.Effect<string | undefined, LinkFailure> =>
  objectOf(link, node).pipe(Effect.catchIf(commandFailed, () => Effect.succeed(undefined)));

/** An element, by its DOM node or as an object of the page. */
type Of = { backendNodeId: number } | { objectId: string };

const quadsOf = (link: Link, of: Of): Effect.Effect<{ quads: number[][] }, LinkFailure> =>
  link
    .send<{ quads: number[][] }>("DOM.getContentQuads", of)
    .pipe(Effect.catchIf(commandFailed, () => Effect.succeed({ quads: [] as number[][] })));

const waitExpression = (until: WebWait, ms: number) =>
  `(${WAIT_FOR})(${JSON.stringify(until.text ?? null)}, ${JSON.stringify(until.gone ?? null)}, ${ms})`;

const checkTarget = Effect.fn(function* (
  link: Link,
  target: string,
  hit: number | undefined,
  over: string | undefined,
  checks: ActChecks,
) {
  const verdict = yield* call<string>(link, target, PREPARE_ACT, [
    over ? { objectId: over } : null,
    checks.disabled === true,
    checks.picksFile === true,
    checks.judging ?? null,
    link.objects,
  ]);
  if (verdict === "covered" && hit !== undefined && over) {
    const by = yield* coveredBy(link, hit, over);
    return yield* new TargetCovered(by ? { by } : {});
  }
  if (verdict === "disabled") return yield* new TargetDisabled();
  if (verdict === "file-picker") return yield* new FilePicker();
  return verdict === "ok" && checks.judging !== undefined;
});

/** Checks an element that needs no pointer aim (a key aimed at a node),
 * returning its resolved object for the step that follows. */
export const prepare = Effect.fn(function* (link: Link, node: number, checks: ActChecks) {
  const target = yield* objectOf(link, node);
  if (checks.disabled || checks.picksFile || checks.judging)
    yield* checkTarget(link, target, undefined, undefined, checks);
  return target;
});

/** An element brought into view: its box and middle in the viewport, and what
 * is at that middle. Nothing when it has no size or is out of view. */
const spotOf = Effect.fn(function* (
  link: Link,
  of: Of,
  readViewport: Effect.Effect<Viewport, LinkFailure>,
) {
  // One Chromium can't scroll to or measure is found hidden below.
  yield* link
    .send("DOM.scrollIntoViewIfNeeded", of)
    .pipe(Effect.catchIf(commandFailed, () => Effect.void));
  const [{ quads }, view] = yield* Effect.all([quadsOf(link, of), readViewport], {
    concurrency: 2,
  });
  const quad = quads.find((each) => each.length === 8);
  if (!quad) return undefined;
  const xs = [quad[0], quad[2], quad[4], quad[6]] as number[];
  const ys = [quad[1], quad[3], quad[5], quad[7]] as number[];
  const box: Box = {
    x: Math.min(...xs),
    y: Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
  };
  const point = middleOf(box);
  if (
    box.width < 1 ||
    box.height < 1 ||
    point.x < 0 ||
    point.y < 0 ||
    point.x > view.clientWidth ||
    point.y > view.clientHeight
  )
    return undefined;
  return { ...point, box, view, hit: yield* nodeAt(link, point, view) };
});

/** Roles of the checkboxes and radios a label may be pressed for. */
const TICKED = /^(checkbox|radio|switch)$/;

/**
 * The point an action on `node` aims at, checked right before it goes: the
 * element (for a click on a checkbox or radio the page draws itself, its
 * label) brought into view, its box and middle in the viewport, that middle
 * hitting it or something inside it (not something over it), and any
 * pre-action checks (`checks`) and landing watch in one turn of the page.
 */
export const aim = Effect.fn(function* (
  link: Link,
  node: number,
  checks: ActChecks = {},
  withDescription = false,
  readViewport: Effect.Effect<Viewport, LinkFailure> = viewport(link),
) {
  const needTarget = Boolean(checks.disabled || checks.picksFile || checks.judging);
  let [spot, resolved, described] = yield* Effect.all(
    [
      spotOf(link, { backendNodeId: node }, readViewport),
      needTarget ? resolveOptional(link, node) : Effect.succeed(undefined),
      withDescription ? describe(link, node) : Effect.succeed(undefined),
    ],
    { concurrency: 3 },
  );
  // Only a click looks for a file picker where it aims.
  const ticks = checks.picksFile && TICKED.test(described?.role ?? "");
  if (ticks && resolved && spot?.hit !== node) {
    const { result } = yield* link.send<{ result: { objectId?: string } }>(
      "Runtime.callFunctionOn",
      {
        objectId: resolved,
        functionDeclaration: LABEL_TO_PRESS,
        arguments: [spot ? { objectId: yield* objectOf(link, spot.hit) } : { value: null }],
        returnByValue: false,
      },
    );
    if (result.objectId) spot = yield* spotOf(link, { objectId: result.objectId }, readViewport);
  }
  if (!spot) return yield* new TargetHidden();
  const { hit } = spot;
  let target = resolved;
  let noted = false;
  if (hit !== node || needTarget) {
    let over: string | undefined;
    if (hit !== node && !target) {
      // Ensure the isolated world exists once before resolving both nodes concurrently.
      yield* isolated(link);
      [target, over] = yield* Effect.all([objectOf(link, node), objectOf(link, hit)], {
        concurrency: 2,
      });
    } else {
      target = target ?? (yield* objectOf(link, node));
      over = hit !== node ? yield* objectOf(link, hit) : undefined;
    }
    noted = yield* checkTarget(link, target, hit, over, checks);
  }
  return {
    ...spot,
    ...(target ? { target } : {}),
    ...(noted ? { noted } : {}),
    ...(described ? { described } : {}),
  };
});

/** A point given as such, checked to be in the viewport. */
export const within = Effect.fn(function* (
  link: Link,
  point: Point,
  readViewport: Effect.Effect<Viewport, LinkFailure> = viewport(link),
) {
  const view = yield* readViewport;
  if (point.x > view.clientWidth || point.y > view.clientHeight)
    return yield* new PointOutside({
      width: Math.round(view.clientWidth),
      height: Math.round(view.clientHeight),
    });
  return { ...point, view };
});

/** The field that held a form back from a submit by clicking `node`, or by
 * Enter in it (`byEnter`), and what the browser said of it; else nothing. */
export const heldBack = Effect.fn(function* (
  link: Link,
  node: number,
  byEnter: boolean,
  resolved?: string,
) {
  const found = yield* call<{ field: string; message: string } | null>(
    link,
    resolved ?? (yield* objectOf(link, node)),
    HELD_BACK,
    [byEnter],
  );
  return found && typeof found.field === "string" && typeof found.message === "string"
    ? { field: found.field.slice(0, 80), message: found.message.slice(0, 200) }
    : undefined;
});

export interface QuietSample {
  readonly done: boolean;
  readonly idle: number;
  readonly active: boolean;
  /** The page still changes by itself, which is not waited for. */
  readonly steady: boolean;
}

/** Starts watching DOM mutations and scroll in Browser's isolated world, for
 * an action begun `ago` ms ago. */
export const watchQuiet = (link: Link, ago: number) =>
  isolated(link).pipe(
    Effect.flatMap((contextId) => evaluate(link, `(${WATCH_QUIET})(${ago})`, { contextId })),
    Effect.asVoid,
  );

/** Polls the quiet watcher started by `watchQuiet`: done once
 * `idle >= (active ? activeNeedMs : needMs)`. */
export const pollQuiet = (link: Link, needMs: number, activeNeedMs = needMs) =>
  isolated(link).pipe(
    Effect.flatMap((contextId) =>
      evaluate<QuietSample>(link, `(${POLL_QUIET})(${needMs}, ${activeNeedMs})`, { contextId }),
    ),
    Effect.map(
      (sample): QuietSample =>
        sample && typeof sample.done === "boolean" && typeof sample.idle === "number"
          ? {
              done: sample.done,
              idle: sample.idle,
              active: sample.active === true,
              steady: sample.steady === true,
            }
          : { done: true, idle: needMs, active: false, steady: false },
    ),
  );

/** Whether the page's content has stayed as it was since last asked: false the first time. */
export const contentQuiet = (link: Link) =>
  isolated(link).pipe(
    Effect.flatMap((contextId) => evaluate<boolean>(link, `(${CONTENT_QUIET})()`, { contextId })),
    Effect.map((quiet) => quiet === true),
  );

/** Waits in the page, without polling, for its text to show or go, up to `ms`. */
export const waitText = Effect.fn(function* (link: Link, until: WebWait, ms: number) {
  const contextId = yield* isolated(link);
  const done = yield* evaluate<boolean>(link, waitExpression(until, ms), {
    contextId,
    awaitPromise: true,
  });
  return done === true;
});

/** Waits until the page has drawn a frame, which it does only where a window draws it. */
export const frame = (link: Link) =>
  evaluate(link, "new Promise((on) => requestAnimationFrame(() => requestAnimationFrame(on)))", {
    awaitPromise: true,
  });

/** One input event, answered once the page took it, or refused as a dialog
 * it opened holds the page. It is never taken back, whoever stops waiting: a
 * page may answer late or never, and Matter takes nothing more from Browser,
 * for any page, until a command taken back ends. */
const input = Effect.fn(function* (
  link: Link,
  method: "Input.dispatchMouseEvent" | "Input.dispatchKeyEvent",
  params: object,
) {
  if ((yield* link.mirror).dialog) return yield* new DialogOpened();
  const sent = yield* link
    .send(method, params)
    .pipe(Effect.exit, Effect.forkDetach({ startImmediately: true }));
  yield* Effect.raceFirst(Effect.flatten(Fiber.join(sent)), link.dialogOpened);
});

/** A mouse event at a point of the page's view, where its input takes it
 * (`src/drawn.ts`). */
const mouse = (link: Link, type: string, point: Point, extra: Record<string, unknown> = {}) =>
  link.drawn.pipe(
    Effect.map((drawn) => forInput(point, drawn)),
    Effect.flatMap((at) =>
      input(link, "Input.dispatchMouseEvent", { type, x: at.x, y: at.y, ...extra }),
    ),
  );

/** Which watched press (or the move) missed where `target` was aimed, and
 * what it reached, as the page names it; nothing when each reached it, or
 * none was heard. */
const missedPress = Effect.fn(function* (link: Link, target: string) {
  const missed = yield* call<{ press: number; of: number; body: boolean } | null>(
    link,
    target,
    LANDED,
  );
  if (!missed) return undefined;
  const which = missed.of > 1 ? { press: missed.press } : {};
  // The page's body holds everything: its words would be the whole page's.
  if (missed.body) return { ...which, on: "the page's body" };
  const { result } = yield* link.send<{ result: { objectId?: string } }>("Runtime.callFunctionOn", {
    objectId: target,
    functionDeclaration: LANDED_ON,
    arguments: [{ value: missed.press }],
    returnByValue: false,
  });
  const over = result.objectId;
  if (!over) return which;
  const { node } = yield* link.send<{ node: { backendNodeId: number } }>("DOM.describeNode", {
    objectId: over,
  });
  const on = yield* coveredBy(link, node.backendNodeId, over);
  return on ? { ...which, on } : which;
});

/**
 * Mouse input aimed at `node` where `aim` installed the landing watch
 * (`NOTE_LANDING`), then whether each of its presses (a hover's move)
 * reached it, as the page decided when it dispatched each, before its own
 * handlers ran: a press that missed fails with which press and what it
 * reached, which the page may have acted on. A check that can't be made
 * (the page went on to another document at once) claims nothing.
 */
const reaching = <A, E, R>(link: Link, aimed: Aimed, mouseInput: Effect.Effect<A, E, R>) => {
  const target = aimed.target;
  return !aimed.noted || !target
    ? mouseInput
    : Effect.gen(function* () {
        const done = yield* mouseInput;
        const missed = yield* missedPress(link, target).pipe(
          Effect.catch(() => Effect.succeed(undefined)),
        );
        if (!missed) return done;
        return yield* new LandedElsewhere(missed);
      });
};

/** Lets the page free the objects an operation resolved (`Link.objects`), and
 * ends its landing watch, by the same name. */
export const letGo = Effect.fn(function* (link: Link, objects: string) {
  yield* link.send("Runtime.releaseObjectGroup", { objectGroup: objects });
  const { world } = yield* link.mirror;
  if (world !== undefined)
    yield* evaluate(link, `(${STOP_LANDING})("${objects}")`, { contextId: world });
});

const press = Effect.fn(function* (link: Link, at: Point, extra: Record<string, unknown> = {}) {
  yield* mouse(link, "mousePressed", at, { button: "left", clickCount: 1, ...extra });
  yield* mouse(link, "mouseReleased", at, { button: "left", clickCount: 1, ...extra });
});

/** How long the page has to answer the pointer's move before the press after
 * it goes: one in sight does at its next frame, with a turn for what it does
 * of the hover. A tab behind draws about once a second, and answers a move
 * only then, unless a press comes, which has it take both, in order. */
const MOVE_MS = 50;

/** The pointer moved to `at`, then `presses`, which the page hears after it. A
 * move that fails in that time stops them; once they went, it is where they
 * landed that counts. */
const movedThen = <A, E, R>(
  link: Link,
  at: Point,
  presses: Effect.Effect<A, E, R>,
  extra: Record<string, unknown> = {},
) =>
  mouse(link, "mouseMoved", at, extra).pipe(Effect.timeoutOption(MOVE_MS), Effect.andThen(presses));

/** A key, down and up, where the keyboard is. */
export const key = Effect.fn(function* (link: Link, name: string, modifiers: number) {
  const known = KEYS[name];
  const character = !known && Array.from(name).length === 1 ? name : undefined;
  if (!known && !character)
    return yield* new BadInput({
      problem: `${name} isn't a key Browser presses: press one character, or one of ${Object.keys(KEYS).join(", ")}.`,
    });
  const text =
    modifiers & (MODIFIER_BITS.Control | MODIFIER_BITS.Meta | MODIFIER_BITS.Alt)
      ? undefined
      : (known?.text ?? character);
  const base = {
    key: name,
    windowsVirtualKeyCode:
      known?.keyCode ?? (character ? character.toUpperCase().charCodeAt(0) : 0),
    modifiers,
  };
  yield* input(link, "Input.dispatchKeyEvent", {
    type: text ? "keyDown" : "rawKeyDown",
    ...base,
    ...(text ? { text, unmodifiedText: text } : {}),
  });
  yield* input(link, "Input.dispatchKeyEvent", { type: "keyUp", ...base });
});

interface Scroller {
  takes: "all" | "space" | "keys" | "none";
  x: number;
  y: number;
  top: number;
  left: number;
  height: number;
  full: number;
}

/** A key, and, where it is a scroll key that didn't scroll, the scroll it
 * would make (SCROLL_KEYS_SCROLL, `keys.ts`). */
const scrollKey = Effect.fn(function* (link: Link, name: string, modifiers: number) {
  const distance = modifiers & ~MODIFIER_BITS.Shift ? undefined : SCROLL_KEYS[name];
  if (!distance) return yield* key(link, name, modifiers);
  const before = yield* evaluate<Scroller>(link, SCROLL_STATE);
  yield* key(link, name, modifiers);
  const space = name === " " || name === "Space";
  const taken =
    before?.takes === "all" ||
    (before?.takes === "space" && space) ||
    (before?.takes === "keys" && !space);
  if (!before || taken) return;
  // A moment for the page's own handlers and Chromium's own scroll.
  yield* Effect.sleep(SCROLL_KEY_WAIT_MS);
  const after = yield* evaluate<{ top: number; left: number; stopped: boolean } | null>(
    link,
    SCROLL_AFTER,
  );
  if (!after || after.stopped || after.top !== before.top || after.left !== before.left) return;
  const { dx, dy } = distance(before);
  if (!dx && !dy) return;
  // Shift with Space goes back up, as Chromium's does.
  const back = space && modifiers & MODIFIER_BITS.Shift ? -1 : 1;
  // The page's script measured its scroller in its layout viewport.
  const at = fromLayoutViewport({ x: before.x, y: before.y }, yield* viewport(link));
  yield* mouse(link, "mouseWheel", at, { deltaX: dx, deltaY: dy * back });
});

/** Types into the field as a person goes, with a click, then the text into
 * that field alone (`EDIT`), never wherever the keyboard went since. */
const type = Effect.fn(function* (
  link: Link,
  action: Extract<WebAction, { kind: "type" }>,
  aimed: Aimed,
) {
  const at = aimed.at;
  yield* reaching(link, aimed, movedThen(link, at, press(link, at)));
  const typed = yield* call<string>(
    link,
    aimed.target ?? (yield* objectOf(link, action.node)),
    EDIT,
    [action.text, action.replace === true],
    { userGesture: true },
  );
  if (typed === "moved") return yield* new FocusMoved({ doing: "type" });
  if (typed.startsWith("invalid:"))
    return yield* new BadValue({ takes: VALUE_FORMS[typed.slice(8)] ?? "another kind of value" });
  if (typed === "unsupported") return yield* new CantTypeHere();
  // Enter goes where the keyboard is: the page had a turn since the text went in.
  if (action.submit) yield* key(link, "Enter", 0);
});

const select = Effect.fn(function* (
  link: Link,
  node: number,
  values: readonly string[],
  resolved?: string,
) {
  const chose = yield* call<string>(
    link,
    resolved ?? (yield* objectOf(link, node)),
    SELECT_VALUES,
    [values],
    {
      userGesture: true,
    },
  );
  if (chose === "not-select") return yield* new NotSelect();
  if (chose === "none") return yield* new NoOption();
});

const DRAG_STEPS = 8;
const drag = Effect.fn(function* (
  link: Link,
  from: Point,
  to: Point,
  point: (at: Point) => Effect.Effect<void>,
) {
  const down = mouse(link, "mousePressed", from, { button: "left", clickCount: 1 });
  yield* movedThen(link, from, down);
  for (let step = 1; step <= DRAG_STEPS; step += 1) {
    const at = {
      x: from.x + ((to.x - from.x) * step) / DRAG_STEPS,
      y: from.y + ((to.y - from.y) * step) / DRAG_STEPS,
    };
    yield* point(at);
    yield* mouse(link, "mouseMoved", at, { button: "left", buttons: 1 });
  }
  yield* mouse(link, "mouseReleased", to, { button: "left", clickCount: 1 });
});

/** Where each target of an action was aimed, the viewport read with it, and
 * the element it is on (with its resolved object and landing watch) when it is on one. */
export interface Aimed {
  node?: number | undefined;
  target?: string | undefined;
  noted?: boolean | undefined;
  described?: { readonly role: string; readonly name: string } | undefined;
  view?: Viewport | undefined;
  at: Point & { box?: Box; hit?: number };
  to?: Point;
}

/** Does `action` as input, each step on `link`, at the points its targets
 * were aimed at; `point` hears where the pointer goes. */
export const perform = Effect.fn(function* (
  link: Link,
  action: WebAction,
  aimed: Aimed,
  point: (at: Point) => Effect.Effect<void>,
) {
  if (action.kind !== "press") yield* point(aimed.at);
  switch (action.kind) {
    case "click": {
      const modifiers = modifierBits(action.modifiers);
      const button = action.button ?? "left";
      return yield* reaching(
        link,
        aimed,
        movedThen(
          link,
          aimed.at,
          Effect.gen(function* () {
            for (let click = 1; click <= (action.count ?? 1); click += 1)
              yield* press(link, aimed.at, { button, clickCount: click, modifiers });
          }),
          { modifiers },
        ),
      );
    }
    case "hover":
      return yield* reaching(link, aimed, mouse(link, "mouseMoved", aimed.at));
    case "type":
      return yield* type(link, action, aimed);
    case "press":
      if (action.node !== undefined) {
        const took = yield* call<boolean>(
          link,
          aimed.target ?? (yield* objectOf(link, action.node)),
          FOCUS,
        );
        if (!took) return yield* new FocusMoved({ doing: "press" });
      }
      return yield* scrollKey(link, action.key, modifierBits(action.modifiers));
    case "select":
      return yield* select(link, action.node, action.values, aimed.target);
    case "scroll":
      return yield* mouse(link, "mouseWheel", aimed.at, {
        deltaX: action.dx ?? 0,
        deltaY: action.dy,
      });
    case "drag":
      return yield* reaching(link, aimed, drag(link, aimed.at, aimed.to ?? aimed.at, point));
  }
});

/** Runs one of the page's own edits where its focus is, as the person's (a
 * gesture, which copying and cutting need). */
export const edit = Effect.fn(function* (link: Link, action: EditAction) {
  // An edit is one of five plain words (`EDIT_ACTIONS`).
  const done = yield* evaluate<boolean>(link, `(${EDITING})("${action}")`, {
    userGesture: true,
  });
  if (done !== true) return yield* new EditRefused({ edit: EDIT_WORDS[action] });
});

/** Chooses the word at the page's caret, and answers it. */
export const selectWord = (link: Link) =>
  evaluate<unknown>(link, `(${SELECT_WORD})()`).pipe(
    Effect.map((word) => (typeof word === "string" ? word : "")),
  );

/** The text chosen where the page's focus is: in its field, or on the page. */
export const selected = (link: Link) =>
  evaluate<unknown>(
    link,
    `(() => { const a = document.activeElement; return a && typeof a.selectionStart === "number" ? a.value.slice(a.selectionStart, a.selectionEnd) : String(getSelection()); })()`,
  ).pipe(Effect.map((text) => (typeof text === "string" ? text : "")));

/** Answers the page's own dialog. */
export const answerDialog = (link: Link, accept: boolean, text?: string) =>
  link.send("Page.handleJavaScriptDialog", {
    accept,
    ...(text !== undefined ? { promptText: text } : {}),
  });

/** Sends the page to `url`: Chromium's word when it failed at once (no such
 * host), which a navigation that became a download says too (`net::ERR_ABORTED`). */
export const goTo = (link: Link, url: string) =>
  link
    .send<{ errorText?: string }>("Page.navigate", { url })
    .pipe(Effect.map(({ errorText }) => errorText));

export const stopLoading = (link: Link) => Effect.asVoid(link.send("Page.stopLoading"));

/** Goes one page back or forward in the page's history, and answers its
 * address: none when there is no page there. */
export const goBy = Effect.fn(function* (link: Link, by: -1 | 1) {
  const { currentIndex, entries } = yield* link.send<{
    currentIndex: number;
    entries: { id: number; url: string }[];
  }>("Page.getNavigationHistory");
  const entry = by < 0 && isFirst(currentIndex, entries) ? undefined : entries[currentIndex + by];
  if (!entry) return undefined;
  yield* link.send("Page.navigateToHistoryEntry", { entryId: entry.id });
  return entry.url;
});

/** Puts `text` where the page's caret is, in place of what is chosen there. */
export const insertText = (link: Link, text: string) =>
  Effect.asVoid(link.send("Input.insertText", { text }));

const EXIT_FULLSCREEN = `window[Symbol.for(${JSON.stringify(FULLSCREEN_EXIT)})]?.()`;
const STOP_PASSKEY = `navigator.credentials[Symbol.for(${JSON.stringify(PASSKEY_STOP)})]?.()`;

/** Ends the page's full screen (`FULLSCREEN`, guards.ts). */
export const exitFullscreen = (link: Link) =>
  Effect.asVoid(link.send("Runtime.evaluate", { expression: EXIT_FULLSCREEN }));

/** Ends the page's waiting passkey request as a refusal (`PASSKEY_GUARD`). */
export const stopPasskey = (link: Link) =>
  Effect.asVoid(link.send("Runtime.evaluate", { expression: STOP_PASSKEY }));

/** Floats the page's video in picture in picture, or brings it back, as
 * the page's own button would: whether it floats now. No video that can
 * float, or one the page won't let float, is refused. */
export const pictureInPicture = Effect.fn(function* (link: Link) {
  const done = yield* evaluate<unknown>(link, `(${PICTURE_IN_PICTURE})()`, {
    userGesture: true,
    awaitPromise: true,
  });
  if (done !== "entered" && done !== "left") return yield* new NoVideo();
  return done === "entered";
});
