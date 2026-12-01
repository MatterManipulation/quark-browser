// A page's inspector and its recordings, as Matter keeps them. The inspector
// is the person's alone: it opens in the call they made from Browser's
// window, which Matter checks itself, and opening it takes the page from an
// agent, as their own input would. A recording lives in a scope Browser's
// tabs keep (`tabs/recordings.ts`); this asks Matter, and says what Matter
// says of it.
import type { WebFailed, WebHandle, WebRecording } from "@matter/sdk";
import type { WebRecorder } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Scope from "effect/Scope";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { InspectRefused, NotShown, PageChanged, RecordRefused, SurfaceGone } from "../failures.js";
import { driverAfter } from "../policy.js";
import { agentChanges } from "./enter.js";
import { change, configure, type Inner, need } from "./inner.js";
import type { AgentActor } from "./model.js";
import { syncCards } from "./requests.js";
import { endDrive, type Surface } from "./surface.js";

/** One of Matter's refusals as Browser's own: the page moved on, closed or
 * isn't drawn, else in Matter's words as `as` says them. */
const refusal =
  <E>(as: (failure: WebFailed) => E) =>
  (failure: WebFailed) =>
    Effect.fail(
      failure.reason === "WEB_STALE_REVISION"
        ? new PageChanged()
        : failure.reason === "WEB_SURFACE_GONE"
          ? new SurfaceGone()
          : failure.reason === "WEB_NOT_SHOWN"
            ? new NotShown()
            : as(failure),
    );
const words = (failure: WebFailed) => ({
  reason: failure.reason,
  description: failure.description,
});

/** The revision Matter last said of the page, which a request names. */
const revisionOf = (surface: Surface) =>
  Effect.map(SubscriptionRef.get(surface.record), (record) => record.core?.revision ?? "");

/** Opens or closes the page's inspector, in the person's own call. */
export const inspect = (inner: Inner, handle: WebHandle, open: boolean) =>
  Effect.gen(function* () {
    const surface = yield* need(inner, handle);
    yield* inner.core
      .devTools(handle, { expectedRevision: yield* revisionOf(surface), open })
      .pipe(Effect.catch(refusal((failure) => new InspectRefused(words(failure)))));
  });

/** Matter says the inspector opened or closed. Opened on a page an agent
 * drives, the page is the person's from here, and the agent waits for Resume. */
export const inspected = (inner: Inner, surface: Surface, open: boolean) =>
  Effect.gen(function* () {
    const before = yield* SubscriptionRef.get(surface.record);
    const took = open && before.driver.kind === "agent";
    yield* change(surface, ({ inspector: _inspector, ...record }) => ({
      ...record,
      ...(open ? { inspector: true as const } : {}),
      ...(took
        ? {
            holder: { kind: "person" as const },
            driver: driverAfter(record.driver, {
              take: { kind: "press", what: "inspect the page" },
            }),
          }
        : {}),
    }));
    if (!took) return;
    yield* endDrive(surface);
    yield* configure(inner, surface);
    yield* syncCards(inner, surface);
  });

/** Starts recording the page for the person, in the revision Browser last
 * saw, for as long as `scope`, which Browser's tabs keep with the recording. */
export const record = (inner: Inner, handle: WebHandle, scope: Scope.Scope) =>
  Effect.gen(function* () {
    const surface = yield* need(inner, handle);
    return yield* inner.core
      .record(handle, { expectedRevision: yield* revisionOf(surface) })
      .pipe(
        Scope.provide(scope),
        Effect.catch(refusal((failure) => new RecordRefused(words(failure)))),
      );
  });

/** Starts recording the page for an agent, a change asked as its mode says,
 * as a change of the page's size is. */
export const agentRecord = (
  inner: Inner,
  handle: WebHandle,
  scope: Scope.Scope,
  actor: AgentActor,
) =>
  agentChanges(inner, handle, actor, { what: "record the page" }, (at) =>
    inner.core
      .record(handle, { expectedRevision: at.record.core?.revision ?? "" })
      .pipe(
        Scope.provide(scope),
        Effect.catch(refusal((failure) => new RecordRefused(words(failure)))),
      ),
  );

/** Stops a recording and takes its file. */
export const stopped = (
  recorder: WebRecorder,
): Effect.Effect<WebRecording, RecordRefused | PageChanged | SurfaceGone | NotShown> =>
  recorder.stop.pipe(Effect.catch(refusal((failure) => new RecordRefused(words(failure)))));

/** Matter says a recording ended by itself: at its limit it waits, whole,
 * for Stop; its page gone, or failed, it is gone. Browser's tabs hear which. */
export const recordingEnded = (
  inner: Inner,
  surface: Surface,
  reason: "stopped" | "limit" | "page-ended" | "failed",
) =>
  reason === "stopped"
    ? Effect.void
    : PubSub.publish(inner.events, { type: "recording-ended", handle: surface.handle, reason });
