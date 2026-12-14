// What Matter applies as a page acts on its own, where it decides at once
// and can't wait for Browser: where the page may go by itself, what its
// popups do and what it may use, from whom its document is held to and the
// person's answers. Past Matter's limits a directive closes, never opens.
import { WEB_LIMITS, type WebDirectives } from "@matter/sdk";
import { exactSite } from "../addresses.js";
import type { Answers } from "../grants.js";
import { shortcutKeys } from "../shortcuts.js";
import type { AgentsNow } from "./agents.js";
import type { PageRecord } from "./surface.js";

type Navigation = NonNullable<WebDirectives["navigation"]>;

/** Where a page held to an agent may go by itself: nowhere once the agent
 * is gone; anywhere the person didn't deny for one that works on its own;
 * else where it is, and, for one that decides when to ask, where the person
 * allowed, always or for its task. */
function agentNavigation(
  record: PageRecord,
  agent: string,
  answers: Answers,
  agents: AgentsNow,
): Navigation {
  if (agents.gone(agent)) return { kind: "sites", sites: [] };
  const profile = record.profile.id;
  const about = answers.list(profile).filter((each) => each.kind === "agents");
  const denied = about.filter((each) => !each.allowed).map((each) => each.site);
  const current = exactSite(record.facts.url);
  const access = agents.access(agent);
  // Anywhere but sites the person denied, stopped before their request.
  if (access === "own" && denied.length <= WEB_LIMITS.sites) return { kind: "any", except: denied };
  // More denials than Matter takes: where it is only, never open.
  if (access === "own")
    return { kind: "sites", sites: current && !denied.includes(current) ? [current] : [] };
  const allowed = new Set<string>();
  if (current) allowed.add(current);
  if (access === "decides") {
    for (const site of answers.taskSites(agent, profile)) allowed.add(site);
    for (const each of about) if (each.allowed) allowed.add(each.site);
  }
  for (const site of denied) allowed.delete(site);
  // Where it is and its task's sites come first: past what Matter takes, the rest are asked about.
  return { kind: "sites", sites: [...allowed].slice(0, WEB_LIMITS.sites) };
}

export function directivesOf(
  record: PageRecord,
  answers: Answers,
  agents: AgentsNow,
): WebDirectives {
  const holder = record.holder;
  return {
    navigation:
      holder.kind === "agent"
        ? agentNavigation(record, holder.agent.id, answers, agents)
        : { kind: "any" },
    // A page's popups are real windows, whoever holds it, as a browser's
    // are: they keep their opener for a sign-in to report back to, and come
    // to the front. Only the person can use one: an agent is told to ask them.
    popups: "window",
    // Browser's shortcuts are Browser's, whatever page has focus.
    shortcuts: shortcutKeys(process.platform),
    // Past what Matter takes, a page asks and is answered from the person's answers.
    permissions: answers
      .list(record.profile.id)
      .flatMap((each) =>
        each.kind !== "agents" && each.allowed ? [{ site: each.site, permission: each.kind }] : [],
      )
      .slice(0, WEB_LIMITS.sites),
  };
}

/** What a page falls back to when Matter refuses its directives: none of the
 * person's permits rather than older ones, and an agent's page goes nowhere
 * by itself. */
export const closedDirectives = (record: PageRecord, directives: WebDirectives): WebDirectives => ({
  ...directives,
  permissions: [],
  ...(record.holder.kind === "agent" ? { navigation: { kind: "sites", sites: [] } } : {}),
});

/** Whether two directive sets ask Matter for the exact same policy. */
export const sameDirectives = (a: WebDirectives, b: WebDirectives): boolean =>
  JSON.stringify(a) === JSON.stringify(b);
