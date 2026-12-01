// A page laid out at a size of its own, as the person picks it or an agent
// asks for it, and drawn smaller to fit the place that shows it. Its size
// and fit change one at a time, each wholly or not at all.
import type { WebHandle } from "@matter/sdk";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { emulate } from "../devtools/emulation.js";
import type { PageSize } from "../sizes.js";
import { type At, agentChanges, ownReads } from "./enter.js";
import { change, type Inner, ownLink, readScale } from "./inner.js";
import type { AgentActor } from "./model.js";
import { laidOutAt, type PageRecord, type Surface } from "./surface.js";

/** Applies `size` (none: the window's) at `fit`, in the page's turn, all of
 * it or none: the record says it once it is applied, and on a failure or an
 * interruption what was applied before is put back. The page's scale is
 * read again once it is laid out there; a page that moved on meanwhile has
 * it read at its next load. */
const apply = (inner: Inner, at: At, size: PageSize | undefined, fit: number) =>
  at.surface.sizing.withPermit(
    Effect.gen(function* () {
      const before = yield* SubscriptionRef.get(at.surface.record);
      yield* emulate(at.link, size, fit).pipe(
        Effect.onExit((exit) =>
          Exit.isSuccess(exit)
            ? change(at.surface, (record) => ({ ...laidOutAt(record, size), fit }))
            : putBack(inner, at.surface, before),
        ),
      );
      yield* readScale(at.link, at.surface).pipe(Effect.ignore);
    }),
  );

/** Puts back the size and fit `before` said, for the page as it is now; a
 * page whose size can't be put back, or wasn't known, says it is unsure. */
const putBack = (inner: Inner, surface: Surface, before: PageRecord) =>
  before.size === "unsure"
    ? Effect.void
    : emulate(ownLink(inner, surface, before.core?.revision ?? ""), before.size, before.fit).pipe(
        Effect.catchCause((cause) =>
          Effect.logError("A page's size couldn't be put back", cause).pipe(
            Effect.andThen(change(surface, (record) => ({ ...record, size: "unsure" as const }))),
          ),
        ),
      );

/** The page laid out at `size`, or at its window's with none, at its fit now. */
const sized = (inner: Inner, size: PageSize | undefined) => (at: At) =>
  SubscriptionRef.get(at.surface.record).pipe(
    Effect.flatMap(({ fit }) => apply(inner, at, size, fit)),
  );

/** The person picks the page's size, as they zoom it: a choice of how they
 * see it, which takes nothing from an agent at work there. */
export const resize = (inner: Inner, handle: WebHandle, size: PageSize | undefined) =>
  ownReads(inner, handle, sized(inner, size));

/** An agent asks for the page's size: a change of the page, asked about as
 * its mode and the person's answers say. */
export const agentResize = (
  inner: Inner,
  handle: WebHandle,
  size: PageSize | undefined,
  actor: AgentActor,
) => agentChanges(inner, handle, actor, { what: "change the page's size" }, sized(inner, size));

/** The window showing the page draws it at `fit` of its size, to fit its
 * place; a page at its window's size is drawn whole whatever it is. */
export const fit = (inner: Inner, handle: WebHandle, fit: number) =>
  ownReads(inner, handle, (at) =>
    Effect.gen(function* () {
      const { size, fit: was } = yield* SubscriptionRef.get(at.surface.record);
      if (was === fit) return;
      if (typeof size === "object") return yield* apply(inner, at, size, fit);
      yield* change(at.surface, (record) => ({ ...record, fit }));
    }),
  );
