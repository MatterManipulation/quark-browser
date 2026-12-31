// An agent's consent, asked of the person in the agent's call as its mode
// and their answers say. A card stands on what it asks about: it is run as a
// stage (`enter.ts`), so it closes when that ends and a late answer goes
// nowhere; what it answers is decided again before it is used.
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { siteName } from "../addresses.js";
import { ConsentDeclined, PageChanged, SiteDenied } from "../failures.js";
import type { ConsentEntry } from "../policy.js";
import { type Change, changeNeeds, type Needs, type Pass, siteNeeds } from "./authority.js";
import { answersAllow, answersChanged, configure, type Inner, siteKey } from "./inner.js";
import type { WebAgent } from "./model.js";
import { type PageRecord, type Surface, until } from "./surface.js";

/** The person's answer to an agent's card about a site: for its task,
 * always, not now (this request refused, remembered for the run only), or,
 * asked again after a Not now in this run, block (kept, as Sites lists it). */
export type SiteAnswer = "task" | "always" | "notNow" | "block";

const declined = (agent: WebAgent, what: string, site: string) =>
  new ConsentDeclined({ agent: agent.name, what, site: siteName(site) });

/** Records why Browser raised a consent card, without logging URLs, text or file paths. */
const logCard = (inner: Inner, agent: WebAgent, site: string, card: "each" | "site") =>
  inner.agents.now.pipe(
    Effect.flatMap((agents) =>
      Effect.logInfo("A consent card went up").pipe(
        Effect.annotateLogs({
          agent: agent.id,
          site: siteName(site),
          card,
          access: agents.access(agent.id) ?? "unknown",
          matterAsks: agents.matterAsks(agent.id),
        }),
      ),
    ),
  );

/** Asks the person to let `agent` do one thing: their yes, or the refusal the agent hears. */
export const askEach = (
  inner: Inner,
  agent: WebAgent,
  what: string,
  site: string,
  card: { title: string; rows: { label: string; value: string }[] },
) =>
  logCard(inner, agent, site, "each").pipe(
    Effect.andThen(
      inner.person.confirm({
        ...card,
        confirmLabel: "Allow",
        declineLabel: "Not now",
        deliberate: true,
      }),
    ),
    Effect.catchTag("DECLINED", () => Effect.fail(declined(agent, what, site))),
  );

/** Asks the person whether `agent` may work on `site`: for its task, always,
 * or not now; once they said Not now to it in this run, the card offers to
 * block it in Always allow's place. The card closes once they always allow
 * the site elsewhere: its agent asks anew, as its mode then says. */
export const askSite = (
  inner: Inner,
  agent: WebAgent,
  profile: string,
  site: string,
  startsWith: string,
) =>
  Effect.gen(function* () {
    yield* logCard(inner, agent, site, "site");
    const again = (yield* Ref.get(inner.notNow)).has(siteKey(profile, site));
    const close = yield* Deferred.make<void>();
    yield* Ref.update(inner.siteCards, (all) => new Map(all).set(close, siteKey(profile, site)));
    const card = inner.person.pick({
      title: `Let ${agent.name} work on ${siteName(site)}?`,
      summary: "Can click, type and open pages on this site.",
      rows: [
        { label: "Site", value: siteName(site) },
        { label: "First", value: startsWith },
      ],
      confirmLabel: "Allow for this task",
      alternative: { label: again ? "Block this site" : "Always allow" },
      declineLabel: "Not now",
      deliberate: true,
    });
    const picked = yield* Effect.raceFirst(
      card,
      Effect.andThen(Deferred.await(close), Effect.fail(new PageChanged())),
    ).pipe(
      Effect.ensuring(
        Ref.update(inner.siteCards, (all) => new Map([...all].filter(([each]) => each !== close))),
      ),
    );
    if (picked === "confirm") return "task" satisfies SiteAnswer;
    return again ? ("block" satisfies SiteAnswer) : ("always" satisfies SiteAnswer);
  }).pipe(Effect.catchTag("DECLINED", () => Effect.succeed<SiteAnswer>("notNow")));

/** Keeps the person's answer about a site for `agent`: for its task, after
 * which its pages may go there by themselves, or always or blocked for every
 * agent, in force once it is written. Not now is remembered for the run
 * alone, so the site's next card offers to block it: nothing is stored. */
export const keep = (
  inner: Inner,
  agent: WebAgent,
  profile: string,
  site: string,
  what: string,
  answer: SiteAnswer,
) =>
  Effect.gen(function* () {
    if (answer === "task") {
      yield* inner.grants.allowForTask(agent.id, profile, site);
      for (const surface of (yield* Ref.get(inner.surfaces)).values()) {
        const { holder } = yield* SubscriptionRef.get(surface.record);
        if (holder.kind === "agent" && holder.agent.id === agent.id)
          yield* configure(inner, surface);
      }
      return;
    }
    if (answer === "notNow") {
      yield* Ref.update(inner.notNow, (all) => new Set(all).add(siteKey(profile, site)));
      return yield* declined(agent, what, site);
    }
    yield* inner.grants.set(profile, site, "agents", answer === "always");
    if (answer === "always") return yield* answersAllow(inner, siteKey(profile, site));
    yield* answersChanged(inner);
    return yield* new SiteDenied({ site: siteName(site) });
  });

/** What `agent` needs to open `url` in `profile`, as things stand now. */
export const needsToOpen = (
  inner: Inner,
  profile: string,
  url: string,
  agent: WebAgent,
  entry: ConsentEntry,
) =>
  Effect.all([inner.grants.answers, inner.agents.now]).pipe(
    Effect.flatMap(([answers, agents]) =>
      Effect.fromResult(siteNeeds({ profile, url }, agent, answers, agents, entry)),
    ),
  );

/** Fails once Matter's revision of the page is no longer `revision`. */
const movedOn = (surface: Surface, revision: string | undefined) =>
  until(surface, (record) => record.core?.revision !== revision).pipe(
    Effect.andThen(Effect.fail(new PageChanged())),
  );

/** What the person answered an agent's card for a change. */
export type Consent =
  | { readonly kind: "none" }
  /** Their yes to this one change. */
  | { readonly kind: "pass"; readonly pass: Pass }
  /** Their answer about the site, to keep. */
  | { readonly kind: "site"; readonly site: string; readonly answer: SiteAnswer };

/** Asks the person for what `agent`'s change needs of the page as `record`
 * has it: an answer to a page Matter says moved on does nothing. */
export const consent = (
  inner: Inner,
  surface: Surface,
  record: PageRecord,
  agent: WebAgent,
  intent: Change,
) =>
  Effect.gen(function* () {
    const needs: Needs = yield* Effect.fromResult(
      changeNeeds(record, agent, intent, yield* inner.grants.answers, yield* inner.agents.now),
    );
    if (needs.kind === "nothing") return { kind: "none" } satisfies Consent;
    const revision = record.core?.revision;
    if (needs.kind === "site")
      return {
        kind: "site",
        site: needs.site,
        answer: yield* Effect.raceFirst(
          askSite(inner, agent, surface.profile.id, needs.site, intent.what),
          movedOn(surface, revision),
        ),
      } satisfies Consent;
    yield* Effect.raceFirst(
      askEach(inner, agent, intent.what, needs.site, {
        title: `Let ${agent.name} ${intent.what}?`,
        rows: [{ label: "Site", value: siteName(needs.site) }, ...(intent.rows ?? [])],
      }),
      movedOn(surface, revision),
    );
    return { kind: "pass", pass: { revision } } satisfies Consent;
  });
