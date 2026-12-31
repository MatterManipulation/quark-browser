// What Browser's own core (`src/core.ts`) does with the commands it sends a page.
import { expect, it } from "@effect/vitest";
import { Web } from "@matter/sdk/backend";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { PageCore } from "../src/core.js";

const COMMAND = {
  expectedRevision: "1",
  command: { kind: "cdp", method: "Page.navigate", params: {} },
} as const;

/** Browser's core over a Matter whose page answers a command as `answer` says. */
const over = (answer: Effect.Effect<unknown, never>) =>
  PageCore.pipe(
    Effect.provide(
      PageCore.layer.pipe(
        Layer.provide(
          // Only what a command reaches: the rest of Matter's web is never asked.
          Layer.succeed(Web, { dispatch: () => answer } as unknown as typeof Web.Service),
        ),
      ),
    ),
  );

it.effect("a command whose caller stops waiting is sent, and never taken back from Matter", () =>
  Effect.gen(function* () {
    const reached = yield* Deferred.make<void>();
    let takenBack = false;
    const core = yield* over(
      Deferred.succeed(reached, undefined).pipe(
        Effect.andThen(Effect.never),
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            takenBack = true;
          }),
        ),
      ),
    );
    const waiting = yield* Effect.forkChild(core.dispatch("web-1", COMMAND));
    yield* Deferred.await(reached);
    // It ends at once for the caller, whatever the page does.
    const exit = yield* Fiber.interrupt(waiting).pipe(Effect.andThen(Fiber.await(waiting)));
    expect(Exit.hasInterrupts(exit)).toBe(true);
    expect(takenBack).toBe(false);
  }),
);

it.effect("a command answers its caller what the page answered", () =>
  Effect.gen(function* () {
    const core = yield* over(Effect.succeed({ frameId: "F" }));
    expect(yield* core.dispatch("web-1", COMMAND)).toEqual({ frameId: "F" });
  }),
);
