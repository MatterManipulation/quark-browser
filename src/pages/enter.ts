// How anything reaches a page: every operation enters it as one actor,
// stage by stage, each stage a fiber of what it stands on (`during`).
//
// A read is one stage: it stands on who drives the page, and an agent's on
// the agent's life too. A change is three steps. First a stage that waits
// for the page and, for an agent, asks the person as its mode and their
// answers say; it ends when the person touches the page, their answers
// change, the agent goes or Matter's revision moves, and then its card closes
// and a late answer does nothing. Then the take, one atomic change of the
// page's record, decided again from the page as it is. Then the work, a stage
// that ends the same ways. The fiber running these is in none of the sets,
// so it ends what stood on the page before it without ending itself.
//
// An agent and the person (or Browser itself) enter by rules of their own,
// to read or to change, so each entry fails only with what it can meet.
import type { WebCommand, WebFailed, WebHandle } from "@matter/sdk";
import * as Effect from "effect/Effect";
import type * as FiberSet from "effect/FiberSet";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { siteName } from "../addresses.js";
import type { Link, LinkFailure } from "../devtools/link.js";
import { attend, caughtUp } from "../devtools/reads.js";
import { AgentGone, NotShown, PageChanged, SurfaceGone } from "../failures.js";
import {
  agentEnded,
  agentGoesOn,
  agentOf,
  agentTakes,
  type Change,
  ownGoesOn,
  ownTakes,
} from "./authority.js";
import { askEach, askSite, type Consent, consent, keep, needsToOpen } from "./consent.js";
import { apply, change, configure, type Inner, linkTo, need, setUpIfNeeded } from "./inner.js";
import type { AgentActor, OwnActor } from "./model.js";
import { syncCards } from "./requests.js";
import { during, endDrive, type PageRecord, type Surface, until } from "./surface.js";

/** How long an operation waits for a window to draw its page. */
const SHOWN_MS = 10_000;

/** A page as a stage of an operation reaches it: the page as the stage found
 * it, and the ways to it for the revision it was found at. Matter refuses a
 * command once the page moved on, which the sender hears as the page having
 * changed. */
export interface At {
  readonly surface: Surface;
  readonly record: PageRecord;
  /** DevTools commands. */
  readonly link: Link;
  /** Matter's own commands: find, zoom, reload, capture. */
  readonly command: (
    command: Exclude<WebCommand, { kind: "cdp" }>,
  ) => Effect.Effect<unknown, LinkFailure>;
}

/** The page's guest is drawn and set up. */
const ready = (inner: Inner, surface: Surface) =>
  Effect.gen(function* () {
    const drawn = yield* until(surface, (record) => !!record.core?.attached).pipe(
      Effect.timeoutOption(SHOWN_MS),
    );
    if (Option.isNone(drawn)) return yield* new NotShown();
    yield* setUpIfNeeded(inner, surface);
    const { setup, core } = yield* until(
      surface,
      (record) => record.setup.state !== "running" || !record.core?.attached,
    );
    if (setup.state === "failed") return yield* Effect.fail(setup.failure);
    // Its guest went as it was set up.
    if (setup.state !== "ready" || !core?.attached) return yield* new PageChanged();
  });

/** The page's record while Browser still has the page. */
const live = (inner: Inner, surface: Surface) =>
  Ref.get(inner.surfaces).pipe(
    Effect.flatMap((surfaces) =>
      surfaces.get(surface.handle) === surface
        ? SubscriptionRef.get(surface.record)
        : Effect.fail(new SurfaceGone()),
    ),
  );

/** Runs `work` as a stage standing on `sets`; one that was ended fails with `why`. */
const stage = <A, E, R, E2>(
  sets: readonly FiberSet.FiberSet[],
  work: Effect.Effect<A, E, R>,
  why: Effect.Effect<never, E2>,
) =>
  during(sets, work).pipe(
    Effect.flatMap(Option.match({ onSome: Effect.succeed, onNone: () => why })),
  );

/** What a stage finds of the page. Matter refuses a command once the page
 * moved on; the sender hears so only once Browser has heard what moved it, as
 * Matter says what happened in order (the person's input before the revision
 * it moved), so a stage the person's input ended is ended by it, not by the
 * refusal. */
const found = (inner: Inner, surface: Surface) =>
  SubscriptionRef.get(surface.record).pipe(
    Effect.map((record): At => {
      const expectedRevision = record.core?.revision ?? "";
      const stale = until(surface, (now) => now.core?.revision !== expectedRevision).pipe(
        Effect.andThen(Effect.fail(new PageChanged())),
      );
      const refused = (failure: WebFailed): Effect.Effect<never, LinkFailure> =>
        failure.reason === "WEB_STALE_REVISION" ? stale : Effect.fail(failure);
      return {
        surface,
        record,
        link: linkTo(inner, surface, Effect.succeed(expectedRevision), refused),
        command: (command) =>
          inner.core
            .dispatch(surface.handle, { expectedRevision, command })
            .pipe(Effect.catch(refused)),
      };
    }),
  );

/** Has the page think it is seen and has focus, or no longer, whatever
 * document it goes on to meanwhile. */
const attending = (inner: Inner, surface: Surface, on: boolean) =>
  found(inner, surface).pipe(
    Effect.flatMap(({ link }) =>
      attend(link, on).pipe(Effect.andThen(on ? caughtUp(link) : Effect.void)),
    ),
    Effect.retry({ while: (failure) => failure instanceof PageChanged }),
  );

/** The page thinks it is seen, and has drawn since, before anything of an
 * agent's reaches it. One its dialog holds hears nothing until that is
 * answered: the next call tells it. */
const attended = (inner: Inner, surface: Surface) =>
  Effect.gen(function* () {
    const record = yield* SubscriptionRef.get(surface.record);
    if (record.attended || record.dialog) return;
    yield* attending(inner, surface, true);
    yield* change(surface, (record) => ({ ...record, attended: true }));
  });

/** No agent is at work on the page any more: it is seen only while it is. */
export const rest = (inner: Inner, handle: WebHandle) =>
  Effect.gen(function* () {
    const surface = yield* need(inner, handle);
    // Told while a dialog holds the page, it would keep the dialog's answer waiting.
    yield* until(surface, ({ dialog }) => !dialog);
    yield* change(surface, (record) => ({ ...record, attended: false }));
    yield* ready(inner, surface);
    yield* attending(inner, surface, false);
  }).pipe(Effect.ignore);

/** After a take that changed who drives: everything that stood on the page
 * before ends, and the page's own requests go to the person or wait. */
const driverEnded = (inner: Inner, surface: Surface, driverChanged: boolean) =>
  driverChanged ? Effect.andThen(endDrive(surface), syncCards(inner, surface)) : Effect.void;

/** What a change does once its page is taken, within its stage: Matter
 * applies what follows from who holds the page before anything of the change
 * reaches it. */
const changing = <A, E, R>(
  inner: Inner,
  surface: Surface,
  work: (at: At) => Effect.Effect<A, E, R>,
) => apply(inner, surface).pipe(Effect.andThen(found(inner, surface)), Effect.flatMap(work));

/** Changes the page's record by `take`, atomically; answers whether who drives changed. */
const take = <E>(surface: Surface, by: (record: PageRecord) => Result.Result<PageRecord, E>) =>
  SubscriptionRef.modify(surface.record, (record) => {
    const next = by(record);
    return [
      Result.map(next, (after) => after.driver !== record.driver),
      Result.getOrElse(next, () => record),
    ] as const;
  }).pipe(Effect.flatMap(Effect.fromResult));

// ---- As an agent ----

/** An agent's consent to open `url` in `profile`, before any page is made:
 * refused on a site the person denied, asked as its mode says (`asking`
 * hears the card go up), its card ending with the agent. */
export const consentToOpen = (
  inner: Inner,
  profile: string,
  url: string,
  actor: AgentActor,
  asking: Effect.Effect<void>,
) =>
  Effect.gen(function* () {
    const agent = agentOf(actor);
    yield* inner.agents.hear(actor.agent);
    const needs = yield* needsToOpen(inner, profile, url, agent, "tool");
    if (needs.kind === "nothing") return;
    yield* asking;
    const life = yield* inner.agents.lifeOf(agent.id);
    const what = "open the page";
    // The card stands on the agent's life and on the person's answers: ended,
    // it says why as things stand (the site denied, the agent gone).
    const sets = [inner.opening, ...(life ? [life] : [])];
    const ended = needsToOpen(inner, profile, url, agent, "tool").pipe(
      Effect.andThen(Effect.fail(new PageChanged())),
    );
    if (needs.kind === "each")
      yield* stage(
        sets,
        askEach(inner, agent, what, needs.site, {
          title: `Let ${agent.name} open ${siteName(needs.site)}?`,
          rows: [{ label: "Address", value: url.slice(0, 300) }],
        }),
        ended,
      );
    else {
      const card = askSite(inner, agent, profile, needs.site, `open ${url.slice(0, 300)}`);
      const answer = yield* stage(sets, card, ended);
      yield* keep(inner, agent, profile, needs.site, what, answer);
    }
    // Decided again as things stand: only what was just asked is met. A site
    // denied or an agent gone meanwhile is refused, and a mode that now asks
    // more than the card did is asked again by the agent's next open.
    const after = yield* needsToOpen(inner, profile, url, agent, "tool");
    const met = after.kind === "nothing" || (after.kind === "each" && needs.kind === "each");
    if (!met) return yield* new PageChanged();
  });

/** What an agent's entries share: its life, why a stage of its was ended,
 * and the page having moved on told as the person having taken it when they did. */
const asAgent = (inner: Inner, handle: WebHandle, actor: AgentActor) =>
  Effect.gen(function* () {
    const surface = yield* need(inner, handle);
    const narrowed = yield* inner.agents.hear(actor.agent);
    if (narrowed) {
      const { holder } = yield* SubscriptionRef.get(surface.record);
      if (holder.kind === "agent" && holder.agent.id === actor.agent.id)
        yield* configure(inner, surface);
    }
    const agent = agentOf(actor);
    const life = yield* inner.agents.lifeOf(agent.id);
    const why = Effect.all([live(inner, surface), inner.agents.now]).pipe(
      Effect.flatMap(([record, agents]) => Effect.fail(agentEnded(record, agent, agents))),
    );
    const moved = <B, E, R>(
      work: Effect.Effect<B, E, R>,
    ): Effect.Effect<B, E | Effect.Error<typeof why>, R> =>
      work.pipe(
        Effect.catch(
          (failure: E): Effect.Effect<never, E | Effect.Error<typeof why>> =>
            failure instanceof PageChanged ? why : Effect.fail(failure),
        ),
      );
    return { surface, agent, life: life ? [life] : [], why, moved };
  });

/** Runs `work` on a page as an agent reading it: reading asks nobody. */
export const agentReads = <A, E, R>(
  inner: Inner,
  handle: WebHandle,
  actor: AgentActor,
  work: (at: At) => Effect.Effect<A, E, R>,
  /** Whether it reads the page itself, not only what Browser kept of it. */
  ofPage = true,
) =>
  Effect.gen(function* () {
    const { surface, agent, life, why, moved } = yield* asAgent(inner, handle, actor);
    const present = inner.agents.now.pipe(
      Effect.flatMap((agents) =>
        agents.gone(agent.id) ? Effect.fail(new AgentGone()) : Effect.void,
      ),
    );
    return yield* stage(
      [surface.reads, ...life],
      moved(
        ready(inner, surface).pipe(
          Effect.andThen(present),
          Effect.andThen(ofPage ? attended(inner, surface) : Effect.void),
          Effect.andThen(found(inner, surface)),
          Effect.flatMap(work),
        ),
      ),
      why,
    );
  });

/** Runs `work` on a page as an agent changing it. */
export const agentChanges = <A, E, R>(
  inner: Inner,
  handle: WebHandle,
  actor: AgentActor,
  intent: Change,
  work: (at: At) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const { surface, agent, life, why, moved } = yield* asAgent(inner, handle, actor);
    const sets = [surface.changes, ...life];
    const answered: Consent = yield* stage(
      sets,
      ready(inner, surface).pipe(
        Effect.andThen(SubscriptionRef.get(surface.record)),
        Effect.flatMap((record) => consent(inner, surface, record, agent, intent)),
      ),
      why,
    );
    if (answered.kind === "site")
      yield* keep(inner, agent, surface.profile.id, answered.site, intent.what, answered.answer);
    const pass = answered.kind === "pass" ? answered.pass : undefined;
    // Decided from the page, the person's answers and the agents as they
    // are at the instant it is decided.
    const now = Effect.all([inner.grants.answers, inner.agents.now]);
    yield* now.pipe(
      Effect.flatMap(([answers, agents]) =>
        take(surface, (record) => agentTakes(record, agent, intent, pass, answers, agents)),
      ),
      Effect.flatMap((driverChanged) => driverEnded(inner, surface, driverChanged)),
    );
    return yield* stage(
      sets,
      moved(
        Effect.gen(function* () {
          // Decided again on entering: what moved between the take and here
          // (the agent's mode, the person's answers, who drives, the page)
          // ended nothing of this stage, which stood on nothing yet. The
          // page must still be the agent's own, as the take left it.
          const stood = yield* SubscriptionRef.get(surface.record);
          const [answers, agents] = yield* now;
          yield* Effect.fromResult(agentGoesOn(stood, agent, intent, pass, answers, agents));
          yield* attended(inner, surface);
          // An agent's change goes to the document it was decided for, no other.
          return yield* changing(
            inner,
            surface,
            (at): Effect.Effect<A, E | PageChanged, R> =>
              at.record.core?.document === stood.core?.document
                ? work(at)
                : Effect.fail(new PageChanged()),
          );
        }),
      ),
      why,
    );
  });

// ---- As the person, or Browser itself ----

/** Why a stage of the person's or Browser's was ended. */
const ownWhy = (inner: Inner, surface: Surface) =>
  live(inner, surface).pipe(Effect.andThen(Effect.fail(new PageChanged())));

/** Runs `work` on a page for Browser reading it, whoever drives the page. */
export const ownReads = <A, E, R>(
  inner: Inner,
  handle: WebHandle,
  work: (at: At) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const surface = yield* need(inner, handle);
    return yield* stage(
      [surface.reads],
      ready(inner, surface).pipe(Effect.andThen(found(inner, surface)), Effect.flatMap(work)),
      ownWhy(inner, surface),
    );
  });

/** Runs `work` on a page as the person or Browser changing it. */
export const ownChanges = <A, E, R>(
  inner: Inner,
  handle: WebHandle,
  actor: OwnActor,
  intent: Change,
  work: (at: At) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const surface = yield* need(inner, handle);
    const why = ownWhy(inner, surface);
    yield* stage([surface.changes], ready(inner, surface), why);
    yield* take(surface, (record) => ownTakes(record, actor, intent.what)).pipe(
      Effect.flatMap((driverChanged) => driverEnded(inner, surface, driverChanged)),
    );
    return yield* stage(
      [surface.changes],
      Effect.gen(function* () {
        yield* Effect.fromResult(ownGoesOn(yield* SubscriptionRef.get(surface.record)));
        return yield* changing(inner, surface, work);
      }),
      why,
    );
  });

/** `work` the page carries out for the person, past the call that asked for
 * it: on the page as it is, and again as it then is when the page moved on
 * before taking it, for what the person asked stands whatever the page did
 * meanwhile. It is no stage: it stands on the page alone, and on no agent
 * driving it. */
export const ownCarries = <A, E, R>(
  inner: Inner,
  surface: Surface,
  work: (at: At) => Effect.Effect<A, E, R>,
) =>
  found(inner, surface).pipe(
    Effect.tap((at) => Effect.fromResult(ownGoesOn(at.record))),
    Effect.flatMap(work),
    // Never a timed retry: a refused send waits for Browser's word of the
    // page to move on before it says the page changed.
    Effect.retry({ while: (failure) => failure instanceof PageChanged }),
  );
