import { Call, Web } from "@matter/sdk/backend";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";

/** `work` as Browser's own, whoever's call set it off: Matter binds a web
 * request to the call it is made in and refuses it once that call ended,
 * while what Browser asks of a page (its set-up, its directives, a page put
 * to sleep) outlives the call that caused it. Every request but a command
 * (`sent`) still ends with the fiber that made it. */
const asBrowser = <A, E, R>(work: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.updateContext(
    work,
    // Without the call, which `work` never needed: its type says so.
    (context: Context.Context<R>) => Context.omit(Call)(context) as Context.Context<R>,
  );

/** A command to a page, sent at once and never taken back; whoever waits for
 * its answer may stop at any time. A stuck page, or one its dialog holds,
 * answers late or never, and Matter takes nothing more from Browser, for any
 * page, while it waits for a command taken back to end. */
const sent = <A, E, R>(command: Effect.Effect<A, E, R>) =>
  command.pipe(
    Effect.exit,
    Effect.forkDetach({ startImmediately: true }),
    Effect.flatMap(Fiber.join),
    Effect.flatten,
  );

/** Matter's thin web core as Browser's pages use it: it makes pages, sends
 * them DevTools commands against the revision Browser last saw, applies the
 * directives Browser sets, and says what happened. Replacing it replaces the
 * host, never Browser's consent, revision or driver rules. */
export class PageCore extends Context.Service<PageCore, typeof Web.Service>()("@browser/PageCore") {
  static readonly layer = Layer.effect(
    PageCore,
    Effect.gen(function* () {
      const web = yield* Web;
      return PageCore.of({
        create: (profile) => asBrowser(web.create(profile)),
        clearProfile: (profile) => asBrowser(web.clearProfile(profile)),
        dispatch: (handle, dispatch) => sent(asBrowser(web.dispatch(handle, dispatch))),
        configure: (handle, directives) => asBrowser(web.configure(handle, directives)),
        answer: (id, answer) => asBrowser(web.answer(id, answer)),
        cancelDownload: (id) => asBrowser(web.cancelDownload(id)),
        // A recording is Browser's own: it outlives the call that started it.
        record: (handle, options) => asBrowser(web.record(handle, options)),
        // The inspector keeps the call: Matter opens it only for the person's
        // own, from Browser's window, and checks that itself.
        devTools: (handle, input) => web.devTools(handle, input),
        surfaces: web.surfaces,
        events: web.events,
      });
    }),
  );
}
