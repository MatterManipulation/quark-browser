// Where the person marks a note on a page: what they marked in the place's
// pixels, in the page's view, with the page's geometry read right then, and
// carried to where the view is when the note is kept (`src/drawn.ts`).
import type { WebHandle } from "@matter/sdk";
import * as Effect from "effect/Effect";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { viewport } from "../devtools/link.js";
import { carried, inView } from "../drawn.js";
import { ownReads } from "./enter.js";
import { type Inner, readScale } from "./inner.js";
import type { WebRect } from "./model.js";
import { drawnOf } from "./surface.js";

/** Where the view was in the page when an area was marked. */
export interface MarkedAt {
  readonly pageX: number;
  readonly pageY: number;
}

/** The area the person marked (`shown`, the place's pixels), in the page's
 * view as the page says it is drawn now, and where that view is. */
export const mark = (inner: Inner, handle: WebHandle, shown: WebRect) =>
  ownReads(inner, handle, (at) =>
    Effect.gen(function* () {
      const view = yield* readScale(at.link, at.surface);
      const record = yield* SubscriptionRef.get(at.surface.record);
      return {
        area: inView(shown, drawnOf({ ...record, pageScale: view.scale })),
        at: { pageX: view.pageX, pageY: view.pageY } satisfies MarkedAt,
      };
    }),
  );

/** A marked area, in the page's view as it is now: the same part of the
 * page, wherever its view moved and whatever its scale did since. */
export const carry = (inner: Inner, handle: WebHandle, area: WebRect, was: MarkedAt) =>
  ownReads(inner, handle, (at) =>
    viewport(at.link).pipe(Effect.map((now) => carried(area, was, now))),
  );
