// What an agent's action does on a page and says it did: keys, a disabled or
// covered element, a point with nothing there, a new tab, a form held back, a
// prompt, a dialog, the system's file picker; and the pictures it takes.
import { expect, it } from "@effect/vitest";
import { WebFailed } from "@matter/sdk";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { PROMPT_ASKED } from "../src/devtools/guards.js";
import type { WebAction } from "../src/pages/model.js";
import { BUTTON, FIELD } from "./core.js";

/** The page's body, which holds all it draws. */
const BODY = 1;

import { agent, click, codeOf, type Rig, rig, through } from "./rig.js";

const own = agent("own");

/** The agent that works on its own acts on the page. */
const acting = (r: Rig, handle: string, action: WebAction) =>
  r.calling(own, r.pages.act(handle, action, own));

/** Chromium's refusal of a command, as Matter forwards it. */
const chromiumRefused = (description: string) =>
  Effect.fail(new WebFailed({ reason: "WEB_COMMAND_FAILED", description }));

/** Each mouse release in the page also does `then`: what the page does as it's clicked. */
const onRelease = (r: Rig, then: (handle: string) => void) => {
  r.core.knobs.after = ({ handle, method, params }) =>
    Effect.sync(() => {
      if (method === "Input.dispatchMouseEvent" && params.type === "mouseReleased") then(handle);
    });
};

it.effect(
  "a press waits for the page to take the pointer's move, but not for a tab behind to draw: it goes after it, and has it taken",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.opened(own);
      const taken: string[] = [];
      let drawn = yield* Deferred.make<void>();
      let soon = true;
      r.core.knobs.after = ({ method, params }) =>
        Effect.gen(function* () {
          if (method !== "Input.dispatchMouseEvent") return;
          if (params.type === "mousePressed") yield* Deferred.succeed(drawn, undefined);
          else if (params.type === "mouseMoved" && !params.buttons)
            yield* soon ? Effect.sleep(20) : Deferred.await(drawn);
          taken.push(String(params.type));
        });
      yield* through(acting(r, handle, click()));
      expect(taken).toEqual(["mouseMoved", "mousePressed", "mouseReleased"]);
      // Behind another tab it draws once a second: only a press has it answer sooner.
      soon = false;
      const { x, y } = { x: 10, y: 10 };
      for (const action of [
        click(),
        { kind: "type", node: FIELD, text: "hi" },
        { kind: "drag", from: { node: BUTTON }, to: { at: { x, y } } },
      ] satisfies WebAction[]) {
        drawn = yield* Deferred.make<void>();
        const before = r.core.inputs().length;
        yield* through(acting(r, handle, action));
        const sent = r.core.inputs().slice(before);
        expect(sent.map((each) => each.params.type).slice(0, 2)).toEqual([
          "mouseMoved",
          "mousePressed",
        ]);
      }
    }),
);

it.effect(
  "input the page hasn't answered is never taken back: not when a press fails, the person takes the page, or a dialog opens",
  () =>
    Effect.gen(function* () {
      const dialog = {
        method: "Page.javascriptDialogOpening",
        params: { type: "alert", message: "Wait" },
      };
      for (const [ends, unanswered] of [
        ["press fails", "mouseMoved"],
        ["person takes it", "mouseMoved"],
        ["dialog opens", "mouseMoved"],
        ["dialog opens", "mousePressed"],
      ] as const) {
        const r = yield* rig;
        const handle = yield* r.opened(own);
        const waits = yield* Deferred.make<void>();
        let takenBack = false;
        r.core.knobs.instead = ({ method, params }) => {
          if (method !== "Input.dispatchMouseEvent") return undefined;
          if (params.type === unanswered) {
            if (ends === "dialog opens") {
              r.core.emit({ type: "cdp", handle, ...dialog });
              Deferred.doneUnsafe(waits, Effect.void);
            }
            return Effect.never.pipe(
              Effect.onInterrupt(() =>
                Effect.sync(() => {
                  takenBack = true;
                }),
              ),
            );
          }
          if (params.type !== "mousePressed") return undefined;
          return Deferred.succeed(waits, undefined).pipe(
            Effect.andThen(ends === "press fails" ? chromiumRefused("No press") : Effect.never),
          );
        };
        const acting$ = yield* Effect.forkChild(Effect.exit(acting(r, handle, click())));
        yield* through(Deferred.await(waits));
        if (ends === "person takes it") yield* r.pages.control(handle, "take");
        const { _tag } = yield* through(Fiber.join(acting$));
        const said = `${ends}, ${unanswered}`;
        expect(_tag, said).toBe(ends === "dialog opens" ? "Success" : "Failure");
        expect(takenBack, said).toBe(false);
      }
    }),
);

it.effect(
  "a move that fails stops the press after it, but once the press went only where that landed counts",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.opened(own);
      const inputs = () => r.core.inputs().map((each) => each.params.type);
      let answers: Effect.Effect<never, WebFailed> = chromiumRefused("No move");
      r.core.knobs.instead = ({ method, params }) =>
        method === "Input.dispatchMouseEvent" && params.type === "mouseMoved" ? answers : undefined;
      expect(yield* through(codeOf(acting(r, handle, click())))).toBe("WEB_FAILED");
      expect(inputs()).toEqual(["mouseMoved"]);
      // It fails only after the press landed, or never answers at all.
      for (const late of [Effect.sleep(80).pipe(Effect.andThen(answers)), Effect.never]) {
        answers = late;
        r.core.knobs.lands = () => BUTTON;
        yield* through(acting(r, handle, click()));
        r.core.knobs.lands = () => FIELD;
        expect(yield* through(codeOf(acting(r, handle, click())))).toBe("WEB_LANDED_ELSEWHERE");
      }
    }),
);

it.effect(
  "a key aimed at an element goes to it: Browser focuses it first, and sends no press",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.opened(own);
      yield* through(acting(r, handle, { kind: "press", key: "ArrowRight", node: FIELD }));
      expect(r.core.page(handle).focused).toEqual([FIELD]);
      // Matter sends keys to the page's own focused element, so no press moves
      // the person's focus to route them.
      expect(r.core.sent.some((each) => each.method === "Input.dispatchMouseEvent")).toBe(false);
      const focus = r.core.sent.findIndex(
        (each) =>
          each.method === "Runtime.callFunctionOn" &&
          String(each.params.functionDeclaration).includes("focus()"),
      );
      expect(focus).toBeGreaterThan(-1);
      expect(focus).toBeLessThan(
        r.core.sent.findIndex((each) => each.method === "Input.dispatchKeyEvent"),
      );
    }),
);

it.effect(
  "a click on a checkbox that something else is over, or too small to press, presses its label, and the landing check is of that press; one at its own middle is pressed there, its label never asked for, and other actions aim at the checkbox",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.opened(own);
      const page = r.core.page(handle);
      // The button stands for the field's label: pressed in its stead, at its middle.
      page.labels = { [FIELD]: BUTTON };
      page.holds = [];
      let size = 20;
      let covered = false;
      let asked = 0;
      r.core.knobs.instead = ({ method, params }) => {
        if (String(params.functionDeclaration).includes("offsetWidth")) asked += 1;
        if (method === "Accessibility.getPartialAXTree")
          return Effect.succeed({
            nodes: [{ nodeId: "1", role: { value: "checkbox" }, name: { value: "Keep" } }],
          });
        if (method === "DOM.getContentQuads" && params.backendNodeId === FIELD) {
          const [right, bottom] = [100 + size, 105 + size];
          return Effect.succeed({ quads: [[100, 105, right, 105, right, bottom, 100, bottom]] });
        }
        if (method === "DOM.getNodeForLocation" && covered && Number(params.y) > 100)
          return Effect.succeed({ backendNodeId: BODY });
        return undefined;
      };
      yield* through(acting(r, handle, click(FIELD)));
      expect(r.core.inputs().at(-1)?.params).toMatchObject({ x: 110, y: 115 });
      expect(asked).toBe(0);
      // Clipped to a pixel, which a phone-size page draws smaller still.
      size = 0.999;
      yield* through(acting(r, handle, click(FIELD)));
      expect(r.core.inputs().at(-1)?.params).toMatchObject({ x: 50, y: 35 });
      size = 20;
      // The page draws its own box over it.
      covered = true;
      yield* through(acting(r, handle, click(FIELD)));
      expect(r.core.inputs().at(-1)?.params).toMatchObject({ x: 50, y: 35 });
      covered = false;
      yield* through(acting(r, handle, { kind: "hover", target: { node: FIELD } }));
      expect(r.core.inputs().at(-1)?.params).toMatchObject({ x: 110, y: 115 });
      // Right after its label is found there, something else comes there.
      size = 0.999;
      const { lands } = r.core.knobs;
      r.core.knobs.after = ({ method }) =>
        Effect.sync(() => {
          if (method === "DOM.getNodeForLocation") r.core.knobs.lands = () => BODY;
        });
      expect(yield* through(codeOf(acting(r, handle, click(FIELD))))).toBe("WEB_LANDED_ELSEWHERE");
      r.core.knobs.lands = lands;
      // Disabled, it isn't pressed by its label either.
      page.disabled.push(FIELD);
      const sent = r.core.inputs().length;
      expect(yield* through(codeOf(acting(r, handle, click(FIELD))))).toBe("WEB_TARGET_DISABLED");
      expect(r.core.inputs()).toHaveLength(sent);
    }),
);

it.effect("a disabled element is said to be disabled, and nothing is sent to it", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(own);
    r.core.page(handle).disabled.push(BUTTON);
    expect(yield* through(codeOf(acting(r, handle, click())))).toBe("WEB_TARGET_DISABLED");
    expect(r.core.inputs()).toEqual([]);
  }),
);

it.effect(
  "where the page has no element at the aimed point, the agent is told so in Browser's words, with a next step",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.opened(own);
      r.core.knobs.instead = ({ method }) =>
        method === "DOM.getNodeForLocation"
          ? chromiumRefused("No node found at given location")
          : undefined;
      const failure = yield* through(Effect.flip(acting(r, handle, click())));
      expect(failure.code).toBe("WEB_UNREACHABLE");
      expect(failure.message).not.toMatch(/node found/i);
    }),
);

it.effect("a key with no element aimed at is only the key: no press to route it", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(own);
    yield* through(acting(r, handle, { kind: "press", key: "End" }));
    expect(
      r.core.inputs().map((each) => `${each.method}:${each.params.button ?? each.params.type}`),
    ).toEqual(["Input.dispatchKeyEvent:rawKeyDown", "Input.dispatchKeyEvent:keyUp"]);
  }),
);

it.effect(
  "an action says what it did beyond the page: a new tab the page opened, a form the browser held back",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.opened(own);
      onRelease(r, (target) => {
        // DevTools tells of every window.open; Matter's popup says it became a tab.
        r.core.emit({
          type: "cdp",
          handle: target,
          method: "Page.windowOpen",
          params: {
            url: "https://a.test/new",
            windowName: "_blank",
            windowFeatures: ["menubar", "toolbar"],
          },
        });
        r.core.emit({
          type: "popup",
          handle: target,
          url: "https://a.test/new",
          background: false,
        });
      });
      const acted = yield* through(acting(r, handle, click()));
      expect(acted).toMatchObject({ opened: { url: "https://a.test/new" } });
      // A tab isn't a window of its own that only the person can use.
      expect(acted).not.toHaveProperty("window");
      r.core.knobs.after = () => Effect.void;
      r.core.page(handle).invalid = { field: "Date", message: "Please fill in this field." };
      expect(yield* through(acting(r, handle, click()))).toMatchObject({
        invalid: { field: "Date", message: "Please fill in this field." },
      });
      // Enter in a field submits its form too, and is held back the same way.
      expect(
        yield* through(acting(r, handle, { kind: "type", node: FIELD, text: "x", submit: true })),
      ).toMatchObject({ invalid: { field: "Date", message: "Please fill in this field." } });
      const asked = r.core.sent.filter((each) =>
        String(each.params.functionDeclaration).includes("validationMessage"),
      );
      expect(
        asked
          .slice(-2)
          .map((each) => (each.params.arguments as { value?: unknown }[] | undefined)?.[0]?.value),
      ).toEqual([false, true]);
    }),
);

it.effect("an action whose page asked a prompt says so: the page got no answer", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(own);
    onRelease(r, (target) =>
      r.core.emit({
        type: "cdp",
        handle: target,
        method: "Runtime.consoleAPICalled",
        params: {
          type: "debug",
          args: [
            { type: "string", value: PROMPT_ASKED },
            { type: "string", value: JSON.stringify({ message: "Your name?", defaultText: "x" }) },
          ],
        },
      }),
    );
    expect(yield* through(acting(r, handle, click()))).toMatchObject({
      prompted: { message: "Your name?", defaultText: "x" },
    });
    // Browser's own word, never the page's log.
    expect((yield* r.calling(own, r.pages.logs(handle, own, 0))).console).toEqual([]);
  }),
);

it.effect(
  "an action that opens a dialog answers at once with it: the page's scripts wait on the dialog, so Browser asks nothing more of them",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.opened(own);
      let open = false;
      r.core.knobs.instead = ({ handle: target, method, params }) => {
        // The press opens a dialog: as Chromium does, it answers once the dialog closes.
        if (method === "Input.dispatchMouseEvent" && params.type === "mousePressed") {
          open = true;
          r.core.emit({
            type: "cdp",
            handle: target,
            method: "Page.javascriptDialogOpening",
            params: { type: "confirm", message: "Proceed?", url: "https://a.test/" },
          });
          return Effect.never;
        }
        // While the dialog is open, the page runs no script and takes no input.
        return open && (method === "Runtime.callFunctionOn" || method.startsWith("Input."))
          ? Effect.never
          : undefined;
      };
      expect(yield* through(acting(r, handle, click()))).toMatchObject({
        dialog: { kind: "confirm", message: "Proceed?" },
      });
    }),
);

it.effect(
  "a dialog the page opens once it took the action's input is the action's answer: Browser stops waiting on the page's scripts",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.opened(own);
      let open = false;
      r.core.knobs.instead = ({ handle: target, method, params }) => {
        // The page's timer opens a dialog as Browser waits for the page to go quiet.
        if (
          !open &&
          method === "Runtime.evaluate" &&
          String(params.expression).includes("browser.quiet")
        ) {
          open = true;
          r.core.emit({
            type: "cdp",
            handle: target,
            method: "Page.javascriptDialogOpening",
            params: { type: "alert", message: "Saved", url: "https://a.test/" },
          });
        }
        // While the dialog is open, the page runs no script.
        return open && (method === "Runtime.callFunctionOn" || method === "Runtime.evaluate")
          ? Effect.never
          : undefined;
      };
      expect(yield* through(acting(r, handle, click()))).toMatchObject({
        dialog: { kind: "alert", message: "Saved" },
      });
      expect(r.core.page(handle).clicked).toEqual([BUTTON]);
    }),
);

it.effect(
  "an action on a page whose dialog already waits answers at once with the dialog, asking nothing of the page",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.opened(own);
      r.core.emit({
        type: "cdp",
        handle,
        method: "Page.javascriptDialogOpening",
        params: { type: "alert", message: "Saved", url: "https://a.test/" },
      });
      yield* r.heard(handle);
      // While the dialog is open, the page runs no script and takes no input.
      r.core.knobs.instead = ({ method }) =>
        method === "Runtime.callFunctionOn" || method.startsWith("Input.")
          ? Effect.never
          : undefined;
      expect(yield* through(acting(r, handle, click()))).toMatchObject({
        dialog: { kind: "alert", message: "Saved" },
      });
      expect(r.core.inputs()).toEqual([]);
    }),
);

it.effect(
  "a field's own inner part isn't covered by the field: a date's day box is clicked, and what truly covers an element is named",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.opened(own);
      const page = r.core.page(handle);
      // Node 77 is a date field's day box, inside the field Matter hits (FIELD here).
      page.holds = [[FIELD, 77]];
      yield* through(acting(r, handle, click(77)));
      expect(r.core.inputs().map((each) => each.method)).toContain("Input.dispatchMouseEvent");
      // Something that holds neither is over it.
      page.holds = [];
      const before = r.core.inputs().length;
      expect(yield* through(codeOf(acting(r, handle, click(77))))).toBe("WEB_TARGET_COVERED");
      expect(r.core.inputs()).toHaveLength(before);
    }),
);

it.effect("what covers an element is named by its words when it has no name of its own", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(own);
    const page = r.core.page(handle);
    page.holds = [];
    page.words = { [FIELD]: "Overlay (click to remove)" };
    r.core.knobs.instead = ({ method, params }) =>
      method === "Accessibility.getPartialAXTree" && params.backendNodeId === FIELD
        ? Effect.succeed({
            nodes: [{ nodeId: "1", role: { value: "generic" }, name: { value: "" } }],
          })
        : undefined;
    expect(yield* through(Effect.flip(acting(r, handle, click(77))))).toMatchObject({
      code: "WEB_TARGET_COVERED",
      message: 'Something else is over it: "Overlay (click to remove)".',
    });
  }),
);

it.effect(
  "input that reaches another element than the one aimed at fails with what it reached, and types nothing; a page gone on, or a point aimed at no element, claims nothing",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.opened(own);
      const page = r.core.page(handle);
      const lands = r.core.knobs.lands;
      // Right after the hit test passes, the page puts `node` there.
      const movesIn = (node: number) => {
        r.core.knobs.lands = lands;
        r.core.knobs.after = ({ method }) =>
          Effect.sync(() => {
            if (method === "DOM.getNodeForLocation") r.core.knobs.lands = () => node;
          });
      };
      movesIn(FIELD);
      expect(yield* through(Effect.flip(acting(r, handle, click())))).toMatchObject({
        code: "WEB_LANDED_ELSEWHERE",
        on: 'textbox "Email"',
      });
      // Input that reached what holds the button (the page's body, as a real
      // page's input off by its zoom did) didn't reach the button.
      page.holds = [[BODY, BUTTON]];
      movesIn(BODY);
      expect(yield* through(codeOf(acting(r, handle, click())))).toBe("WEB_LANDED_ELSEWHERE");
      movesIn(BUTTON);
      expect(
        yield* through(codeOf(acting(r, handle, { kind: "type", node: FIELD, text: "x" }))),
      ).toBe("WEB_LANDED_ELSEWHERE");
      expect(page.typed).toEqual([]);
      // A page gone on to another document can't be asked: nothing is claimed.
      movesIn(FIELD);
      r.core.knobs.instead = ({ method, params }) =>
        method === "Runtime.callFunctionOn" &&
        String(params.functionDeclaration).includes("browser.landed") &&
        !String(params.functionDeclaration).includes("addEventListener")
          ? Effect.fail(new WebFailed({ reason: "WEB_COMMAND_FAILED", description: "No context" }))
          : undefined;
      yield* through(acting(r, handle, click()));
      expect(page.clicked.at(-1)).toBe(FIELD);
      r.core.knobs.instead = () => undefined;
      // A double click whose second press reaches the field says which press missed.
      r.core.knobs.after = () => Effect.void;
      let events = 0;
      r.core.knobs.lands = () => (events++ < 3 ? BUTTON : FIELD);
      expect(
        yield* through(Effect.flip(acting(r, handle, { ...click(), count: 2 as const }))),
      ).toMatchObject({ code: "WEB_LANDED_ELSEWHERE", press: 2, on: 'textbox "Email"' });
      // A point is where it lands: whatever the page has there takes it.
      r.core.knobs.lands = () => FIELD;
      yield* through(acting(r, handle, { kind: "click", target: { at: { x: 50, y: 35 } } }));
      expect(page.clicked.at(-1)).toBe(FIELD);
    }),
);

it.effect(
  "a click that would open the system's file picker is the person's: the agent is told to ask them",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.opened(own);
      r.core.page(handle).picksFile = [BUTTON];
      expect(yield* through(codeOf(acting(r, handle, click())))).toBe("WEB_FILE_PICKER");
      expect(r.core.inputs()).toEqual([]);
    }),
);

it.effect(
  "on a scrolled page Browser asks what is drawn at the page's own point: DevTools' hit test is in page coordinates",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.opened(own);
      r.core.knobs.instead = ({ method, params }) => {
        // Scrolled 500 px down the page.
        if (method === "Page.getLayoutMetrics")
          return Effect.succeed({
            cssVisualViewport: { clientWidth: 1000, clientHeight: 700, pageX: 0, pageY: 500 },
            cssLayoutViewport: { pageX: 0, pageY: 500, clientWidth: 1000 },
            layoutViewport: { clientWidth: 1000 },
          });
        if (method !== "DOM.getNodeForLocation") return undefined;
        // The button's viewport point, 20 to 50 down, is 520 to 550 of the page.
        const y = Number(params.y);
        return y >= 500 && y < 560
          ? Effect.succeed({ backendNodeId: BUTTON })
          : chromiumRefused("No node found at given location");
      };
      yield* through(acting(r, handle, click()));
      expect(r.core.page(handle).clicked).toEqual([BUTTON]);
    }),
);

it.effect(
  "a picture is Matter's, of the page or an area of it, over Matter's window colour, and says how many of its pixels make one of the page's",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.opened(own);
      yield* r.pages.setTheme("#1a1b26");
      const read = yield* r.calling(own, r.pages.snapshot(handle, { screenshot: true }, own));
      expect(read.screenshot).toEqual({ png: "iVBORw0KGgo=", width: 2000, height: 1400, scale: 2 });
      const area = { x: 10, y: 20, width: 80, height: 30 };
      expect(yield* r.calling(own, r.pages.capture(handle, own, area))).toMatchObject({
        width: 160,
        scale: 2,
      });
      expect(r.core.captures.map((each) => each.command)).toEqual([
        { kind: "capture", background: "#1a1b26" },
        { kind: "capture", rect: area, background: "#1a1b26" },
      ]);
    }),
);

it.effect(
  "a picture of an area is asked of Matter in the surface's box: at 200% an area of the page is twice its CSS pixels",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.opened(own);
      yield* r.pages.zoom(handle, 2);
      yield* r.until(handle, (state) => state.zoom === 2);
      const area = { x: 200, y: 100, width: 120, height: 80 };
      // Matter's picture comes at twice the surface's pixels, as on most screens.
      expect(yield* r.calling(own, r.pages.capture(handle, own, area))).toMatchObject({
        width: 480,
        scale: 4,
      });
      expect(r.core.captures.map((each) => each.command.rect)).toEqual([
        { x: 400, y: 200, width: 240, height: 160 },
      ]);
    }),
);

it.effect(
  "an action waits for XHR/Fetch it triggered before settling, while ignoring requests already in flight before it",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.opened(own);
      // A pre-existing long-poll was already open before the click and never finishes.
      r.core.emit({
        type: "cdp",
        handle,
        method: "Network.requestWillBeSent",
        params: {
          requestId: "prior-poll",
          type: "Fetch",
          request: { method: "GET", url: "https://a.test/events" },
        },
      });
      yield* r.heard(handle);
      // Clicking starts a new fetch that finishes after 200ms.
      const fetchSent = yield* Deferred.make<void>();
      r.core.knobs.after = ({ handle: target, method, params }) =>
        method === "Input.dispatchMouseEvent" && params.type === "mouseReleased"
          ? Effect.sync(() => {
              r.core.emit({
                type: "cdp",
                handle: target,
                method: "Network.requestWillBeSent",
                params: {
                  requestId: "act-fetch",
                  type: "Fetch",
                  request: { method: "POST", url: "https://a.test/save" },
                },
              });
            }).pipe(Effect.andThen(Deferred.succeed(fetchSent, undefined)), Effect.asVoid)
          : Effect.void;
      const acting$ = yield* Effect.forkChild(acting(r, handle, click()));
      yield* Deferred.await(fetchSent);
      yield* r.heard(handle);
      // Past the 120ms quiet window, the action is still waiting on its fetch.
      yield* TestClock.adjust("200 millis");
      expect(acting$.pollUnsafe()).toBeUndefined();
      // Once the fetch responds, the action settles cleanly even though prior-poll stays open.
      r.core.emit({
        type: "cdp",
        handle,
        method: "Network.responseReceived",
        params: { requestId: "act-fetch", type: "Fetch", response: { status: 200 } },
      });
      yield* r.heard(handle);
      yield* TestClock.adjust("200 millis");
      expect(yield* Fiber.join(acting$)).toMatchObject({ settled: true });
    }),
);

it.effect(
  "a hanging XHR/Fetch started by an action caps its network wait at 1 s and settles on DOM quiet instead of hanging to the 3 s cap",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.opened(own);
      const sent = yield* Deferred.make<void>();
      r.core.knobs.after = ({ handle: target, method, params }) =>
        method === "Input.dispatchMouseEvent" && params.type === "mouseReleased"
          ? Effect.sync(() => {
              r.core.emit({
                type: "cdp",
                handle: target,
                method: "Network.requestWillBeSent",
                params: {
                  requestId: "new-long-poll",
                  type: "Fetch",
                  request: { method: "GET", url: "https://a.test/stream" },
                },
              });
            }).pipe(Effect.andThen(Deferred.succeed(sent, undefined)), Effect.asVoid)
          : Effect.void;
      const acting$ = yield* Effect.forkChild(acting(r, handle, click()));
      yield* Deferred.await(sent);
      yield* r.heard(handle);
      // Still waiting on the new request at 500 ms.
      yield* TestClock.adjust("500 millis");
      expect(acting$.pollUnsafe()).toBeUndefined();
      // Past the 1 s network cap (+ 120 ms quiet grace), settles cleanly even though stream stays open.
      yield* TestClock.adjust("700 millis");
      expect(yield* Fiber.join(acting$)).toMatchObject({ settled: true });
    }),
);

it.effect(
  "the page is told how long ago the action began, so what it started isn't taken for the page's own",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.opened(own);
      r.core.knobs.after = ({ method, params }) =>
        method === "Input.dispatchMouseEvent" && params.type === "mouseReleased"
          ? Effect.sleep("2 seconds")
          : Effect.void;
      yield* through(acting(r, handle, click()));
      const watch = r.core.sent.find((each) =>
        String(each.params.expression).includes("MutationObserver"),
      );
      expect(
        Number(/\((\d+)\)$/.exec(String(watch?.params.expression))?.[1]),
      ).toBeGreaterThanOrEqual(2_000);
    }),
);
