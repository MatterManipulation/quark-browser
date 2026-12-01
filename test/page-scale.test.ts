// The page's own scale as Browser reads it (`src/drawn.ts`): a reply kept
// only for the document it was asked of, and never written after a later
// reading's.
import { expect, it } from "@effect/vitest";
import { WebFailed } from "@matter/sdk";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { type Rig, rig, through } from "./rig.js";

const metrics = (scale: number) => ({
  cssVisualViewport: { clientWidth: 980, clientHeight: 2121, pageX: 0, pageY: 0, scale },
  cssLayoutViewport: { pageX: 0, pageY: 0, clientWidth: 980 },
  layoutViewport: { clientWidth: 980 },
});

/** The page's first scale read from now on answers 0.398 once released;
 * each after it answers `later`. Settles once `replies` reads answered
 * with a scale. */
const holdFirstRead = (r: Rig, later: Effect.Effect<unknown, WebFailed>, replies: number) =>
  Effect.gen(function* () {
    const held = yield* Deferred.make<void>();
    const asked = yield* Deferred.make<void>();
    const answered = yield* Deferred.make<void>();
    let reads = 0;
    let done = 0;
    r.core.knobs.instead = ({ method }) => {
      if (method !== "Page.getLayoutMetrics") return undefined;
      reads += 1;
      return reads === 1
        ? Deferred.succeed(asked, undefined).pipe(
            Effect.andThen(Deferred.await(held)),
            Effect.as(metrics(0.3979591727256775)),
          )
        : later;
    };
    r.core.knobs.after = ({ method }) =>
      method === "Page.getLayoutMetrics" && ++done >= replies
        ? Deferred.succeed(answered, undefined).pipe(Effect.asVoid)
        : Effect.void;
    return {
      asked: Deferred.await(asked),
      release: Deferred.succeed(held, undefined),
      settled: through(Deferred.await(answered)).pipe(
        // The last reply's write, after its answer.
        Effect.andThen(through(Effect.sleep("1 second"))),
      ),
    };
  });

it.effect(
  "an older reading's reply never lands after a later reading's, of the same document",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.made();
      // Its first load's own reads are over.
      yield* through(Effect.sleep("1 second"));
      // A read at the commit and one at the load's end: the first is held.
      const reads = yield* holdFirstRead(r, Effect.succeed(metrics(1)), 2);
      r.core.wander(handle, "https://a.test/one");
      yield* reads.asked;
      yield* r.until(handle, (state) => state.url === "https://a.test/one" && !state.loading);
      // The load's own read goes as far as it may before the first answers.
      yield* through(Effect.sleep("1 second"));
      yield* reads.release;
      yield* reads.settled;
      expect((yield* r.state(handle)).pageScale).toBe(1);
    }),
);

it.effect("a reply for a document the page left never lands on the next one", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.made();
    // Its first load's own reads are over.
    yield* through(Effect.sleep("1 second"));
    // The first document's read is held; every read of the next fails.
    const reads = yield* holdFirstRead(
      r,
      Effect.fail(new WebFailed({ reason: "WEB_COMMAND_FAILED", description: "Gone" })),
      1,
    );
    r.core.wander(handle, "https://a.test/one");
    yield* reads.asked;
    r.core.wander(handle, "https://a.test/two");
    yield* r.until(handle, (state) => state.url === "https://a.test/two" && !state.loading);
    yield* through(Effect.sleep("1 second"));
    yield* reads.release;
    yield* reads.settled;
    expect((yield* r.state(handle)).pageScale).toBeUndefined();
  }),
);
