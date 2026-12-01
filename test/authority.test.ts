// Who may change a page, decided from the page as it is, the person's
// answers and the agents as they are now: pure, so each rule is read on a
// page record of its own.
import type { AgentAccess } from "@matter/sdk";
import * as Result from "effect/Result";
import { expect, test } from "vitest";
import { emptyMirror } from "../src/devtools/mirror.js";
import type { Answers } from "../src/grants.js";
import type { AgentsNow } from "../src/pages/agents.js";
import { agentGoesOn, agentTakes, needsOf, ownTakes } from "../src/pages/authority.js";
import type { WebAgent, WebDriver } from "../src/pages/model.js";
import type { PageRecord } from "../src/pages/surface.js";

const PROFILE = { id: "6f1c2a4e-1b7d-4c3a-9e2f-0a1b2c3d4e5f", kind: "persistent" as const };
const A = "https://a.test:443";
const ME: WebAgent = { id: "agent-one", name: "Matter's agent" };
const OTHER: WebAgent = { id: "agent-two", name: "Project planner" };

/** A page at a.test, as its record holds it, at revision r1. */
const page = (driver: WebDriver = { kind: "free" }, url = "https://a.test/"): PageRecord => ({
  handle: "h1",
  profile: PROFILE,
  core: {
    handle: "h1",
    profile: PROFILE,
    attached: true,
    shown: true,
    revision: "r1",
    zoom: 1,
    audible: false,
  },
  facts: { url, title: "", loading: false, canGoBack: false, canGoForward: false },
  mirror: emptyMirror,
  setup: { state: "ready" },
  driver,
  holder: { kind: "person" },
  asks: [],
  opens: [],
  starting: false,
  fit: 1,
});

/** The person's answers about agents in the profile, by site, and the sites
 * allowed for ME's task. */
const answers = (about: Record<string, boolean> = {}, task: string[] = []): Answers => ({
  get: (profile, site, kind) =>
    profile === PROFILE.id && kind === "agents" ? about[site] : undefined,
  forTask: (agent, profile, site) =>
    agent === ME.id && profile === PROFILE.id && task.includes(site),
  taskSites: (agent, profile) => (agent === ME.id && profile === PROFILE.id ? task : []),
  list: (profile) =>
    profile === PROFILE.id
      ? Object.entries(about).map(([site, allowed]) => ({
          profile,
          site,
          kind: "agents" as const,
          allowed,
        }))
      : [],
});

/** The agents as Matter last said: each one's mode, and those gone. */
const agents = (access: AgentAccess | undefined, gone: string[] = []): AgentsNow => ({
  access: (agent) => (agent === ME.id ? access : "own"),
  matterAsks: () => true,
  gone: (agent) => gone.includes(agent),
});

/** The code a refusal has, or what was decided. */
const decided = <A, E extends { readonly code: string }>(result: Result.Result<A, E>) =>
  Result.isFailure(result) ? result.failure.code : result.success;

test("an agent's change needs nothing, the person's yes to it, or their answer about the site, as its mode says", () => {
  const free = { profile: PROFILE.id, url: "https://a.test/x", driver: page().driver };
  expect(decided(needsOf(free, ME, answers(), agents("own")))).toEqual({ kind: "nothing" });
  expect(decided(needsOf(free, ME, answers(), agents("decides")))).toEqual({
    kind: "site",
    site: A,
  });
  expect(decided(needsOf(free, ME, answers(), agents("asks")))).toEqual({ kind: "nothing" });
  // One Browser never heard of asks before each change.
  expect(decided(needsOf(free, ME, answers(), agents(undefined)))).toEqual({
    kind: "each",
    site: A,
  });
  // Allowed always, or for its task: it goes on unasked.
  expect(decided(needsOf(free, ME, answers({ [A]: true }), agents("decides")))).toEqual({
    kind: "nothing",
  });
  expect(decided(needsOf(free, ME, answers({}, [A]), agents("decides")))).toEqual({
    kind: "nothing",
  });
  // A site the person denied is never changed, whatever the mode.
  expect(decided(needsOf(free, ME, answers({ [A]: false }), agents("own")))).toBe(
    "WEB_SITE_DENIED",
  );
  // A page with no address yet has no site to ask about; an address that isn't the web has none.
  expect(decided(needsOf({ ...free, url: "" }, ME, answers(), agents("asks")))).toEqual({
    kind: "nothing",
  });
  expect(
    decided(needsOf({ ...free, url: "data:text/plain,x" }, ME, answers(), agents("own"))),
  ).toBe("WEB_NO_SITE");
});

test("an agent changes only a free page or its own: the person's, another agent's, or one it can't any more is refused", () => {
  const at = (driver: WebDriver) => ({ profile: PROFILE.id, url: "https://a.test/", driver });
  const own = agents("own");
  expect(decided(needsOf(at({ kind: "agent", agent: ME }), ME, answers(), own))).toEqual({
    kind: "nothing",
  });
  expect(decided(needsOf(at({ kind: "person", from: ME }), ME, answers(), own))).toBe(
    "WEB_PERSON_DRIVING",
  );
  expect(decided(needsOf(at({ kind: "agent", agent: OTHER }), ME, answers(), own))).toBe(
    "WEB_NOT_YOURS",
  );
  expect(decided(needsOf(at({ kind: "free" }), ME, answers(), agents("own", [ME.id])))).toBe(
    "AGENT_GONE",
  );
});

test("an agent takes the page only as its needs are met at that instant: the person's yes holds for the revision they saw", () => {
  const free = page();
  const taken = agentTakes(free, ME, {}, undefined, answers(), agents("own"));
  expect(decided(taken)).toMatchObject({
    holder: { kind: "agent", agent: ME },
    driver: { kind: "agent", agent: ME },
  });
  // An upload always asks; its yes is good only for this revision.
  const asks = agents("asks");
  expect(
    decided(agentTakes(free, ME, { each: true }, { revision: "r1" }, answers(), asks)),
  ).toMatchObject({
    driver: { kind: "agent", agent: ME },
  });
  expect(decided(agentTakes(free, ME, { each: true }, { revision: "r0" }, answers(), asks))).toBe(
    "WEB_PAGE_CHANGED",
  );
  expect(decided(agentTakes(free, ME, { each: true }, undefined, answers(), asks))).toBe(
    "WEB_PAGE_CHANGED",
  );
  // A yes for one change never stands for the site: one that decides needs the site answered.
  expect(decided(agentTakes(free, ME, {}, { revision: "r1" }, answers(), agents("decides")))).toBe(
    "WEB_PAGE_CHANGED",
  );
  // Where a change goes is asked about, not where the page is.
  expect(
    decided(
      agentTakes(
        free,
        ME,
        { to: "https://b.test/" },
        undefined,
        answers({ "https://b.test:443": false }),
        agents("own"),
      ),
    ),
  ).toBe("WEB_SITE_DENIED");
  // One that drives goes on driving as it was.
  const mine = page({ kind: "agent", agent: { id: ME.id, name: "Earlier name" } });
  expect(decided(agentTakes(mine, ME, {}, undefined, answers(), agents("own")))).toMatchObject({
    driver: mine.driver,
  });
});

test("an agent's change taken before goes on only on a page still its own, as things stand now", () => {
  const mine: PageRecord = {
    ...page({ kind: "agent", agent: ME }),
    holder: { kind: "agent", agent: ME },
  };
  const again = (
    record: PageRecord,
    given: Answers = answers(),
    now: AgentsNow = agents("own"),
    pass?: { revision: string | undefined },
  ) => decided(agentGoesOn(record, ME, pass ? { each: true } : {}, pass, given, now));
  expect(again(mine)).toBeUndefined();
  expect(again({ ...mine, driver: { kind: "person", from: ME } })).toBe("WEB_PERSON_DRIVING");
  expect(again({ ...mine, driver: { kind: "agent", agent: OTHER } })).toBe("WEB_NOT_YOURS");
  expect(again(mine, answers(), agents("own", [ME.id]))).toBe("AGENT_GONE");
  // The person let it go since: free again, which the agent could take anew, isn't taken.
  expect(again({ ...mine, driver: { kind: "free" }, holder: { kind: "person" } })).toBe(
    "WEB_PAGE_CHANGED",
  );
  expect(again({ ...mine, holder: { kind: "person" } })).toBe("WEB_PAGE_CHANGED");
  // Asks before each change needs no Browser card; Decides when to ask still
  // needs site consent, and a block refuses.
  expect(again(mine, answers(), agents("asks"))).toBeUndefined();
  expect(again(mine, answers(), agents("decides"))).toBe("WEB_PAGE_CHANGED");
  expect(again(mine, answers({ [A]: false }))).toBe("WEB_SITE_DENIED");
  // The person's yes still holds for the page they saw, and for no other.
  expect(again(mine, answers(), agents("asks"), { revision: "r1" })).toBeUndefined();
  expect(again(mine, answers(), agents("asks"), { revision: "r0" })).toBe("WEB_PAGE_CHANGED");
});

test("the person's press takes an agent's page, saying what it was; Browser's window on its own changes nothing an agent drives", () => {
  const agentPage = page({ kind: "agent", agent: ME });
  expect(
    decided(ownTakes(agentPage, { kind: "person", press: true }, "reload the page")),
  ).toMatchObject({
    holder: { kind: "person" },
    driver: { kind: "person", from: ME, by: { kind: "press", what: "reload the page" } },
  });
  expect(decided(ownTakes(agentPage, { kind: "window" }, "reload the page"))).toBe(
    "WEB_AGENT_DRIVES",
  );
  expect(decided(ownTakes(agentPage, { kind: "quark" }, "go to a page"))).toBe("WEB_AGENT_DRIVES");
  // A page no agent drives is changed by any of them, and held to whom changed it.
  expect(decided(ownTakes(page(), { kind: "window" }, "zoom"))).toMatchObject({
    holder: { kind: "person" },
    driver: { kind: "free" },
  });
  expect(decided(ownTakes(page(), { kind: "quark" }, "go to a page"))).toMatchObject({
    holder: { kind: "quark" },
  });
});
