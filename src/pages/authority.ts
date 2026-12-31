// Who may change a page, decided purely from the page as it is, the person's
// answers and the agents as they are now. Reading asks nobody. A change by an
// agent takes a free page or one it drives, never the person's or another
// agent's, and needs the person's consent as its mode and their answers say;
// the person's press takes the page from an agent first, and Browser's
// window acting on its own changes nothing an agent drives.
import * as Result from "effect/Result";
import { exactSite, siteName } from "../addresses.js";
import {
  AgentDrives,
  AgentGone,
  AnotherAgentDrives,
  NoSite,
  PageChanged,
  PersonDriving,
  SiteDenied,
} from "../failures.js";
import type { Answers } from "../grants.js";
import { sentence } from "../model.js";
import { agentMay, type ConsentEntry, consentFor, driverAfter } from "../policy.js";
import type { AgentsNow } from "./agents.js";
import type { AgentActor, OwnActor, WebAgent, WebHolder } from "./model.js";
import type { PageRecord } from "./surface.js";

/** A change an operation means to make to a page: `what` as a card names
 * it, and `to` the address it goes to, when it goes to another. */
export interface Change {
  readonly what: string;
  readonly to?: string;
  /** The person's own, it leaves or stops what the page is on its way to:
   * it waits for no server a new page's address asked. */
  readonly leaves?: boolean;
  /** What the person's card shows of it beside the site: what it acts on, the text it types. */
  readonly rows?: readonly { readonly label: string; readonly value: string }[];
  /** Asked of the person each time, whatever the agent's mode and the
   * site's answers: a file leaving the computer. */
  readonly each?: true;
}

export const agentOf = (actor: AgentActor): WebAgent => ({ id: actor.agent.id, name: actor.name });

/** What an agent's change needs of the person before it goes: nothing, their
 * yes to this one change, or their answer about the site. */
export type Needs =
  | { readonly kind: "nothing" }
  | { readonly kind: "each"; readonly site: string }
  | { readonly kind: "site"; readonly site: string };

/** The person's yes to one change, good only for the page as they saw it:
 * Matter's revision of it then. */
export interface Pass {
  readonly revision: string | undefined;
}

type SiteRefusal = AgentGone | NoSite | SiteDenied;
type Refusal = SiteRefusal | PersonDriving | AnotherAgentDrives;

/** What `agent` needs to work at `url` in `profile`, as things stand. */
export function siteNeeds(
  where: { readonly profile: string; readonly url: string },
  agent: WebAgent,
  answers: Answers,
  agents: AgentsNow,
  entry: ConsentEntry,
): Result.Result<Needs, SiteRefusal> {
  if (agents.gone(agent.id)) return Result.fail(new AgentGone());
  const site = exactSite(where.url);
  if (!site)
    // A page with no address yet has no site to ask about.
    return where.url && where.url !== "about:blank"
      ? Result.fail(new NoSite())
      : Result.succeed({ kind: "nothing" });
  const verdict = consentFor(
    agents.access(agent.id),
    {
      answer: answers.get(where.profile, site, "agents"),
      forTask: answers.forTask(agent.id, where.profile, site),
    },
    entry === "tool" && agents.matterAsks(agent.id),
  );
  if (verdict === "denied") return Result.fail(new SiteDenied({ site: siteName(site) }));
  if (verdict === "go") return Result.succeed({ kind: "nothing" });
  return Result.succeed({ kind: verdict === "ask-each" ? "each" : "site", site });
}

/** What `agent` needs to change the page, as things stand: the page must be
 * free or its own to drive. */
export function needsOf(
  where: { readonly profile: string; readonly url: string; readonly driver: PageRecord["driver"] },
  agent: WebAgent,
  answers: Answers,
  agents: AgentsNow,
): Result.Result<Needs, Refusal> {
  if (agents.gone(agent.id)) return Result.fail(new AgentGone());
  const may = agentMay(where.driver, agent.id);
  if (may === "person-drives") return Result.fail(new PersonDriving());
  if (may === "another-drives") return Result.fail(new AnotherAgentDrives());
  return siteNeeds(where, agent, answers, agents, "tool");
}

/** Where a change by `agent` is asked about: the address it goes to, else the
 * one that failed to load, whose error the page shows and a reload asks for
 * again, else the page's. */
export const whereOf = (record: PageRecord, intent: { readonly to?: string }) => ({
  profile: record.profile.id,
  url: intent.to ?? record.facts.failed?.url ?? record.facts.url,
  driver: record.driver,
});

/** What `agent`'s change needs of the page as `record` has it: as
 * `needsOf` says, and for a change asked each time, the person's yes to it
 * alone, unless the site is refused. */
export function changeNeeds(
  record: PageRecord,
  agent: WebAgent,
  intent: Pick<Change, "to" | "each">,
  answers: Answers,
  agents: AgentsNow,
): Result.Result<Needs, Refusal> {
  const where = whereOf(record, intent);
  const needs = needsOf(where, agent, answers, agents);
  if (!intent.each || Result.isFailure(needs) || needs.success.kind === "each") return needs;
  if (needs.success.kind === "site")
    return Result.succeed({ kind: "each", site: needs.success.site });
  // A page with no site gets nothing asked each time: there is no site to name.
  const site = exactSite(where.url);
  return site ? Result.succeed({ kind: "each", site }) : Result.fail(new NoSite());
}

/**
 * The page after `agent` takes it for a change, decided again from the page
 * as it is at this instant: its needs must be met (a site answered, or
 * `pass`, the person's yes for the page at the revision they saw), or the
 * change is refused. The page is held to the agent from here.
 */
export function agentTakes(
  record: PageRecord,
  agent: WebAgent,
  intent: Pick<Change, "to" | "each">,
  pass: Pass | undefined,
  answers: Answers,
  agents: AgentsNow,
): Result.Result<PageRecord, Refusal | PageChanged> {
  const needs = changeNeeds(record, agent, intent, answers, agents);
  if (Result.isFailure(needs)) return Result.fail(needs.failure);
  const met =
    needs.success.kind === "nothing" ||
    (needs.success.kind === "each" &&
      pass !== undefined &&
      pass.revision === record.core?.revision);
  // What the person answered moved on before it could be used.
  if (!met) return Result.fail(new PageChanged());
  return Result.succeed({
    ...record,
    holder: { kind: "agent", agent },
    // One that drives already goes on driving: who drives hasn't changed.
    driver:
      agentMay(record.driver, agent.id) === "drives" ? record.driver : { kind: "agent", agent },
  });
}

/**
 * Whether the agent's change, taken before, still goes as its stage starts:
 * taking the page again, as things stand now, must be allowed and must change
 * nothing. A page freed or held to another since the take isn't its own any
 * more, though the agent could take it anew, and a mode that now asks, or a
 * site since blocked, refuses it as it would the take.
 */
export function agentGoesOn(
  record: PageRecord,
  agent: WebAgent,
  intent: Pick<Change, "to" | "each">,
  pass: Pass | undefined,
  answers: Answers,
  agents: AgentsNow,
): Result.Result<void, Refusal | PageChanged> {
  const again = agentTakes(record, agent, intent, pass, answers, agents);
  if (Result.isFailure(again)) return Result.fail(again.failure);
  const own =
    again.success.driver === record.driver &&
    record.holder.kind === "agent" &&
    record.holder.agent.id === agent.id;
  return own ? Result.void : Result.fail(new PageChanged());
}

/** Why an agent's stage on the page was ended. */
export const agentEnded = (
  record: PageRecord,
  agent: WebAgent,
  agents: AgentsNow,
): AgentGone | PersonDriving | PageChanged =>
  agents.gone(agent.id)
    ? new AgentGone()
    : record.driver.kind === "person"
      ? new PersonDriving()
      : new PageChanged();

/**
 * The page after the person or Browser takes it for a change: the person's
 * press takes it from an agent, which waits for Resume; Browser's window
 * acting on its own is refused on a page an agent drives. The page is held to
 * the person (or to the quark Browser acts for) from here.
 */
export function ownTakes(
  record: PageRecord,
  actor: OwnActor,
  what: string,
): Result.Result<PageRecord, AgentDrives> {
  const holder: WebHolder = actor.kind === "quark" ? { kind: "quark" } : { kind: "person" };
  if (record.driver.kind !== "agent") return Result.succeed({ ...record, holder });
  if (actor.kind !== "person")
    return Result.fail(new AgentDrives({ agent: sentence(record.driver.agent.name) }));
  return Result.succeed({
    ...record,
    holder,
    driver: driverAfter(record.driver, { take: { kind: "press", what } }),
  });
}

/** Whether the person's or Browser's change, taken before, may still go: no
 * agent took the page meanwhile. */
export const ownGoesOn = (record: PageRecord): Result.Result<void, PageChanged> =>
  record.driver.kind === "agent" ? Result.fail(new PageChanged()) : Result.void;
