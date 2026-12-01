// An agent's click by ref, and a picture of one element, on a page laid out
// as a phone or tablet at a zoom other than 100%, in a place that fits its
// size and one that doesn't, with and without a viewport tag. The page
// answers DevTools as a real page in Matter did (Electron 45.2.3, as
// measured in `test/drawn.test.ts`): a 100,200 160×48
// button in its view's quads and hit test, its own scale in its metrics,
// zoom 1 there whatever Matter's, and a press landing at the point sent ÷
// fit × Matter's zoom. Before `src/drawn.ts` knew the page laid out as a
// phone ignores Matter's zoom, every such click landed beside the button:
// the first test is the investigation's, at the fit it measured.
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { type PageSize, SIZES } from "../src/sizes.js";
import { BUTTON } from "./core.js";
import { agent, rig, through } from "./rig.js";

it.effect("a ref click hits its button in mobile emulation at nondefault browser zoom", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const own = agent("own");
    const handle = yield* r.opened(own);
    yield* r.pages.resize(handle, SIZES.phone);
    const fit = 693 / 1_000;
    yield* r.pages.fit(handle, fit);
    yield* r.pages.zoom(handle, 1.25);
    yield* r.until(handle, (state) => state.zoom === 1.25);

    const clicks: string[] = [];
    r.core.knobs.instead = ({ method, params }) => {
      if (method === "Page.getLayoutMetrics")
        return Effect.succeed({
          cssVisualViewport: {
            clientWidth: 390,
            clientHeight: 844,
            pageX: 0,
            pageY: 0,
            scale: 1,
            zoom: 1,
          },
          cssLayoutViewport: { pageX: 0, pageY: 0, clientWidth: 390 },
          layoutViewport: { clientWidth: 390 },
        });
      if (method === "DOM.getContentQuads")
        return Effect.succeed({ quads: [[100, 200, 260, 200, 260, 248, 100, 248]] });
      if (method === "DOM.getNodeForLocation") {
        const x = Number(params.x);
        const y = Number(params.y);
        return Effect.succeed({
          backendNodeId: x >= 100 && x <= 260 && y >= 200 && y <= 248 ? BUTTON : 1,
        });
      }
      if (method === "Input.dispatchMouseEvent")
        return Effect.sync(() => {
          if (params.type !== "mouseReleased") return {};
          // The measured mobile input transform, independently of Browser's
          // conversion: fit is undone, then Electron's browser zoom applies.
          const x = (Number(params.x) / fit) * 1.25;
          const y = (Number(params.y) / fit) * 1.25;
          clicks.push(x >= 100 && x <= 260 && y >= 200 && y <= 248 ? "button" : "body");
          return {};
        });
      return undefined;
    };

    // A point is in the page's view as a ref's box is: the button's middle
    // reaches it. (The investigation's control sent 144,179.2, that middle ÷
    // the zoom, which reached the button only while input was off by it.)
    yield* through(
      r.calling(
        own,
        r.pages.act(handle, { kind: "click", target: { at: { x: 180, y: 224 } } }, own),
      ),
    );
    expect(clicks).toEqual(["button"]);
    clicks.length = 0;
    yield* through(
      r.calling(own, r.pages.act(handle, { kind: "click", target: { node: BUTTON } }, own)),
    );
    expect(clicks).toEqual(["button"]);
  }),
);

const BOX = { x: 100, y: 200, width: 160, height: 48 };
const inButton = ({ x, y }: { x: number; y: number }) =>
  x >= BOX.x && x <= BOX.x + BOX.width && y >= BOX.y && y <= BOX.y + BOX.height;
/** What a page with no viewport tag says its scale is (a tag: 1). */
const UNTAGGED = { phone: 0.3979591727256775, tablet: 0.8367347121238708 };
type Box = readonly [x: number, y: number, width: number, height: number];

/** Each size and fit, and where Matter's picture of the place showed the
 * button, in whole pixels, with a viewport tag and without one. */
const cases: { name: "phone" | "tablet"; size: PageSize; fit: number; tag: Box; untagged: Box }[] =
  [
    {
      name: "phone",
      size: SIZES.phone,
      fit: 1,
      tag: [100, 200, 160, 48],
      untagged: [40, 80, 63, 18],
    },
    {
      name: "phone",
      size: SIZES.phone,
      fit: 0.648,
      tag: [65, 130, 103, 30],
      untagged: [26, 52, 41, 12],
    },
    {
      name: "tablet",
      size: SIZES.tablet,
      fit: 1,
      tag: [100, 200, 160, 48],
      untagged: [84, 168, 133, 39],
    },
    {
      name: "tablet",
      size: SIZES.tablet,
      fit: 0.463,
      tag: [47, 93, 73, 22],
      untagged: [39, 78, 61, 18],
    },
  ];

for (const { name, size, fit, ...shown } of cases)
  for (const zoom of [1.25, 0.8])
    for (const tagged of [true, false])
      it.effect(
        `a ref click hits its button laid out as a ${name} at ${zoom * 100}%, drawn at ${fit} of its size, ${tagged ? "with" : "without"} a viewport tag, and its picture shows the button`,
        () =>
          Effect.gen(function* () {
            const r = yield* rig;
            const own = agent("own");
            const handle = yield* r.opened(own);
            yield* r.pages.resize(handle, size);
            yield* r.pages.fit(handle, fit);
            yield* r.pages.zoom(handle, zoom);
            yield* r.until(handle, (state) => state.zoom === zoom);
            const scale = tagged ? 1 : UNTAGGED[name];
            const clicks: ("button" | "body")[] = [];
            r.core.knobs.instead = ({ method, params }) => {
              if (method === "Page.getLayoutMetrics")
                return Effect.succeed({
                  cssVisualViewport: {
                    clientWidth: size.width / scale,
                    clientHeight: size.height / scale,
                    pageX: 0,
                    pageY: 0,
                    scale,
                    zoom: 1,
                  },
                  cssLayoutViewport: { pageX: 0, pageY: 0, clientWidth: size.width / scale },
                  layoutViewport: { clientWidth: size.width / scale },
                });
              if (method === "DOM.getContentQuads")
                return Effect.succeed({ quads: [[100, 200, 260, 200, 260, 248, 100, 248]] });
              if (method === "DOM.getNodeForLocation")
                return Effect.succeed({
                  backendNodeId: inButton({ x: Number(params.x), y: Number(params.y) })
                    ? BUTTON
                    : 1,
                });
              if (method === "Input.dispatchMouseEvent")
                return Effect.sync(() => {
                  if (params.type !== "mouseReleased") return {};
                  const at = {
                    x: (Number(params.x) / fit) * zoom,
                    y: (Number(params.y) / fit) * zoom,
                  };
                  clicks.push(inButton(at) ? "button" : "body");
                  return {};
                });
              return undefined;
            };
            yield* through(
              r.calling(own, r.pages.act(handle, { kind: "click", target: { node: BUTTON } }, own)),
            );
            expect(clicks).toEqual(["button"]);

            // The read's box of the button, cropped where the place draws it.
            yield* through(r.calling(own, r.pages.capture(handle, own, BOX)));
            const rect = r.core.captures.at(-1)?.command.rect;
            const [x, y, width, height] = tagged ? shown.tag : shown.untagged;
            expect(rect).toBeDefined();
            for (const [got, was] of [
              [rect?.x ?? 0, x],
              [rect?.y ?? 0, y],
              [(rect?.x ?? 0) + (rect?.width ?? 0), x + width],
              [(rect?.y ?? 0) + (rect?.height ?? 0), y + height],
            ] as const)
              expect(Math.abs(got - was)).toBeLessThanOrEqual(1);
          }),
      );
