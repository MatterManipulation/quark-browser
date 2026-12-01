// Where a point of a page is, in each space it can be in, and every crossing
// between them: nothing else adds, multiplies or divides a coordinate. Each
// relation stands on a measurement of a real page in Matter (Electron 45.2.3
// on Linux; `test/drawn.test.ts` holds the numbers):
//
// - view: the page's CSS pixels from the top left corner of what it shows
//   (its visual viewport). DevTools' quads, a read's boxes, an agent's point,
//   the agent's pointer and a note's area are in it.
// - document: the page's CSS pixels from its top, the view moved by where it
//   is in the document (`Scroll`): what DevTools' hit test takes, and what
//   its layout snapshot gives, in its own pixels (`ratio` to one).
// - layout viewport: the page's CSS pixels from the corner of its layout
//   viewport, which a zoomed-in view sits inside, moved by its `offset`:
//   what the page's own script measures in, `elementFromPoint` and
//   `getBoundingClientRect` (at scale 2 moved in by 125,30, the button's
//   view middle 55,194 is its layout-viewport 180,224).
// - visual: how the page draws its view, larger by its own scale
//   (`pageScale`: a page with no viewport tag laid out as a phone is 980 CSS
//   pixels wide, drawn in 390, 0.398; a phone page zoomed in, 2), and at
//   the zoom it is laid out at: Matter's zoom, except laid out as a phone or
//   tablet (`mobile`), where Chromium lays it out at 1 whatever Matter's
//   zoom (its metrics say zoom 1 at 80% and 125%, and its boxes are drawn
//   unzoomed).
// - surface: the pixels of the place the window draws the page in, `fit`
//   times smaller than its size to fit there (Emulation's scale).
// - input: what DevTools' `Input.dispatchMouseEvent` takes. A view point
//   sent there lands at itself ÷ fit × Matter's zoom ÷ the zoom the page is
//   laid out at, whatever its own scale: so input goes at the view point ×
//   fit, and laid out as a phone at another zoom than 100%, ÷ that zoom too.

import type { PageSize } from "./sizes.js";

/** How a page is drawn now: what Matter, the window and the page say. */
export interface Drawn {
  /** Matter's zoom of the page (1 at 100%), as its record says. */
  readonly zoom: number;
  /** How much smaller than its size the window draws it (1 at the window's size). */
  readonly fit: number;
  /** Laid out as a phone or tablet: Chromium lays it out at zoom 1. */
  readonly mobile: boolean;
  /** The page's own scale, as `Page.getLayoutMetrics` last said it. */
  readonly pageScale: number;
}

/** A page drawn as it is laid out. */
export const AS_LAID_OUT: Drawn = { zoom: 1, fit: 1, mobile: false, pageScale: 1 };

/** How a page is drawn: at its zoom, its size (none: the window's), its
 * scale as last read, and, laid out at a size of its own, the fit of its place. */
export const drawnOf = (
  page: { readonly zoom: number; readonly size?: PageSize; readonly pageScale?: number },
  fit: number,
): Drawn => ({
  zoom: page.zoom,
  fit: page.size ? fit : 1,
  mobile: page.size?.mobile ?? false,
  pageScale: page.pageScale ?? 1,
});

interface Point {
  readonly x: number;
  readonly y: number;
}
interface Box extends Point {
  readonly width: number;
  readonly height: number;
}

const times = <A extends Point | Box>(value: A, by: number): A =>
  ("width" in value
    ? {
        ...value,
        x: value.x * by,
        y: value.y * by,
        width: value.width * by,
        height: value.height * by,
      }
    : { ...value, x: value.x * by, y: value.y * by }) as A;

/** The middle of an area, in its own space. */
export const middleOf = (box: Box): Point => ({
  x: box.x + box.width / 2,
  y: box.y + box.height / 2,
});

/** The zoom the page is laid out at. */
const laidOutZoom = (drawn: Drawn) => (drawn.mobile ? 1 : drawn.zoom);

/** Surface pixels to one of the page's view. */
const surfacePerView = (drawn: Drawn) => drawn.pageScale * laidOutZoom(drawn) * drawn.fit;

/** A point or area of the page's view, where its place's surface draws it. */
export const inSurface = <A extends Point | Box>(value: A, drawn: Drawn): A =>
  times(value, surfacePerView(drawn));

/** A point or area of its place's surface, in the page's view. */
export const inView = <A extends Point | Box>(value: A, drawn: Drawn): A =>
  times(value, 1 / surfacePerView(drawn));

/** A point of the page's view, as DevTools' input takes it. Nothing reads
 * a point back from input, so this crossing goes one way. */
export const forInput = (point: Point, drawn: Drawn): Point =>
  times(point, (drawn.fit * laidOutZoom(drawn)) / drawn.zoom);

/** Where the page's view is in its document, and its layout snapshot's
 * pixels to one CSS pixel, as `Page.getLayoutMetrics` says them right before
 * (its visual viewport's `pageX`, `pageY`). */
export interface Scroll {
  readonly pageX: number;
  readonly pageY: number;
  /** Where the view is in the layout viewport. */
  readonly offsetX: number;
  readonly offsetY: number;
  readonly ratio: number;
}

/** A point or area of the page's view as it showed `was` (where it was in
 * the document then), in its view as it shows `now`: the same part of the
 * page, whatever its scale did meanwhile. */
export const carried = <A extends Point | Box>(
  value: A,
  was: Pick<Scroll, "pageX" | "pageY">,
  now: Pick<Scroll, "pageX" | "pageY">,
): A => ({ ...value, x: value.x + was.pageX - now.pageX, y: value.y + was.pageY - now.pageY });

/** A point of the page's view, in its layout viewport, as its script's
 * `elementFromPoint` takes it. */
export const inLayoutViewport = (point: Point, scroll: Scroll): Point => ({
  x: point.x + scroll.offsetX,
  y: point.y + scroll.offsetY,
});

/** A point the page's script measured in its layout viewport, in its view. */
export const fromLayoutViewport = (point: Point, scroll: Scroll): Point => ({
  x: point.x - scroll.offsetX,
  y: point.y - scroll.offsetY,
});

/** A point of the page's view, in its document, as DevTools' hit test takes it. */
export const inDocument = (point: Point, scroll: Scroll): Point => ({
  x: point.x + scroll.pageX,
  y: point.y + scroll.pageY,
});

/** An area of the page's layout snapshot (`[x, y, width, height]` of its
 * document, in its pixels), in the page's view. */
export const snapshotInView = (bounds: readonly number[], scroll: Scroll): Box => ({
  x: (bounds[0] ?? 0) / scroll.ratio - scroll.pageX,
  y: (bounds[1] ?? 0) / scroll.ratio - scroll.pageY,
  width: (bounds[2] ?? 0) / scroll.ratio,
  height: (bounds[3] ?? 0) / scroll.ratio,
});
