// What a local development page's build says a note's area shows: asked of
// that page alone, of the document the note was made on, and kept only if
// the page is still that document at that address once it has answered.

import type { WebHandle } from "@matter/sdk";
import * as Effect from "effect/Effect";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { isDevPage } from "../addresses.js";
import { sourceAt as askedAt } from "../devtools/reads.js";
import { middleOf } from "../drawn.js";
import { ownReads } from "./enter.js";
import type { Inner } from "./inner.js";
import type { WebRect } from "./model.js";
import type { PageRecord } from "./surface.js";

/** The component, file and line the page's build says draws the middle of
 * `area` (its view's CSS pixels), on `document` of a development server on
 * this computer; nothing on any other page, or when it moved on meanwhile. */
export const sourceAt = (
  inner: Inner,
  handle: WebHandle,
  area: WebRect,
  document: string | undefined,
) =>
  ownReads(inner, handle, (at) =>
    Effect.gen(function* () {
      const still = (record: PageRecord) =>
        isDevPage(record.facts.url) && document !== undefined && record.core?.document === document;
      if (!still(at.record)) return undefined;
      const source = yield* askedAt(at.link, middleOf(area));
      return still(yield* SubscriptionRef.get(at.surface.record)) ? source : undefined;
    }),
  );
