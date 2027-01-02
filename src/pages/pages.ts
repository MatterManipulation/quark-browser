// Browser's pages over Matter's thin web core, with every browser policy in
// one place: who drives each page, when an agent must ask (as its mode and
// the person's answers say), where a page may go by itself, what a page may
// use, whose a download is, and the one way anything reaches a page
// (`enter.ts`). The rest of Browser reaches pages through this service alone.
import type { CallAgentChange, WebDirectives, WebHandle, WebProfile } from "@matter/sdk";
import { Agents as MatterAgents, Person, Quark } from "@matter/sdk/backend";
import * as Context from "effect/Context";
import type * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as FiberMap from "effect/FiberMap";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { PageCore } from "../core.js";
import { emptyMirror } from "../devtools/mirror.js";
import type { ChromeIdentity } from "../devtools/reads.js";
import { AgentGone } from "../failures.js";
import { Grants } from "../grants.js";
import type { GrantKind } from "../model.js";
import { OwnCards } from "../own-cards.js";
import { makeAgents } from "./agents.js";
import { siteNeeds } from "./authority.js";
import { needsToOpen } from "./consent.js";
import { consentToOpen } from "./enter.js";
import { gone, heard } from "./heard.js";
import { dropIcons } from "./icon.js";
import {
  answersAllow,
  answersChanged,
  configure,
  type DownloadsBy,
  deniedIn,
  type Inner,
  need,
  pageState,
  siteKey,
} from "./inner.js";
import type { AgentActor, PageEvent, WebAgent, WebDriver, WebOpening } from "./model.js";
import { makeOperations } from "./operations.js";
import { syncCards } from "./requests.js";
import { endDrive, type Happening, type PageRecord, type Surface, stateOf } from "./surface.js";

/** Events of pages Browser holds for whoever follows them, before the sender waits. */
const EVENTS_HELD = 1_024;

const makeSurface = (handle: WebHandle, record: PageRecord) =>
  Effect.gen(function* () {
    return {
      handle,
      profile: record.profile,
      record: yield* SubscriptionRef.make(record),
      mirror: yield* Ref.make(emptyMirror),
      scope: yield* Effect.scope,
      reads: yield* FiberSet.make(),
      changes: yield* FiberSet.make(),
      settingUp: yield* FiberHandle.make(),
      going: yield* FiberHandle.make(),
      learning: yield* FiberHandle.make(),
      cards: yield* FiberMap.make<string>(),
      happened: yield* Effect.acquireRelease(PubSub.sliding<Happening>(64), PubSub.shutdown),
      applying: yield* Semaphore.make(1),
      configured: yield* Ref.make<WebDirectives | undefined>(undefined),
      sizing: yield* Semaphore.make(1),
      scaling: yield* Semaphore.make(1),
    } satisfies Surface;
  });

const all = (inner: Inner) =>
  Ref.get(inner.surfaces).pipe(Effect.map((surfaces) => [...surfaces.values()]));

/** An agent's mode changed, or it is gone: what it drove ends, a gone agent's
 * task grants end and its pages are free again, and every page held to it
 * refreshes its directives (even a free page it still holds). */
const agentChanged = Effect.fn(function* (inner: Inner, said: CallAgentChange) {
  yield* inner.agents.changed(said);
  const departed = "gone" in said;
  if (departed) yield* inner.grants.endTask(said.agent);
  for (const surface of yield* all(inner)) {
    const { end, reconfigure } = yield* SubscriptionRef.modify(surface.record, (record) => {
      const { driver, holder } = record;
      const drives = driver.kind === "agent" && driver.agent.id === said.agent;
      const waits = driver.kind === "person" && driver.from?.id === said.agent;
      const holds = holder.kind === "agent" && holder.agent.id === said.agent;
      if (!departed) return [{ end: drives, reconfigure: drives || holds }, record] as const;
      if (drives)
        return [
          { end: true, reconfigure: true },
          { ...record, driver: { kind: "free" as const } },
        ] as const;
      if (waits)
        return [
          { end: true, reconfigure: true },
          { ...record, driver: { kind: "person" as const } },
        ] as const;
      return [{ end: false, reconfigure: holds }, record] as const;
    });
    if (end) {
      yield* endDrive(surface);
      yield* syncCards(inner, surface);
    }
    if (reconfigure) yield* configure(inner, surface);
  }
});

/** A page to make: in `profile`, going to `url`; made from the page that
 * asked for it (`opener`), for the agent that opens it (`agent`), or again
 * for a page the person had taken (`taken`), which stays theirs. */
export interface NewPage {
  readonly profile: WebProfile;
  readonly url?: string;
  readonly opener?: WebOpening;
  readonly agent?: AgentActor;
  readonly taken?: Extract<WebDriver, { kind: "person" }>;
}

/** A new page's record: who drives it and whom it is held to, as `create` says. */
const newRecord = Effect.fn(function* (inner: Inner, spec: NewPage, handle: WebHandle) {
  const agents = yield* inner.agents.now;
  const opening: WebAgent | undefined = spec.agent
    ? { id: spec.agent.agent.id, name: spec.agent.name }
    : undefined;
  const drives = spec.opener?.drives;
  const held = spec.opener?.holder;
  const goesOn =
    drives &&
    spec.url &&
    held?.kind === "agent" &&
    held.agent.id === drives.id &&
    siteNeeds(
      { profile: spec.profile.id, url: spec.url },
      drives,
      yield* inner.grants.answers,
      agents,
      "page",
    );
  const record: PageRecord = {
    handle,
    profile: spec.profile,
    facts: { url: "", title: "", loading: !!spec.url, canGoBack: false, canGoForward: false },
    passkey: false,
    fullscreen: false,
    setup: { state: "none" },
    driver: spec.taken
      ? spec.taken
      : opening
        ? { kind: "agent", agent: opening }
        : goesOn && goesOn._tag === "Success" && goesOn.success.kind === "nothing" && drives
          ? { kind: "agent", agent: drives }
          : { kind: "free" },
    holder: spec.taken
      ? { kind: "person" }
      : opening
        ? { kind: "agent", agent: opening }
        : (held ?? { kind: "person" }),
    ...(spec.url ? { pending: spec.url } : {}),
    asks: [],
    opens: [],
    starting: false,
    fit: 1,
  };
  return record;
});

/**
 * Makes a page in `profile`, blank until a window draws it, when it goes to
 * `url`. It lives in the caller's scope: closing that closes it. A page a
 * page asked for (`opener`) is held to whom that page's document was as it
 * asked, and driven by the agent driving it then only where it may go
 * unasked; one an agent opens (`agent`, its consent given) is the agent's,
 * and isn't made for an agent that is gone.
 */
const create = Effect.fn(function* (inner: Inner, spec: NewPage) {
  if (spec.agent) yield* inner.agents.hear(spec.agent.agent);
  const handle = yield* inner.core.create(spec.profile);
  // An agent gone before its page was made, or while Matter made it, gets
  // none: what it asked to open never loads as anyone else's.
  if (spec.agent && (yield* inner.agents.now).gone(spec.agent.agent.id))
    return yield* new AgentGone();
  const record = yield* newRecord(inner, spec, handle);
  const surface = yield* makeSurface(handle, record);
  yield* Effect.acquireRelease(
    Ref.update(inner.surfaces, (surfaces) => new Map(surfaces).set(handle, surface)),
    () => gone(inner, surface),
  );
  // Matter's word on it so far: its events from here are heard in order.
  const core = (yield* inner.core.surfaces).find((each) => each.handle === handle);
  if (core) yield* heard(inner, { type: "state", state: core });
  return handle;
});

/** The page now, then each time what it says of itself changes, until it is
 * gone: a change of its record that changes none of that (a request on its
 * way, a log line) says nothing. */
const changes = (inner: Inner, handle: WebHandle) =>
  Stream.unwrap(
    need(inner, handle).pipe(
      Effect.map((surface) =>
        SubscriptionRef.changes(surface.record).pipe(
          Stream.mapEffect((record) =>
            deniedIn(inner, surface.profile.id).pipe(
              Effect.map((denied) => stateOf(record, denied)),
            ),
          ),
          Stream.changes,
        ),
      ),
    ),
  );

/** The person's answer about a site, as Sites gives it: allowed or
 * blocked from now on, or forgotten (`undefined`), so the site is asked
 * about again. What stood on an answer that allows no more ends before this
 * answers. */
const answer = (
  inner: Inner,
  profile: string,
  site: string,
  kind: GrantKind,
  allowed: boolean | undefined,
) =>
  (allowed === undefined
    ? inner.grants.forget(profile, site, kind)
    : inner.grants.set(profile, site, kind, allowed)
  ).pipe(
    Effect.andThen(
      allowed
        ? answersAllow(inner, kind === "agents" ? siteKey(profile, site) : undefined)
        : answersChanged(inner),
    ),
  );

/** Clears a profile's data in Matter, its icons, and the person's answers about its
 * sites: answers that couldn't be forgotten fail the clearing, since what the
 * person cleared would still be allowed. */
const clearProfile = (inner: Inner, profile: WebProfile) =>
  inner.core
    .clearProfile(profile)
    .pipe(
      Effect.andThen(dropIcons(inner, profile.id)),
      Effect.andThen(inner.grants.forgetProfile(profile.id)),
      Effect.andThen(answersChanged(inner)),
    );

const make = Effect.gen(function* () {
  const inner: Inner = {
    core: yield* PageCore,
    grants: yield* Grants,
    person: yield* Person,
    quark: yield* Quark,
    ownCards: yield* OwnCards,
    agents: yield* makeAgents,
    surfaces: yield* Ref.make<ReadonlyMap<WebHandle, Surface>>(new Map()),
    opening: yield* FiberSet.make(),
    siteCards: yield* Ref.make<ReadonlyMap<Deferred.Deferred<void>, string>>(new Map()),
    events: yield* Effect.acquireRelease(PubSub.bounded<PageEvent>(EVENTS_HELD), PubSub.shutdown),
    theme: yield* Ref.make<{ readonly backdrop?: string }>({}),
    downloads: yield* Ref.make<DownloadsBy>(new Map()),
    notNow: yield* Ref.make<ReadonlySet<string>>(new Set()),
    icons: new Map(),
    identity: yield* Ref.make<ChromeIdentity | undefined>(undefined),
  };

  yield* Stream.runForEach(inner.core.events, (event) => heard(inner, event)).pipe(
    Effect.forkScoped,
  );
  yield* Stream.runForEach((yield* MatterAgents).changes, (said) => agentChanged(inner, said)).pipe(
    Effect.forkScoped,
  );

  return {
    create: (spec: NewPage) => create(inner, spec),
    /** An agent's consent to open `url`, asked in its call before any page is made. */
    /** Whether `agent`'s mode and the person's answers let it act on `url`
     * in `profile` without asking. */
    actsUnasked: (profile: string, url: string, agent: WebAgent) =>
      needsToOpen(inner, profile, url, agent, "page").pipe(
        Effect.map((needs) => needs.kind === "nothing"),
        Effect.catch(() => Effect.succeed(false)),
      ),
    consentToOpen: (
      profile: WebProfile,
      url: string,
      agent: AgentActor,
      asking: Effect.Effect<void>,
    ) => consentToOpen(inner, profile.id, url, agent, asking),
    ...makeOperations(inner),
    /** The page now. */
    state: (handle: WebHandle) =>
      need(inner, handle).pipe(Effect.flatMap((surface) => pageState(inner, surface))),
    changes: (handle: WebHandle) => changes(inner, handle),
    /** What pages ask of Browser's tabs: a new tab, a download, a shortcut, a menu, a page gone. */
    events: Stream.fromPubSub(inner.events),
    cancelDownload: (id: string) => inner.core.cancelDownload(id),
    answer: (profile: string, site: string, kind: GrantKind, allowed: boolean | undefined) =>
      answer(inner, profile, site, kind, allowed),
    clearProfile: (profile: WebProfile) => clearProfile(inner, profile),
  };
});

export class Pages extends Context.Service<Pages, Effect.Success<typeof make>>()("@browser/Pages") {
  static readonly layer = Layer.effect(Pages, make);
}
