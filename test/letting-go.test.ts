// What an agent's step held of a page is let go once the step is over,
// however it ended: the objects it resolved, and the watch on where its
// presses land. Held, each would keep the view it was in, long gone, in the
// page's memory. Nothing waits on it, and nothing takes it back.
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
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
/** How many times Browser had the page end its landing watch, past reading its answer. */
const stops = (r: Rig) =>
  r.core.sent.filter(
    (each) =>
      each.method === "Runtime.evaluate" &&
      String(each.params.expression).includes("browser.landed"),
  ).length;

/** Runs `then` after each command the page answered; answers a wait for the
 * page's word that Browser ended its landing watch, the last thing it sends. */
const untilStopped = (r: Rig, then: (method: string, params: Record<string, unknown>) => void) =>
  Deferred.make<void>().pipe(
    Effect.map((stopped) => {
      r.core.knobs.after = ({ method, params }) =>
        Effect.suspend(() => {
          then(method, params);
          return stops(r) > 0 ? Effect.asVoid(Deferred.succeed(stopped, undefined)) : Effect.void;
        });
      return Deferred.await(stopped);
    }),
  );

const says = (r: Rig, handle: string, method: string) =>
  r.core.emit({
    type: "cdp",
    handle,
    method,
    params: { type: "alert", message: "Saved", url: "https://a.test/" },
  });

it.effect("each action's objects are its own, let go in one command once it is over", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(own);
    const actions: WebAction[] = [
      { ...click(), count: 2 },
      { kind: "type", node: FIELD, text: "x" },
      { kind: "press", key: "Enter", node: FIELD },
      { kind: "drag", from: { node: BUTTON }, to: { node: FIELD } },
    ];
    for (const [index, action] of actions.entries()) {
      yield* through(acting(r, handle, action));
      const groups = new Set(resolved(r));
      expect(groups.size).toBe(index + 1);
      expect(groups).not.toContain(undefined);
      expect(released(r)).toEqual([...groups]);
      // Last of all, when nothing of the action asks for them any more.
      expect(r.core.sent.at(-1)?.method).toBe("Runtime.releaseObjectGroup");
    }
    // Reading where its presses landed ended the watch: that takes no command.
    expect(stops(r)).toBe(0);
  }),
);

it.effect("an action that failed lets go of its objects, and of the watch on its presses", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(own);
    r.core.knobs.lands = () => FIELD;
    expect(yield* through(codeOf(acting(r, handle, click())))).toBe("WEB_LANDED_ELSEWHERE");
    expect(released(r)).toEqual([...new Set(resolved(r))]);
    expect(stops(r)).toBe(1);
  }),
);

it.effect("one the person took the page from lets go on the page as their click left it", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(own);
    const stopped = yield* untilStopped(r, (method, params) => {
      if (method === "Input.dispatchMouseEvent" && params.type === "mouseMoved")
        r.core.personInput(handle);
    });
    expect(yield* through(codeOf(acting(r, handle, click())))).toBe("WEB_PERSON_DRIVING");
    yield* stopped;
    expect(released(r)).toEqual([...new Set(resolved(r))]);
    expect(stops(r)).toBe(1);
  }),
);

it.effect("one its page's dialog ended lets go once the dialog is answered, never before", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(own);
    const stopped = yield* untilStopped(r, () => {});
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
    yield* stopped;
    expect(released(r)).toEqual([...new Set(resolved(r))]);
    expect(stops(r)).toBe(1);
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
