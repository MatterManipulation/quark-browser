// A page laid out at a size of its own (`src/sizes.ts`), drawn `fit` times
// smaller to fit where it shows, or at its window's again.
import * as Effect from "effect/Effect";
import type { PageSize } from "../sizes.js";
import type { Link } from "./link.js";

/** Lays the page out at `size`, drawn at `fit` of it; with no size, at its
 * window's again. Its touch follows: a phone's or tablet's takes taps. */
export const emulate = (link: Link, size: PageSize | undefined, fit: number) =>
  size
    ? link
        .send("Emulation.setDeviceMetricsOverride", {
          width: size.width,
          height: size.height,
          deviceScaleFactor: 0,
          mobile: size.mobile,
          scale: fit,
        })
        .pipe(
          Effect.andThen(
            link.send("Emulation.setTouchEmulationEnabled", {
              enabled: size.mobile,
              ...(size.mobile ? { maxTouchPoints: 5 } : {}),
            }),
          ),
          Effect.asVoid,
        )
    : link
        .send("Emulation.clearDeviceMetricsOverride")
        .pipe(
          Effect.andThen(link.send("Emulation.setTouchEmulationEnabled", { enabled: false })),
          Effect.asVoid,
        );
