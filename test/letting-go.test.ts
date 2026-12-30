// What an agent's step held of a page is let go once the step is over,
// however it ended: the objects it resolved, and the watch on where its
// presses land. Held, each would keep the view it was in, long gone, in the
// page's memory. Nothing waits on it, and nothing takes it back.
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import type { WebAction } from "../src/pages/model.js";
import { BUTTON, FIELD } from "./core.js";
import { agent, click, codeOf, type Rig, rig, through } from "./rig.js";

const own = agent("own");
const acting = (r: Rig, handle: string, action: WebAction) =>
  r.calling(own, r.pages.act(handle, action, own));

/** The groups of the objects Browser resolved, a name for each time. */
const resolved = (r: Rig) =>
  r.core.sent
    .filter((each) => each.method === "DOM.resolveNode")
    .map((each) => each.params.objectGroup);
const released = (r: Rig) =>
  r.core.sent
    .filter((each) => each.method === "Runtime.releaseObjectGroup")
    .map((each) => each.params.objectGroup);
/** Runs `then` after each command the page answered; answers a wait for the
 * next operation to end its landing watch, the last thing each sends. */
const ends = (r: Rig, then: (method: string, params: Record<string, unknown>) => void = () => {}) =>
  Queue.unbounded<void>().pipe(
    Effect.map((ended) => {
      r.core.knobs.after = ({ method, params }) =>
        Effect.suspend(() => {
          then(method, params);
          return method === "Runtime.evaluate" &&
            String(params.expression).includes("browser.landed")
            ? Effect.asVoid(Queue.offer(ended, undefined))
            : Effect.void;
        });
      return Queue.take(ended);
    }),
  );

const says = (r: Rig, handle: string, method: string) =>
  r.core.emit({
    type: "cdp",
    handle,
    method,
    params: { type: "alert", message: "Saved", url: "https://a.test/" },
  });

it.effect("each action's objects are its own, let go with its landing watch once it is over", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(own);
    const ended = yield* ends(r);
    const actions: WebAction[] = [
      { ...click(), count: 2 },
      { kind: "type", node: FIELD, text: "x" },
      { kind: "press", key: "Enter", node: FIELD },
      { kind: "drag", from: { node: BUTTON }, to: { node: FIELD } },
    ];
    for (const [index, action] of actions.entries()) {
      yield* through(acting(r, handle, action));
      yield* ended;
      const groups = new Set(resolved(r));
      expect(groups.size).toBe(index + 1);
      expect(groups).not.toContain(undefined);
      expect(released(r)).toEqual([...groups]);
      // Last of all, when nothing of the action asks for them any more.
      expect(r.core.sent.at(-2)?.method).toBe("Runtime.releaseObjectGroup");
      expect(r.core.page(handle).landing).toBeUndefined();
    }
  }),
);

it.effect("an action that failed lets go of its objects, and of the watch on its presses", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(own);
    const ended = yield* ends(r);
    r.core.knobs.lands = () => FIELD;
    expect(yield* through(codeOf(acting(r, handle, click())))).toBe("WEB_LANDED_ELSEWHERE");
    yield* ended;
    expect(released(r)).toEqual([...new Set(resolved(r))]);
    expect(r.core.page(handle).landing).toBeUndefined();
  }),
);

it.effect("one the person took the page from lets go on the page as their click left it", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(own);
    const ended = yield* ends(r, (method, params) => {
      if (method === "Input.dispatchMouseEvent" && params.type === "mouseMoved")
        r.core.personInput(handle);
    });
    expect(yield* through(codeOf(acting(r, handle, click())))).toBe("WEB_PERSON_DRIVING");
    yield* ended;
    expect(released(r)).toEqual([...new Set(resolved(r))]);
    expect(r.core.page(handle).landing).toBeUndefined();
  }),
);

it.effect("one its page's dialog ended lets go once the dialog is answered, never before", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(own);
    const ended = yield* ends(r);
    r.core.knobs.instead = ({ method, params }) => {
      if (method !== "Input.dispatchMouseEvent" || params.type !== "mousePressed") return undefined;
      says(r, handle, "Page.javascriptDialogOpening");
      return Effect.never;
    };
    expect(yield* through(acting(r, handle, click()))).toMatchObject({
      dialog: { message: "Saved" },
    });
    yield* r.heard(handle);
    expect(released(r)).toEqual([]);
    says(r, handle, "Page.javascriptDialogClosed");
    yield* ended;
    expect(released(r)).toEqual([...new Set(resolved(r))]);
    expect(r.core.page(handle).landing).toBeUndefined();
  }),
);

it.effect(
  "a scroll of the person's as the click ends keeps nothing: where it landed isn't read, the watch ends all the same",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.opened(own);
      const ended = yield* ends(r, (method, params) => {
        if (method === "Input.dispatchMouseEvent" && params.type === "mouseReleased")
          r.core.personInput(handle, { kind: "mouseWheel", from: "page" });
      });
      yield* through(acting(r, handle, click()));
      yield* ended;
      expect(
        r.core.sent.some((each) => String(each.params.functionDeclaration).includes("findIndex")),
      ).toBe(false);
      expect(r.core.page(handle).landing).toBeUndefined();
    }),
);

it.effect("one that lets go late leaves the next click's watch: its miss is told", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(own);
    const pressing = yield* Deferred.make<void>();
    // The first click's word is held until the second's watch is on.
    let held = false;
    r.core.knobs.instead = ({ method }) => {
      if (method !== "Runtime.releaseObjectGroup" || held) return undefined;
      held = true;
      return Effect.as(Deferred.await(pressing), {});
    };
    const ended = yield* ends(r);
    yield* through(acting(r, handle, click()));
    r.core.knobs.lands = () => FIELD;
    const inputs = r.core.knobs.after;
    r.core.knobs.after = (sent) =>
      sent.method === "Input.dispatchMouseEvent" && sent.params.type === "mouseMoved"
        ? Deferred.succeed(pressing, undefined).pipe(Effect.andThen(ended))
        : inputs(sent);
    expect(yield* through(codeOf(acting(r, handle, click())))).toBe("WEB_LANDED_ELSEWHERE");
  }),
);

it.effect(
  "a page that never answers it holds up nothing: the action answers, the page closes, and it is never taken back",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const asked = yield* Deferred.make<void>();
      let takenBack = false;
      r.core.knobs.instead = ({ method }) =>
        method === "Runtime.releaseObjectGroup"
          ? Deferred.succeed(asked, undefined).pipe(
              Effect.andThen(Effect.never),
              Effect.onInterrupt(() =>
                Effect.sync(() => {
                  takenBack = true;
                }),
              ),
            )
          : undefined;
      const scope = yield* Scope.make();
      const handle = yield* r.opened(own).pipe(Scope.provide(scope));
      expect(yield* through(acting(r, handle, click()))).toMatchObject({ settled: true });
      yield* Deferred.await(asked);
      yield* through(acting(r, handle, click()));
      yield* Scope.close(scope, Exit.void);
      expect(r.core.closed).toEqual([handle]);
      expect(takenBack).toBe(false);
    }),
);

it.effect("what an agent's script threw is let go too", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(own);
    const script = "nothing()";
    r.core.knobs.instead = ({ params }) =>
      params.expression === script
        ? Effect.succeed({ result: { type: "object" }, exceptionDetails: { text: "Uncaught" } })
        : undefined;
    const run = r.calling(own, r.pages.evaluate(handle, script, own));
    expect(yield* through(codeOf(run))).toBe("WEB_SCRIPT_FAILED");
    const group = r.core.sent.find((each) => each.params.expression === script)?.params.objectGroup;
    expect(group).toBeDefined();
    expect(released(r)).toEqual([group]);
  }),
);
