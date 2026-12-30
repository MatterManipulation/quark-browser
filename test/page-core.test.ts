import { expect, it } from "@effect/vitest";
import { Web } from "@matter/sdk/backend";

import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { PageCore } from "../src/core.js";

it.effect("a command sent to a page isn't taken back when whoever sent it stops waiting", () =>
  Effect.gen(function* () {
    // Arrange: a page whose press is answered only once its dialog closes.
    const closes = yield* Deferred.make<unknown>();
    const sent = yield* Deferred.make<void>();
    const ended: string[] = [];
    const web = {
      dispatch: () =>
        Deferred.succeed(sent, undefined).pipe(
          Effect.andThen(Deferred.await(closes)),
          Effect.onExit((exit) => Effect.sync(() => ended.push(exit._tag))),
        ),
    } as unknown as typeof Web.Service;
    const core = yield* PageCore.pipe(
      Effect.provide(PageCore.layer.pipe(Layer.provide(Layer.succeed(Web, web)))),
    );

    // Act
    const press = yield* Effect.forkChild(
      core.dispatch("page", {
        expectedRevision: "1",
        command: { kind: "cdp", method: "Input.dispatchMouseEvent" },
      }),
    );
    yield* Deferred.await(sent);
    yield* Fiber.interrupt(press);

    // Assert
    expect(ended).toEqual([]);
    yield* Deferred.succeed(closes, {});
    yield* Effect.yieldNow;
    expect(ended).toEqual(["Success"]);
  }),
);
