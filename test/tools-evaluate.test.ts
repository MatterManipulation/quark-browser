// An agent runs its own script in a tab it opened, as T3 Code's preview_evaluate:
// admitted as its other acts on that site are, its value answered as JSON,
// bounded and said so when cut; a tab the person opened or another agent's is
// refused with words that send it to the reading tools.
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { VALUE_CHARS } from "../src/agents/acting.js";
import type { AgentActor } from "../src/pages/model.js";
import { BUDGET } from "../src/reading.js";
import { type BrowserRig, browserRig } from "./browser-rig.js";
import { A, agent, codeOf, through } from "./rig.js";
import { handleIn, open } from "./tools-rig.js";

const own = agent("own");
const SCRIPT = "document.title = 'Changed'; ({ title: document.title, links: 3 })";

/** The page answers the agent's script, and only it, with `result`. */
const answers = (r: BrowserRig, result: Record<string, unknown>) => {
  r.core.knobs.instead = ({ method, params }) =>
    method === "Runtime.evaluate" && params.expression === SCRIPT
      ? Effect.succeed(result)
      : undefined;
};
const scriptsSent = (r: BrowserRig) =>
  r.core.sent.filter(
    (each) => each.method === "Runtime.evaluate" && each.params.expression === SCRIPT,
  );
const run = (r: BrowserRig, actor: AgentActor, tab: string, script = SCRIPT) =>
  r.calling(actor, r.tools.evaluate({ tab, script }));

it.effect(
  "an agent's script runs in its own tab, in the page's own world, and its value comes back as JSON",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, own);
      answers(r, { result: { type: "object", value: { title: "Changed", links: 3 } } });
      expect(yield* through(run(r, own, tab))).toBe('{"title":"Changed","links":3}');
      // The page's own world: no context of Browser's, the value by value, a promise awaited.
      expect(scriptsSent(r).map((each) => each.params)).toEqual([
        { expression: SCRIPT, returnByValue: true, awaitPromise: true },
      ]);
      expect((yield* r.browser.tab(tab)).log.at(-1)?.text).toBe("Ran a script");
      // A value JSON can't hold is said in words.
      answers(r, { result: { type: "undefined" } });
      expect(yield* through(run(r, own, tab))).toBe("undefined");
    }),
);

it.effect("a value past the budget is cut, and the answer says so", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const { tab } = yield* open(r, own);
    const long = "x".repeat(BUDGET.answer * 2);
    answers(r, { result: { type: "string", value: long } });
    const said = yield* through(run(r, own, tab));
    expect(said.length).toBeLessThanOrEqual(BUDGET.answer);
    expect(said.startsWith(JSON.stringify(long).slice(0, VALUE_CHARS))).toBe(true);
    expect(said).toContain("Cut at 7,800 of 16,002 characters");
  }),
);

it.effect(
  "a tab the person opened, or another agent's, runs nothing, and the agent is sent to the reading tools",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const person = yield* r.tab("https://b.test/");
      const { tab: another } = yield* open(r, agent("own", "agent-two"));
      for (const tab of [person, another]) {
        const failure = yield* Effect.flip(run(r, own, tab));
        expect(failure.code).toBe("TAB_NOT_YOURS");
        expect(failure).toMatchObject({ agentGuidance: expect.stringContaining("snapshot") });
      }
      expect(scriptsSent(r)).toEqual([]);
    }),
);

it.effect("a site the person blocked runs no script", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const { tab } = yield* open(r, own);
    yield* r.pages.answer((yield* r.browser.defaultProfile).id, A, "agents", false);
    expect(yield* through(codeOf(run(r, own, tab)))).toBe("WEB_SITE_DENIED");
    expect(scriptsSent(r)).toEqual([]);
  }),
);

it.effect("a script that throws says what it threw", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const { tab } = yield* open(r, own);
    answers(r, {
      result: { type: "object" },
      exceptionDetails: {
        text: "Uncaught",
        exception: { description: "ReferenceError: nothing is not defined" },
      },
    });
    const failure = yield* through(Effect.flip(run(r, own, tab)));
    expect(failure.code).toBe("WEB_SCRIPT_FAILED");
    expect(failure.message).toContain("ReferenceError: nothing is not defined");
  }),
);

/** The page runs the agent's script until Browser's word to end it arrives,
 * as Chromium runs an endless loop: `started` once it runs, `ended` once ended.
 * `cancelled`: Browser took its command back, which Matter waits on for good. */
const busy = (r: BrowserRig) =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const ended = yield* Deferred.make<void>();
    let cancelled = false;
    r.core.knobs.instead = ({ method, params }) =>
      method === "Runtime.evaluate" && params.expression === SCRIPT
        ? Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Deferred.await(ended)),
            Effect.as({ result: { type: "undefined" } }),
            Effect.onInterrupt(() =>
              Effect.sync(() => {
                cancelled = true;
              }),
            ),
          )
        : method === "Runtime.terminateExecution"
          ? Deferred.succeed(ended, undefined).pipe(Effect.as({}))
          : undefined;
    // Whether the page's script was ended, Browser's work done or not.
    const endedInPage = Deferred.await(ended).pipe(
      Effect.timeoutOption("5 seconds"),
      Effect.map(Option.isSome),
    );
    return { started: Deferred.await(started), endedInPage, cancelled: () => cancelled };
  });

it.effect(
  "a script that doesn't finish in 15 seconds is ended in the page, and the agent told what may still run",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, own);
      const page = yield* busy(r);
      const failure = yield* through(Effect.flip(run(r, own, tab)));
      expect(failure.code).toBe("WEB_SCRIPT_TIMED_OUT");
      expect(failure.message).toBe(
        "The script didn't finish in 15 seconds. What it already started on the page may still run.",
      );
      expect(yield* through(page.endedInPage)).toBe(true);
      expect(page.cancelled()).toBe(false);
    }),
);

it.effect("the person's Stop or their taking the tab over ends the script in the page", () =>
  Effect.gen(function* () {
    // Stop: the agent's call ends.
    const stopped = yield* browserRig;
    const one = yield* open(stopped, own);
    const stopping = yield* busy(stopped);
    const running = yield* Effect.forkChild(through(run(stopped, own, one.tab)));
    yield* through(stopping.started);
    yield* Fiber.interrupt(running);
    expect(yield* through(stopping.endedInPage)).toBe(true);
    expect(stopping.cancelled()).toBe(false);
    // Takeover: the person's input in the page.
    const taken = yield* browserRig;
    const two = yield* open(taken, own);
    const taking = yield* busy(taken);
    const going = yield* Effect.forkChild(through(codeOf(run(taken, own, two.tab))));
    yield* through(taking.started);
    taken.core.personInput(yield* handleIn(taken, two.tab));
    expect(yield* Fiber.join(going)).toBe("WEB_PERSON_DRIVING");
    expect(yield* through(taking.endedInPage)).toBe(true);
    expect(taking.cancelled()).toBe(false);
  }),
);

it.effect(
  "a script that opens a dialog answers at once with it, whatever the page does with Browser's word to end the script",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, own);
      r.core.knobs.instead = ({ handle, method, params }) => {
        if (method === "Runtime.evaluate" && params.expression === SCRIPT) {
          r.core.emit({
            type: "cdp",
            handle,
            method: "Page.javascriptDialogOpening",
            params: { type: "confirm", message: "Delete it?", url: "https://a.test/" },
          });
          return Effect.never;
        }
        // The dialog holds the page: its answer to the end of the script waits on it too.
        return method === "Runtime.terminateExecution" ? Effect.never : undefined;
      };
      expect(yield* through(run(r, own, tab))).toBe(
        "A confirm dialog opened: \"Delete it?\", so the script's value didn't come back. Answer it with dialog.",
      );
    }),
);

it.effect(
  "a script the page's parser hands back isn't run again once the agent's call is over",
  () =>
    Effect.gen(function* () {
      const script = "await fetch('/order')";
      /** The script's first run handed back, after `meanwhile`: whether it ran again. */
      const ranAgain = (
        meanwhile: (
          r: BrowserRig,
          handle: string,
          call: Fiber.Fiber<unknown, unknown>,
        ) => Effect.Effect<unknown, unknown>,
      ) =>
        Effect.gen(function* () {
          const r = yield* browserRig;
          const { tab } = yield* open(r, own);
          const asked = yield* Deferred.make<void>();
          const refused = yield* Deferred.make<void>();
          const again = yield* Deferred.make<void>();
          r.core.knobs.instead = ({ params }) => {
            if (params.expression !== script) return undefined;
            if (params.replMode)
              return Deferred.succeed(again, undefined).pipe(
                Effect.as({ result: { type: "undefined" } }),
              );
            return Deferred.succeed(asked, undefined).pipe(
              Effect.andThen(Deferred.await(refused)),
              Effect.as({
                result: { type: "object" },
                exceptionDetails: { scriptId: "7", exception: { className: "SyntaxError" } },
              }),
            );
          };
          const call = yield* Effect.forkChild(Effect.exit(run(r, own, tab, script)));
          yield* through(Deferred.await(asked));
          yield* meanwhile(r, yield* handleIn(r, tab), call);
          yield* Deferred.succeed(refused, undefined);
          return yield* through(
            Deferred.await(again).pipe(
              Effect.timeoutOption("5 seconds"),
              Effect.map(Option.isSome),
            ),
          );
        });
      expect(yield* ranAgain(() => Effect.void)).toBe(true);
      expect(yield* ranAgain((_r, _handle, call) => Fiber.interrupt(call))).toBe(false);
      const takenOver = ranAgain((r, handle, call) =>
        Effect.andThen(r.pages.control(handle, "take"), Fiber.await(call)),
      );
      expect(yield* takenOver).toBe(false);
    }),
);

it.effect("closing a tab whose script never answers takes nothing back", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const { tab } = yield* open(r, own);
    let cancelled = false;
    r.core.knobs.instead = ({ params }) =>
      params.expression === SCRIPT
        ? Effect.never.pipe(
            Effect.onInterrupt(() =>
              Effect.sync(() => {
                cancelled = true;
              }),
            ),
          )
        : undefined;
    expect(yield* through(codeOf(run(r, own, tab)))).toBe("WEB_SCRIPT_TIMED_OUT");
    yield* through(r.calling(own, r.tools.close({ tab })));
    yield* TestClock.adjust("1 second");
    expect(cancelled).toBe(false);
  }),
);
