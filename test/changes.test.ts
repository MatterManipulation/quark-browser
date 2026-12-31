// What windows are sent as Browser's view changes: the view after, and only
// what differs from the one before.
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { test } from "vitest";
import { merge } from "../src/changes.js";
import type { BrowserView, TabView } from "../src/view.js";
import { browserRig } from "./browser-rig.js";
import { agent, through } from "./rig.js";

/** `value`, which throws at whoever writes to it from now on. */
function frozen<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(frozen);
  }
  return value;
}

/** What a draft of `was` holds once merged, neither view written to. */
const merged = <T extends object>(was: T, now: T) => {
  const draft = structuredClone(was);
  merge(draft, frozen(was), frozen(now));
  return draft;
};

const tab = (id: string, more: Partial<TabView> = {}): TabView => ({
  id,
  profile: "p",
  url: `https://${id}.test/`,
  title: id,
  owner: { kind: "person" },
  driver: { kind: "free" },
  visit: 1,
  state: { state: "ready" },
  back: false,
  forward: false,
  zoom: 1,
  log: [],
  notes: [],
  ...more,
});
const view = (tabs: TabView[]): BrowserView => ({
  ready: true,
  started: "s",
  profiles: [{ id: "p", name: "Default", default: true }],
  tabs,
  downloads: [],
  choices: {},
  grants: 0,
  windows: 1,
  agents: [],
});

test("any view becomes any next one, and neither is written to", () => {
  let seed = 7;
  const below = (n: number) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % n;
  };
  const note = () => ({
    id: `n${below(9)}`,
    n: below(9),
    comment: `c${below(9)}`,
    area: { x: below(9), y: 0, width: 1, height: 1 },
    visit: 1,
    image: false,
  });
  const once = <T extends { id: string }>(items: readonly T[]) => [
    ...new Map(items.map((item) => [item.id, item])).values(),
  ];
  const tabChanges: ((each: TabView) => Partial<TabView>)[] = [
    () => ({ title: `t${below(99)}` }),
    // At its cap a log drops its oldest line, and two lines can be the same.
    ({ log }) => ({ log: [...log, { at: below(3), text: `l${below(3)}` }].slice(-5) }),
    () => ({ driver: { kind: "agent", agent: { id: `a${below(3)}`, name: "A" } } }),
    () => ({ driver: { kind: "person", by: { kind: "button" } } }),
    () => ({ state: { state: "failed", problem: { message: "No.", guidance: "Try again." } } }),
    () => ({ state: { state: "loading" } }),
    ({ notes }) => ({ notes: once([...notes, note()]) }),
    () => ({ notes: [] }),
    // A field that goes, whether left out or undefined.
    () => ({ pointer: below(2) ? { x: below(9), y: 1, at: 1 } : undefined }) as Partial<TabView>,
  ];
  const listChanges: ((tabs: TabView[], at: number) => TabView[])[] = [
    (tabs) => [...tabs, tab(`end${below(1e9)}`)],
    (tabs, at) => tabs.toSpliced(at, 0, tab(`mid${below(1e9)}`)),
    (tabs, at) => tabs.toSpliced(at, 1),
    (tabs, at) => [...tabs.slice(at), ...tabs.slice(0, at)],
    (tabs) => tabs.toReversed(),
    (tabs) => tabs.slice(-6),
  ];
  const next = (was: BrowserView): BrowserView => {
    const at = below(Math.max(1, was.tabs.length));
    const change = tabChanges[below(tabChanges.length)] as (typeof tabChanges)[number];
    const list = listChanges[below(listChanges.length)] as (typeof listChanges)[number];
    const tabs = was.tabs.map((each, index) =>
      index === at || !below(6) ? { ...each, ...change(each) } : each,
    );
    const { menu: _, ...rest } = was;
    return {
      ...rest,
      tabs: below(2) ? tabs : list(tabs, at),
      grants: below(3),
      ...(below(2) ? { menu: { tab: "a", n: below(9), selection: "s" } } : {}),
    };
  };
  let was = view([tab("a"), tab("b"), tab("c")]);
  for (let step = 0; step < 3_000; step++) {
    const now = next(was);
    const draft = merged(was, now);
    expect(draft).toEqual(now);
    was = draft;
  }
});

test("an opened or closed tab leaves the others in the list as they were", () => {
  const was = view(["a", "b", "c"].map((id) => tab(id)));
  for (const ids of ["abcd", "adbc", "ac", "dbc", ""]) {
    const now = view([...ids].map((id) => tab(id)));
    const draft = structuredClone(was);
    const before = new Map(draft.tabs.map((each) => [each.id, each]));
    merge(draft, was, now);
    expect(draft).toEqual(now);
    for (const each of draft.tabs) if (each.id !== "d") expect(each).toBe(before.get(each.id));
  }
});

it.effect("an agent's step in its tab touches nothing else windows draw", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    yield* r.tab("https://b.test/");
    yield* r.tab("https://c.test/");
    const actor = agent("own");
    const said = yield* through(r.calling(actor, r.tools.open({ url: "https://a.test/" })));
    const id = /Opened tab (\S+):/.exec(said)?.[1] as string;
    const logged = (lines: number) =>
      r.view((each) => each.tabs.some((one) => one.id === id && one.log.length === lines));
    yield* logged(1);
    let steps = 0;
    r.knobs.publishing = (draft) => {
      steps++;
      // The view itself, its lists and every other tab: none can be put anew or written to.
      for (const each of draft.tabs) if (each.id !== id) frozen(each);
      for (const part of Object.values(draft)) if (part !== draft.tabs) frozen(part);
      Object.freeze(draft.tabs);
      Object.freeze(draft);
    };
    yield* through(r.calling(actor, r.tools.act({ tab: id, action: "press", key: "Enter" })));
    expect((yield* logged(2))?.tabs).toHaveLength(3);
    expect(steps).toBeGreaterThan(0);
  }),
);
