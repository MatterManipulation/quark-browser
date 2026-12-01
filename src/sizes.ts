// The sizes a tab's page can be laid out at in place of its window's (a
// phone's, say), the one owner of their names, bounds and fit.
import * as Schema from "effect/Schema";

/** The narrowest and widest a page is laid out, in CSS pixels, each side. */
export const SIDE = { min: 240, max: 3840 } as const;

const side = Schema.Int.check(Schema.isGreaterThanOrEqualTo(SIDE.min)).check(
  Schema.isLessThanOrEqualTo(SIDE.max),
);

/** A size to lay a page out at: `mobile` lays it out as a phone or tablet
 * does (its viewport tag, touch for its pointer). */
export const pageSizeSchema = Schema.Struct({
  width: Schema.mutableKey(side),
  height: Schema.mutableKey(side),
  mobile: Schema.mutableKey(Schema.Boolean),
});
export type PageSize = typeof pageSizeSchema.Type;

/** The sizes the person picks from, and agents name. */
export const SIZES = {
  phone: { width: 390, height: 844, mobile: true },
  tablet: { width: 820, height: 1180, mobile: true },
  laptop: { width: 1280, height: 800, mobile: false },
  desktop: { width: 1920, height: 1080, mobile: false },
} as const satisfies Record<string, PageSize>;
export type SizeName = keyof typeof SIZES;
export const SIZE_NAMES = Object.keys(SIZES) as SizeName[];

/** What the person reads for each. */
export const SIZE_LABELS: Record<SizeName, string> = {
  phone: "Phone",
  tablet: "Tablet",
  laptop: "Laptop",
  desktop: "Desktop",
};

/** The name of a size, when it is one of `SIZES`. */
export const sizeName = (size: PageSize): SizeName | undefined =>
  SIZE_NAMES.find((name) => {
    const named = SIZES[name];
    return (
      named.width === size.width && named.height === size.height && named.mobile === size.mobile
    );
  });

/** A size as a line says it: "Phone, 390 × 844", or "1000 × 700". */
export const sizeWords = (size: PageSize) => {
  const name = sizeName(size);
  return `${name ? `${SIZE_LABELS[name]}, ` : ""}${size.width} × ${size.height}`;
};

/** How much smaller than its size a page is drawn to fit `box`: never
 * larger, rounded down so it never spills out; nothing for a box with no
 * room, which is no measurement of a place. */
export const fitOf = (size: PageSize, box: { width: number; height: number }) => {
  const fit =
    Math.floor(Math.min(1, box.width / size.width, box.height / size.height) * 1_000) / 1_000;
  return fit > 0 ? fit : undefined;
};
