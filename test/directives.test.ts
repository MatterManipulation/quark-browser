// What Matter applies as a page acts on its own, where Browser can't decide
// in time: where the page may go by itself, its popups, its shortcuts and
// what it may use, from whom its document is held to and the person's answers.
import { WEB_LIMITS } from "@matter/sdk";
import { expect, test } from "vitest";
import { emptyMirror } from "../src/devtools/mirror.js";
import type { Answers } from "../src/grants.js";
import type { Grant } from "../src/model.js";
import type { AgentsNow } from "../src/pages/agents.js";
import { closedDirectives, directivesOf } from "../src/pages/directives.js";
import type { WebHolder } from "../src/pages/model.js";
import type { PageRecord } from "../src/pages/surface.js";

const PROFILE = { id: "6f1c2a4e-1b7d-4c3a-9e2f-0a1b2c3d4e5f", kind: "persistent" as const };
const AGENT = { id: "agent-one", name: "Matter's agent" };
const A = "https://a.test:443";
const B = "https://b.test:443";
const C = "https://c.test:443";

const page = (holder: WebHolder, url = "https://a.test/"): PageRecord => ({
  handle: "h1",
  profile: PROFILE,
  facts: { url, title: "", loading: false, canGoBack: false, canGoForward: false },
  mirror: emptyMirror,
  setup: { state: "ready" },
  driver: holder.kind === "agent" ? { kind: "agent", agent: holder.agent } : { kind: "free" },
  holder,
  asks: [],
  opens: [],
  starting: false,
  fit: 1,
});
const agentPage = (url?: string) => page({ kind: "agent", agent: AGENT }, url);

/** The person's answers in the profile, and the sites the agent was allowed for its task. */
const answers = (grants: Omit<Grant, "profile">[], task: string[] = []): Answers => ({
  get: (_profile, site, kind) =>
    grants.find((each) => each.site === site && each.kind === kind)?.allowed,
  forTask: (_agent, _profile, site) => task.includes(site),
  taskSites: () => task,
  list: (profile) => (profile === PROFILE.id ? grants.map((each) => ({ ...each, profile })) : []),
});
const agents = (access: "own" | "decides" | "asks", gone = false): AgentsNow => ({
  access: () => access,
  matterAsks: () => true,
  gone: () => gone,
});

test("a page the person holds goes anywhere by itself, its popups are windows, Browser's shortcuts are Browser's, and it uses what the person allowed", () => {
  const said = directivesOf(
    page({ kind: "person" }),
    answers([
      { site: A, kind: "camera", allowed: true },
      { site: B, kind: "microphone", allowed: false },
      { site: B, kind: "agents", allowed: true },
    ]),
    agents("own"),
  );
  expect(said.navigation).toEqual({ kind: "any" });
  expect(said.popups).toBe("window");
  expect(said.shortcuts?.length).toBeGreaterThan(0);
  // Only what it may use, and never agents' answers, which aren't a page's to use.
  expect(said.permissions).toEqual([{ site: A, permission: "camera" }]);
});

test("an agent's page goes by itself only where the agent may work unasked: anywhere not denied, where the person allowed, or where it is", () => {
  const given = answers(
    [
      { site: B, kind: "agents", allowed: true },
      { site: C, kind: "agents", allowed: false },
    ],
    ["https://d.test:443"],
  );
  // On its own: anywhere but what the person denied.
  expect(directivesOf(agentPage(), given, agents("own")).navigation).toEqual({
    kind: "any",
    except: [C],
  });
  // Deciding when to ask: where it is, its task's sites and those always allowed.
  expect(directivesOf(agentPage(), given, agents("decides")).navigation).toEqual({
    kind: "sites",
    sites: [A, "https://d.test:443", B],
  });
  // Asking before each change: where it is only.
  expect(directivesOf(agentPage(), given, agents("asks")).navigation).toEqual({
    kind: "sites",
    sites: [A],
  });
  // Where it is, when the person denied it there: nowhere.
  expect(directivesOf(agentPage("https://c.test/"), given, agents("asks")).navigation).toEqual({
    kind: "sites",
    sites: [],
  });
  // Once the agent is gone, nowhere at all.
  expect(directivesOf(agentPage(), given, agents("own", true)).navigation).toEqual({
    kind: "sites",
    sites: [],
  });
});

test("past what Matter takes, a directive closes: more denials than it holds keep an agent's page where it is", () => {
  const denials = Array.from({ length: WEB_LIMITS.sites + 1 }, (_, n) => ({
    site: `https://d${n}.test:443`,
    kind: "agents" as const,
    allowed: false,
  }));
  expect(directivesOf(agentPage(), answers(denials), agents("own")).navigation).toEqual({
    kind: "sites",
    sites: [A],
  });
  const allowed = Array.from({ length: WEB_LIMITS.sites + 5 }, (_, n) => ({
    site: `https://p${n}.test:443`,
    kind: "camera" as const,
    allowed: true,
  }));
  expect(
    directivesOf(page({ kind: "person" }), answers(allowed), agents("own")).permissions,
  ).toHaveLength(WEB_LIMITS.sites);
  // Refused by Matter: none of the person's permits, and an agent's page goes nowhere.
  const refused = closedDirectives(
    agentPage(),
    directivesOf(agentPage(), answers(allowed), agents("own")),
  );
  expect(refused).toMatchObject({ permissions: [], navigation: { kind: "sites", sites: [] } });
  expect(
    closedDirectives(page({ kind: "person" }), { navigation: { kind: "any" } }).navigation,
  ).toEqual({ kind: "any" });
});
