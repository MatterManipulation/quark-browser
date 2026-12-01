// Where a page's point is, against a real page in Matter (Electron 45.2.3 on
// Linux): a button at 100,200 160×48 of the page's view, laid
// out at each size and zoom, with and without a viewport tag, in a place
// tall enough for its size (fit 1) and not. `drawn` is the button's box in
// Matter's picture of the place, in whole pixels; `landed` is where a press
// DevTools was sent at 40,50 reached the page (its clientX/Y, whole pixels).
import { expect, test } from "vitest";
import {
  carried,
  drawnOf,
  forInput,
  inDocument,
  inLayoutViewport,
  inSurface,
  inView,
  snapshotInView,
} from "../src/drawn.js";
import { type PageSize, SIZES } from "../src/sizes.js";

const BUTTON = { x: 100, y: 200, width: 160, height: 48 };
const SENT = { x: 40, y: 50 };

/** What the page's metrics said its scale is, with no viewport tag (a tag: 1). */
const UNTAGGED = { phone: 0.3979591727256775, tablet: 0.8367347121238708 };

const measured: {
  name: string;
  size?: PageSize;
  zoom: number;
  pageScale: number;
  fit: number;
  drawn: [number, number, number, number];
  landed: [number, number];
}[] = [
  // Laid out as a phone or tablet, the page ignores Matter's zoom; its input doesn't.
  {
    name: "phone, 125%, no tag",
    size: SIZES.phone,
    zoom: 1.25,
    pageScale: UNTAGGED.phone,
    fit: 1,
    drawn: [40, 80, 63, 18],
    landed: [50, 62],
  },
  {
    name: "phone, 125%, tag, fit under 1",
    size: SIZES.phone,
    zoom: 1.25,
    pageScale: 1,
    fit: 0.648,
    drawn: [65, 130, 103, 30],
    landed: [77, 96],
  },
  {
    name: "phone, 80%, no tag",
    size: SIZES.phone,
    zoom: 0.8,
    pageScale: UNTAGGED.phone,
    fit: 1,
    drawn: [40, 80, 63, 18],
    landed: [31, 39],
  },
  {
    name: "phone, 80%, no tag, fit under 1",
    size: SIZES.phone,
    zoom: 0.8,
    pageScale: UNTAGGED.phone,
    fit: 0.648,
    drawn: [26, 52, 41, 12],
    landed: [49, 61],
  },
  {
    name: "phone, 100%, no tag, fit under 1",
    size: SIZES.phone,
    zoom: 1,
    pageScale: UNTAGGED.phone,
    fit: 0.648,
    drawn: [26, 52, 41, 12],
    landed: [61, 77],
  },
  {
    name: "tablet, 125%, no tag",
    size: SIZES.tablet,
    zoom: 1.25,
    pageScale: UNTAGGED.tablet,
    fit: 1,
    drawn: [84, 168, 133, 39],
    landed: [49, 62],
  },
  {
    name: "tablet, 125%, tag, fit under 1",
    size: SIZES.tablet,
    zoom: 1.25,
    pageScale: 1,
    fit: 0.463,
    drawn: [47, 93, 73, 22],
    landed: [107, 134],
  },
  {
    name: "tablet, 80%, no tag, fit under 1",
    size: SIZES.tablet,
    zoom: 0.8,
    pageScale: UNTAGGED.tablet,
    fit: 0.463,
    drawn: [39, 78, 61, 18],
    landed: [69, 86],
  },
  // Laid out as a laptop, or at the window's size, page and input both zoom.
  {
    name: "laptop, 125%, fit under 1",
    size: SIZES.laptop,
    zoom: 1.25,
    pageScale: 1,
    fit: 0.683,
    drawn: [86, 171, 136, 40],
    landed: [58, 73],
  },
  {
    name: "laptop, 80%",
    size: SIZES.laptop,
    zoom: 0.8,
    pageScale: 1,
    fit: 1,
    drawn: [80, 160, 128, 38],
    landed: [40, 50],
  },
  {
    name: "the window's size, 125%",
    zoom: 1.25,
    pageScale: 1,
    fit: 1,
    drawn: [125, 250, 200, 60],
    landed: [40, 50],
  },
  {
    name: "the window's size, 80%",
    zoom: 0.8,
    pageScale: 1,
    fit: 1,
    drawn: [80, 160, 128, 38],
    landed: [40, 50],
  },
];

for (const each of measured) {
  const drawn = drawnOf(
    { zoom: each.zoom, ...(each.size ? { size: each.size } : {}), pageScale: each.pageScale },
    each.fit,
  );

  test(`${each.name}: the window draws the page's view where the page draws it`, () => {
    const [x, y, width, height] = each.drawn;
    const shown = inSurface(BUTTON, drawn);
    // A picture's box is in whole pixels, its edge pixels partly covered.
    for (const [got, was] of [
      [shown.x, x],
      [shown.y, y],
      [shown.x + shown.width, x + width],
      [shown.y + shown.height, y + height],
    ] as const)
      expect(Math.abs(got - was)).toBeLessThanOrEqual(1);
    expect(inView(shown, drawn)).toEqual({
      x: expect.closeTo(BUTTON.x, 9),
      y: expect.closeTo(BUTTON.y, 9),
      width: expect.closeTo(BUTTON.width, 9),
      height: expect.closeTo(BUTTON.height, 9),
    });
  });

  test(`${each.name}: input goes where the page's view point lands`, () => {
    const [x, y] = each.landed;
    // The page says where a press landed in whole pixels, dropping the rest.
    const perPixel = forInput({ x: 1, y: 1 }, drawn).x;
    const at = forInput({ x, y }, drawn);
    expect(SENT.x - at.x).toBeGreaterThanOrEqual(-0.01);
    expect(SENT.x - at.x).toBeLessThan(perPixel * 1.01);
    expect(SENT.y - at.y).toBeGreaterThanOrEqual(-0.01);
    expect(SENT.y - at.y).toBeLessThan(perPixel * 1.01);
  });
}

test("a phone page zoomed in to its own scale 2 and moved within by 125,30: the snapshot's box is the quad, drawn twice its size, and a view point is where the page lands it", () => {
  // Measured: the snapshot's 100,200 160×48 read as the quad -25,170; the
  // place drew it from x -50 (cut at its edge, seen from 3) to 270, y 340,
  // 96 tall; a press sent at 40,50 reached the page's 165,80.
  const scroll = { pageX: 125, pageY: 30, offsetX: 125, offsetY: 30, ratio: 1 };
  const box = snapshotInView([100, 200, 160, 48], scroll);
  expect(box).toEqual({ x: -25, y: 170, width: 160, height: 48 });
  const drawn = drawnOf({ zoom: 1, size: SIZES.phone, pageScale: 2 }, 1);
  expect(inSurface(box, drawn)).toEqual({ x: -50, y: 340, width: 320, height: 96 });
  expect(forInput({ x: 40, y: 50 }, drawn)).toEqual({ x: 40, y: 50 });
  expect(inDocument({ x: 40, y: 50 }, scroll)).toEqual({ x: 165, y: 80 });
  // The page's script measures in its layout viewport: the button's view
  // middle 55,194 is its 180,224 there, where elementFromPoint finds it.
  expect(inLayoutViewport({ x: 55, y: 194 }, scroll)).toEqual({ x: 180, y: 224 });
  // Marked with the view at the page's top, the same part is there now.
  expect(
    carried({ x: 100, y: 200, width: 160, height: 48 }, { pageX: 0, pageY: 0 }, scroll),
  ).toEqual(box);
});
