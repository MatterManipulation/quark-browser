// What agents read of Browser, as words: every answer is text, short, and
// says how to get more.
import * as Result from "effect/Result";
import { titleOf } from "../addresses.js";
import { BadInput, RefUnknown } from "../failures.js";
import type { ActInput } from "../inputs.js";
import type {
  Target,
  WebAction,
  WebConsoleEntry,
  WebNetworkEntry,
  WebSnapshot,
} from "../pages/model.js";
import { COMMIT_MS } from "../pages/navigating.js";
import { clip } from "../reading.js";
import type { TabView } from "../view.js";

/** Log entries a summary lists, errors first. */
const LOG_LINES = 12;
const LOG_LINE_CHARS = 500;

export const PAST: Record<ActInput["action"], string> = {
  click: "Clicked",
  "double-click": "Double-clicked",
  "right-click": "Right-clicked",
  type: "Typed into",
  select: "Chose an option in",
  hover: "Moved the pointer over",
  press: "Pressed",
  scroll: "Scrolled",
  drag: "Dragged",
};

/** How far a scroll goes, in the page's pixels. */
const SCROLL_STEP = 600;

/** Said of a page whose server hasn't answered yet. */
export const ON_ITS_WAY = `still on its way: its server hasn't answered within ${COMMIT_MS / 1_000} s. It goes on loading, and a snapshot waits for it again.`;

/** What the tab waits on: a dialog, said as an agent's next step, or a page
 * that goes on loading. */
export const waiting = (view: TabView): string[] =>
  view.dialog
    ? [
        `${an(view.dialog.kind)} dialog waits: "${clip(view.dialog.message, 300)}". Answer it with dialog.`,
      ]
    : view.state.state === "loading"
      ? ["The page is still loading: more may come."]
      : [];

/** A dialog's kind with its article: "An alert", "A confirm". */
export const an = (kind: string) => `${/^[aeiou]/.test(kind) ? "An" : "A"} ${kind}`;
/** A tab as a heading says it: its title and address, each bounded. */
export const where = (page: { title: string; url: string }) =>
  `${clip(titleOf(page.title, page.url), 200)} · ${clip(page.url, 300)}`;

/** Frames of other sites, a few named. */
const FRAMES_NAMED = 5;
export const framesLine = (frames: readonly { site: string }[]) =>
  `Frames of other sites, not read: ${frames
    .slice(0, FRAMES_NAMED)
    .map((frame) => clip(frame.site, 100))
    .join(
      ", ",
    )}${frames.length > FRAMES_NAMED ? ` and ${frames.length - FRAMES_NAMED} more` : ""}.`;

export const countBy = <T>(entries: readonly T[], key: (each: T) => string) => {
  const counted = new Map<string, number>();
  for (const each of entries) counted.set(key(each), (counted.get(key(each)) ?? 0) + 1);
  return [...counted].map(([name, count]) => `${count} ${name}`).join(", ");
};

/** Counts, then the bad ones and the latest others, at most LOG_LINES in
 * all and each at most LOG_LINE_CHARS, and the cursor. */
export function logSummary<T>(
  entries: readonly T[],
  cursor: number,
  bad: (each: T) => boolean,
  line: (each: T) => string,
  counts: string,
): string {
  if (!entries.length) return "Nothing new.";
  const worst = entries.filter(bad).slice(-LOG_LINES);
  const room = LOG_LINES - worst.length;
  const rest = room > 0 ? entries.filter((each) => !bad(each)).slice(-room) : [];
  return [
    `${clip(counts, LOG_LINE_CHARS)}.`,
    ...[...worst, ...rest].map((each) => clip(line(each), LOG_LINE_CHARS)),
    `Cursor ${cursor}: logs with after: ${cursor} reads only what comes next.`,
  ].join("\n");
}

/** What a snapshot says of the logs it was given (those `logs` hasn't
 * shown): the bad news, counted, or nothing. */
export function logCounts(page: Pick<WebSnapshot, "console" | "network">): string {
  const errors = (page.console ?? []).filter(
    (each: WebConsoleEntry) => each.level === "error",
  ).length;
  const failed = (page.network ?? []).filter(
    (each: WebNetworkEntry) => each.failed || (each.status ?? 0) >= 400,
  ).length;
  return [
    errors ? `${errors} console ${errors === 1 ? "error" : "errors"}` : "",
    failed ? `${failed} failed ${failed === 1 ? "request" : "requests"}` : "",
  ]
    .filter(Boolean)
    .join(", ");
}

/** A tab as status lists it to the agent `me`, on one line. */
export function tabLine(tab: TabView, me: string, ownerId = me): string {
  const driver = tab.driver;
  const driving =
    driver.kind === "agent"
      ? driver.agent.id === me
        ? "you drive"
        : `${driver.agent.name} drives`
      : driver.kind === "person"
        ? driver.from?.id === me
          ? "the person took it over: wait for Resume"
          : "the person drives"
        : "free";
  const parts = [
    tab.id,
    driving,
    clip(titleOf(tab.title, tab.url), 200),
    clip(tab.url, 300),
    ...(tab.owner.kind === "agent" && (tab.owner.agent.id === ownerId || tab.owner.agent.id === me)
      ? ["yours"]
      : []),
    ...(tab.asking
      ? ["waiting for the person's answer"]
      : tab.state.state === "loading"
        ? ["loading"]
        : []),
    ...(tab.state.state === "failed" ? [`failed: ${clip(tab.state.problem.message, 200)}`] : []),
    ...(tab.dialog ? [`${tab.dialog.kind} dialog waits: "${clip(tab.dialog.message, 200)}"`] : []),
  ];
  return parts.join(" · ");
}

type Got<A> = Result.Result<A, BadInput | RefUnknown>;

const missing = (input: ActInput, what: string): Got<never> =>
  Result.fail(new BadInput({ problem: `${input.action} needs ${what}.` }));

const named = (nodeOf: (ref: string) => number | undefined, ref: string): Got<number> => {
  const node = nodeOf(ref);
  return node === undefined ? Result.fail(new RefUnknown({ ref })) : Result.succeed(node);
};

const target = (input: ActInput, nodeOf: (ref: string) => number | undefined): Got<Target> => {
  if (input.ref) return Result.map(named(nodeOf, input.ref), (node) => ({ node }));
  if (input.x !== undefined && input.y !== undefined)
    return Result.succeed({ at: { x: input.x, y: input.y } });
  return missing(input, "a ref from a snapshot, or x and y");
};

const node = (input: ActInput, nodeOf: (ref: string) => number | undefined): Got<number> =>
  input.ref ? named(nodeOf, input.ref) : missing(input, "a ref from a snapshot");

const optional = (
  input: ActInput,
  nodeOf: (ref: string) => number | undefined,
): Got<{ node?: number }> =>
  input.ref ? Result.map(named(nodeOf, input.ref), (node) => ({ node })) : Result.succeed({});

const scroll = (input: ActInput, nodeOf: (ref: string) => number | undefined): Got<WebAction> => {
  const direction = input.direction ?? "down";
  const step = direction === "up" || direction === "left" ? -SCROLL_STEP : SCROLL_STEP;
  const across = direction === "left" || direction === "right";
  return Result.map(optional(input, nodeOf), (on) => ({
    kind: "scroll",
    ...on,
    ...(across ? { dx: step, dy: 0 } : { dy: step }),
  }));
};

const press = (input: ActInput, nodeOf: (ref: string) => number | undefined): Got<WebAction> => {
  if (!input.key) return missing(input, "key");
  const key = keyOf(input.key);
  if (Result.isFailure(key)) return Result.fail(key.failure);
  return Result.map(optional(input, nodeOf), (on) => ({
    kind: "press",
    ...key.success,
    ...on,
  }));
};

const drag = (input: ActInput, nodeOf: (ref: string) => number | undefined): Got<WebAction> => {
  const { to } = input;
  if (!to) return missing(input, "to, the ref it drags onto");
  return Result.flatMap(target(input, nodeOf), (from) =>
    Result.map(named(nodeOf, to), (node) => ({ kind: "drag", from, to: { node } })),
  );
};

/** The page action an agent's flat input names, refs turned into the DOM
 * nodes they name (`nodeOf`: nothing for a ref that names none), or the
 * refusal saying what's missing. */
export function actionOf(
  input: ActInput,
  nodeOf: (ref: string) => number | undefined,
): Got<WebAction> {
  switch (input.action) {
    case "click":
      return Result.map(target(input, nodeOf), (target) => ({ kind: "click", target }));
    case "double-click":
      return Result.map(target(input, nodeOf), (target) => ({ kind: "click", target, count: 2 }));
    case "right-click":
      return Result.map(target(input, nodeOf), (target) => ({
        kind: "click",
        target,
        button: "right",
      }));
    case "hover":
      return Result.map(target(input, nodeOf), (target) => ({ kind: "hover", target }));
    case "type": {
      const { text } = input;
      if (text === undefined) return missing(input, "text");
      return Result.map(node(input, nodeOf), (node) => ({
        kind: "type",
        node,
        text,
        ...(input.replace ? { replace: true } : {}),
        ...(input.submit ? { submit: true } : {}),
      }));
    }
    case "select": {
      const { values } = input;
      if (!values?.length) return missing(input, "values");
      return Result.map(node(input, nodeOf), (node) => ({
        kind: "select",
        node,
        values: [...values],
      }));
    }
    case "press":
      return press(input, nodeOf);
    case "scroll":
      return scroll(input, nodeOf);
    case "drag":
      return drag(input, nodeOf);
  }
}

const MODIFIERS = ["Alt", "Control", "Meta", "Shift"] as const;
type Modifier = (typeof MODIFIERS)[number];

/** A key as agents write it, `Control+A`, as Matter takes it: the key and its modifiers. */
export function keyOf(
  written: string,
): Result.Result<{ key: string; modifiers?: Modifier[] }, BadInput> {
  const parts = written
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  const key = parts.pop() ?? written;
  const modifiers = parts.filter((part): part is Modifier =>
    (MODIFIERS as readonly string[]).includes(part),
  );
  if (modifiers.length !== parts.length)
    return Result.fail(
      new BadInput({
        problem: `${written} isn't a key: modifiers are Alt, Control, Meta and Shift.`,
      }),
    );
  return Result.succeed(modifiers.length ? { key, modifiers } : { key });
}
