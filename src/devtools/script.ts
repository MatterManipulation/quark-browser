// Adapted from T3 Code (MIT, © T3 Tools Inc.): apps/server/src/preview/ServerBrowserPage.ts
// An agent's own script, run in the page's own world as T3 Code's
// preview_evaluate runs one: what the page's JavaScript can do and no more.
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import { ScriptFailed, ScriptTimedOut } from "../failures.js";
import type { Link } from "./link.js";

/** What Chromium answers of a value, by value. */
export interface ScriptValue {
  readonly type: string;
  readonly value?: unknown;
  readonly unserializableValue?: string;
  readonly description?: string;
}

interface Evaluated {
  readonly result: ScriptValue;
  readonly exceptionDetails?: {
    readonly text?: string;
    readonly scriptId?: string;
    readonly stackTrace?: unknown;
    readonly exception?: { readonly className?: string; readonly description?: string };
  };
}

/** The most a script's error says, in characters. */
const THROWN_CHARS = 1_000;

/** Sends one run of a script, and never takes it back: it may never answer,
 * and Matter takes nothing more from Browser while it waits for a command
 * taken back to end. Whoever waits for its answer may stop at any time. */
const sent = (link: Link, params: object) =>
  link
    .send<Evaluated>("Runtime.evaluate", params)
    .pipe(
      Effect.exit,
      Effect.forkDetach({ startImmediately: true }),
      Effect.flatMap(Fiber.join),
      Effect.flatten,
    );

/**
 * Runs `script` in the page's main world, a promise awaited, its value by
 * value. DevTools' console mode (`replMode`) allows await at the top but
 * leaves a last promise unawaited, so it only runs again what the page's
 * parser refused: a parse error has a script id and no stack, and ran nothing.
 * Whoever stops waiting for it before it answers (its `ms`, the person's Stop
 * or takeover, a dialog it opened) sets off `end`, which must return at once.
 */
export const runScript = Effect.fn(function* (
  link: Link,
  script: string,
  ms: number,
  end: Effect.Effect<void>,
) {
  const params = { expression: script, returnByValue: true, awaitPromise: true };
  const run = sent(link, params).pipe(
    Effect.flatMap((classic) => {
      const failure = classic.exceptionDetails;
      const unparsed =
        failure?.exception?.className === "SyntaxError" &&
        failure.scriptId !== undefined &&
        failure.stackTrace === undefined;
      return unparsed && script.includes("await")
        ? sent(link, { ...params, replMode: true })
        : Effect.succeed(classic);
    }),
    Effect.onInterrupt(() => end),
  );
  const ran = yield* Effect.timeoutOption(run, ms);
  if (Option.isNone(ran)) return yield* new ScriptTimedOut({ seconds: Math.round(ms / 1_000) });
  const { result, exceptionDetails } = ran.value;
  if (exceptionDetails)
    return yield* new ScriptFailed({
      thrown: (exceptionDetails.exception?.description ?? exceptionDetails.text ?? "").slice(
        0,
        THROWN_CHARS,
      ),
    });
  return result;
});

/** Ends what runs in the page now; only for an agent's script that hasn't answered. */
export const terminate = (link: Link) => Effect.asVoid(link.send("Runtime.terminateExecution"));
