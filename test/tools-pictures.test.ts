// An agent's pictures of a page: of a page a place draws, in front or out of
// sight, of one element cropped to its box, and refused plainly of one no
// place draws, as a capture that times out is. An agent's picture never
// moves what the person sees.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { WebFailed } from "@matter/sdk";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import { browserRig } from "./browser-rig.js";
import { agent, codeOf, through } from "./rig.js";
import { calls, handleIn, open } from "./tools-rig.js";

const own = agent("own");
const PNG = { data: "iVBORw0KGgo=", mimeType: "image/png" };

it.effect(
  "a picture of one element on a page zoomed in and moved within is cropped where the page draws it",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { calling } = calls();
      const { tab } = yield* open(r, own);
      // What it shows starts 5,10 into the page, at twice its size; the
      // layout viewport hasn't moved.
      r.core.knobs.instead = ({ method }) =>
        method === "Page.getLayoutMetrics"
          ? Effect.succeed({
              cssVisualViewport: {
                clientWidth: 500,
                clientHeight: 350,
                pageX: 5,
                pageY: 10,
                scale: 2,
              },
              cssLayoutViewport: { pageX: 0, pageY: 0, clientWidth: 1000 },
              layoutViewport: { clientWidth: 1000 },
            })
          : undefined;
      yield* calling(own, r.tools.snapshot({ tab, of: "e1", image: true }));
      // The button's 10,20 80×30 of the page, 5,10 into the view, drawn twice its size.
      expect(r.core.captures.at(-1)?.command.rect).toEqual({
        x: 10,
        y: 20,
        width: 160,
        height: 60,
      });
    }),
);

it.effect(
  "a held preview reads the same picture as Save a picture without bringing the tab forward",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const id = yield* r.tab();
      expect(yield* r.browser.picture(id)).toEqual({ png: PNG.data });
      expect(r.core.captures).toHaveLength(1);
      expect(r.core.captures[0]?.command.rect).toBeUndefined();
      expect(r.opened).toEqual([]);
    }),
);

it.effect("a picture of one element is cropped to its box, of the document it was read in", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const { attached, calling } = calls();
    const { tab } = yield* open(r, own);
    const pictured = yield* calling(own, r.tools.snapshot({ tab, of: "e1", image: true }));
    expect(attached).toEqual([PNG]);
    expect(pictured).not.toContain(PNG.data);
    expect(r.core.captures.map((each) => each.command.rect)).toEqual([
      { x: 10, y: 20, width: 80, height: 30 },
    ]);
  }),
);

it.effect(
  "a picture is of a page a place draws, and waits for one to: the agent never moves what the person sees",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { attached, calling } = calls();
      const { tab } = yield* open(r, own);
      const handle = yield* handleIn(r, tab);
      const picture = calling(own, r.tools.snapshot({ tab, image: true }));
      // Drawn, out of sight or in front: pictured, and nothing comes forward.
      yield* picture;
      expect(attached).toEqual([PNG]);
      expect(r.opened).toEqual([]);
      expect((yield* r.view(() => true))?.opened).toBeUndefined();
      // No place draws it yet: the picture waits for the window to, then is taken.
      r.core.said(handle, { shown: false });
      yield* r.settled(tab);
      const waiting = yield* Effect.forkChild(picture);
      yield* r.settled(tab);
      expect(r.core.captures).toHaveLength(1);
      r.core.said(handle, { shown: true });
      yield* Fiber.join(waiting);
      expect(r.core.captures).toHaveLength(2);
    }),
);

it.effect(
  "a picture of a page no place draws is refused; it says why, and Browser's log keeps it",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { logged, calling } = calls();
      const { tab } = yield* open(r, own);
      r.core.said(yield* handleIn(r, tab), { shown: false });
      yield* r.settled(tab);
      const refused = through(Effect.flip(calling(own, r.tools.snapshot({ tab, image: true }))));
      expect((yield* refused).message).toMatch(/^No Browser window holds its page now\./);
      expect(logged.at(-1)).toEqual({
        message: "A picture was refused",
        fields: { tab, why: "WEB_TAB_HIDDEN" },
      });
      yield* r.browser.present("w0", false);
      expect((yield* refused).message).toMatch(/^No Browser window is open to hold its page\./);
      expect(r.core.captures).toEqual([]);
    }),
);

it.effect(
  "a capture that times out, as when Matter's window is covered or hidden, is said plainly, of the page or one element of it",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { attached, logged, calling } = calls();
      const { tab } = yield* open(r, own);
      const picture = (input: { of?: string } = {}) =>
        calling(own, r.tools.snapshot({ tab, image: true, ...input }));
      r.knobs.capturing = Effect.fail(
        new WebFailed({ reason: "WEB_CAPTURE_TIMEOUT", description: "No frame came." }),
      );
      const covered = {
        code: "MATTER_COVERED",
        message: "Matter's window is covered or hidden, so no picture of the page can be taken.",
        agentGuidance: "Read the page without image, or ask the person to bring Matter forward.",
      };
      expect(yield* Effect.flip(picture())).toMatchObject(covered);
      expect(logged.at(-1)).toEqual({ message: "A picture timed out", fields: { tab } });
      expect(yield* Effect.flip(picture({ of: "e1" }))).toMatchObject(covered);
      expect(attached).toEqual([]);
    }),
);

it.effect(
  "a phone's picture refused once, as of a page that stayed awake while no window drew it, is taken again; the desk's isn't",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const id = yield* r.tab();
      const refusals = yield* Ref.make(1);
      r.knobs.capturing = Ref.getAndUpdate(refusals, (left) => left - 1).pipe(
        Effect.flatMap((left) =>
          left > 0
            ? Effect.fail(
                new WebFailed({ reason: "WEB_CAPTURE_TIMEOUT", description: "No frame came." }),
              )
            : Effect.void,
        ),
      );
      expect(yield* codeOf(r.browser.picture(id))).toBe("WEB_FAILED");
      const drawn = yield* Deferred.make<void>();
      const watching = yield* Effect.forkChild(
        r.browser.watched(id, (is) => (is ? Deferred.succeed(drawn, undefined) : Effect.void)),
      );
      yield* Deferred.await(drawn);
      yield* Ref.set(refusals, 1);
      expect(yield* r.browser.picture(id)).toEqual({ png: PNG.data });
      // One Matter goes on refusing, as with its window covered, fails.
      yield* Ref.set(refusals, 2);
      expect(yield* codeOf(r.browser.picture(id))).toBe("WEB_FAILED");
      yield* Fiber.interrupt(watching);
    }),
);

it.effect(
  "the person saves a picture of a page where they chose, as Matter takes it; a place that isn't one, or a picture Matter can't take, saves nothing",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const id = yield* r.tab();
      const folder = mkdtempSync(join(tmpdir(), "browser-picture-"));
      try {
        const path = join(folder, "page.png");
        yield* r.browser.savePicture(id, path);
        expect(readFileSync(path)).toEqual(Buffer.from(PNG.data, "base64"));
        // Of the page as it is drawn: the whole of it.
        expect(r.core.captures.at(-1)?.command.rect).toBeUndefined();
        expect(yield* codeOf(r.browser.savePicture(id, "page.png"))).toBe("SAVE_PATH_REFUSED");
        r.knobs.capturing = Effect.fail(
          new WebFailed({ reason: "WEB_CAPTURE_TIMEOUT", description: "No frame came." }),
        );
        const covered = join(folder, "covered.png");
        expect(yield* Effect.flip(r.browser.savePicture(id, covered))).toMatchObject({
          reason: "WEB_CAPTURE_TIMEOUT",
        });
        expect(existsSync(covered)).toBe(false);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    }),
);

it.effect(
  "the person floats a page's video in picture in picture, with their gesture, and brings it back; a page with none says so",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const id = yield* r.tab();
      const handle = yield* handleIn(r, id);
      const answers = ["entered", "left", "none"];
      r.core.knobs.instead = (sent) =>
        sent.method === "Runtime.evaluate" &&
        String(sent.params.expression).includes("requestPictureInPicture")
          ? Effect.succeed({ result: { value: answers.shift() } })
          : undefined;
      expect(yield* r.pages.floatVideo(handle)).toBe(true);
      expect(
        r.core.sent.findLast((each) => each.method === "Runtime.evaluate")?.params,
      ).toMatchObject({ userGesture: true, awaitPromise: true });
      expect(yield* r.pages.floatVideo(handle)).toBe(false);
      expect(yield* codeOf(r.pages.floatVideo(handle))).toBe("NO_VIDEO");
    }),
);

it.effect(
  "a phone's picture of a tab waits for the page to draw what was done in it, and comes all the same where it doesn't",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const id = yield* r.tab();
      const drawn = yield* Deferred.make<void>();
      const watching = yield* Effect.forkChild(
        r.browser.watched(id, (is) => (is ? Deferred.succeed(drawn, undefined) : Effect.void)),
      );
      yield* Deferred.await(drawn);
      // A page behind another draws about once a second.
      let draws: Effect.Effect<unknown> = Effect.sleep("900 millis");
      r.core.knobs.instead = ({ params }) =>
        String(params.expression).includes("requestAnimationFrame")
          ? Effect.as(draws, { result: {} })
          : undefined;
      const slow = yield* Effect.forkChild(r.browser.picture(id));
      yield* TestClock.adjust("899 millis");
      expect(r.core.captures).toHaveLength(0);
      yield* TestClock.adjust("1 millis");
      expect(yield* Fiber.join(slow)).toEqual({ png: PNG.data });
      draws = Effect.never;
      // A picture saved at the desk waits for nothing.
      const folder = mkdtempSync(join(tmpdir(), "browser-picture-"));
      yield* r.browser.savePicture(id, join(folder, "page.png"));
      expect(existsSync(join(folder, "page.png"))).toBe(true);
      rmSync(folder, { recursive: true, force: true });
      const undrawn = yield* Effect.forkChild(r.browser.picture(id));
      yield* TestClock.adjust("3 seconds");
      expect(yield* Fiber.join(undrawn)).toEqual({ png: PNG.data });
      // No phone shows it: a picture is taken at once, as at the desk.
      yield* Fiber.interrupt(watching);
      expect(yield* r.browser.picture(id)).toEqual({ png: PNG.data });
    }),
);
