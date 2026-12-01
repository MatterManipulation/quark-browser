import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";

/** The cards Browser asks the person as itself, outside any call (a page's
 * request, a download nobody started): Matter shows one of a quark's at a
 * time and refuses a second, so they take turns here. One waiting its turn
 * that is ended leaves the line. */
export class OwnCards extends Context.Service<
  OwnCards,
  { readonly inTurn: <A, E, R>(ask: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R> }
>()("@browser/OwnCards") {
  static readonly layer = Layer.effect(
    OwnCards,
    Effect.map(Semaphore.make(1), (turn) => OwnCards.of({ inTurn: Semaphore.withPermit(turn) })),
  );
}
