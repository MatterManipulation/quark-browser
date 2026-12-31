// Browser's agent tools reading: an open and its first glance, reads that
// wait for a page on its way for as long as their call goes on, status, and
// snapshots and logs, with refs and cursors that name only the page read.
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { BUDGET, OUT_OF_VIEW } from "../src/reading.js";
import { browserRig } from "./browser-rig.js";
import { BUTTON } from "./core.js";
import { agent, codeOf, through } from "./rig.js";
import { handleIn, open } from "./tools-rig.js";

const own = agent("own");
/** Another agent that works on its own. */
const other = agent("own", "agent-two");

/** The page logs `text`; an error says where in its script. */
const consoleSaid = (type: string, text: string) => ({
  type,
  args: [{ value: text }],
  ...(type === "error"
    ? { stackTrace: { callFrames: [{ url: "https://a.test/app.js?v=2", lineNumber: 9 }] } }
    : {}),
});
const requested = (id: string, url: string, status: number) => [
  {
    method: "Network.requestWillBeSent",
    params: { requestId: id, request: { method: "GET", url }, type: "Fetch" },
  },
  {
    method: "Network.responseReceived",
    params: { requestId: id, type: "Fetch", response: { url, status } },
  },
];

it.effect(
  "an agent's open makes its page for it, and answers its tab and a first glance with short refs",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const work = yield* r.browser.addProfile("Work");
      const fallback = (yield* r.browser.defaultProfile).id;
      const { tab, text } = yield* open(r, own);
      expect(text).toBe(
        [
          `Opened tab ${tab}: a.test · https://a.test/ (snapshot s1)`,
          "# a.test",
          'e1 button "Sign in"',
          "[Elsewhere](e2)",
          OUT_OF_VIEW,
          'e3 textbox "Email"',
        ].join("\n"),
      );
      const opened = yield* r.browser.tab(tab);
      expect(opened.owner).toEqual({
        kind: "agent",
        agent: { id: "agent-one", name: "Matter's agent" },
      });
      expect(opened.driver).toEqual({
        kind: "agent",
        agent: { id: "agent-one", name: "Matter's agent" },
      });
      expect(r.asked).toEqual([]);
      expect(yield* r.calling(own, r.tools.status({}))).toBe(
        `${tab} · you drive · a.test · https://a.test/ · yours\nProfiles: Default ${fallback}, Work ${work}.`,
      );
      expect((yield* r.calling(other, r.tools.status({}))).split("\n")[0]).toBe(
        `${tab} · Matter's agent drives · a.test · https://a.test/`,
      );
    }),
);

it.effect(
  "an agent's read of a tab whose page is on its way waits for that page: never 'empty', never its blank start",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      // No window draws the page yet: it stays blank, on its way.
      r.core.knobs.drawn = false;
      const opening = yield* Effect.forkChild(
        r.calling(own, r.tools.open({ url: "https://a.test/" })),
      );
      const tab = (yield* r.view((view) => view.tabs.length === 1))?.tabs[0]?.id as string;
      const handle = yield* handleIn(r, tab);
      const reading = yield* Effect.forkChild(r.calling(own, r.tools.snapshot({ tab })));
      yield* r.settled(tab);
      expect((yield* r.browser.tab(tab)).url).toBe("https://a.test/");
      expect(reading.pollUnsafe()).toBeUndefined();
      r.core.draw(handle);
      expect(yield* through(Fiber.join(reading))).toContain('button "Sign in"');
      expect(yield* through(Fiber.join(opening))).toContain(`Opened tab ${tab}`);
    }),
);

it.effect(
  "a page made again after its tab slept is waited for too: its blank start is never the tab's address",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, own);
      const handle = yield* handleIn(r, tab);
      // Matter ends its page: the tab sleeps, and its next read makes it again.
      r.core.knobs.drawn = false;
      r.core.emit({ type: "closed", handle, reason: "closed" });
      yield* r.until(tab, (each) => each.page.state === "asleep");
      const reading = yield* Effect.forkChild(r.calling(own, r.tools.snapshot({ tab })));
      const again = yield* handleIn(r, tab);
      expect(again).not.toBe(handle);
      yield* r.settled(tab);
      expect((yield* r.browser.tab(tab)).url).toBe("https://a.test/");
      expect(reading.pollUnsafe()).toBeUndefined();
      r.core.draw(again);
      expect(yield* through(Fiber.join(reading))).toContain('button "Sign in"');
    }),
);

it.effect("a read waiting on a page on its way ends with its call", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    r.core.knobs.drawn = false;
    const opening = yield* Effect.forkChild(
      r.calling(own, r.tools.open({ url: "https://a.test/" })),
    );
    const tab = (yield* r.view((view) => view.tabs.length === 1))?.tabs[0]?.id as string;
    const handle = yield* handleIn(r, tab);
    const reading = yield* Effect.forkChild(r.calling(own, r.tools.snapshot({ tab })));
    const logs = yield* Effect.forkChild(r.calling(own, r.tools.logs({ tab, kind: "console" })));
    yield* r.settled(tab);
    yield* Fiber.interrupt(reading);
    yield* Fiber.interrupt(logs);
    // They read nothing once the page came: the open's glance is the first read.
    r.core.draw(handle);
    expect(yield* through(Fiber.join(opening))).toMatch(/^Opened tab \w+: .*\(snapshot s1\)/);
  }),
);

it.effect("arrival waits for the page the tab asked for for as long as its caller allows", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    r.core.knobs.drawn = false;
    const id = yield* r.browser.open({
      url: "https://a.test/",
      profile: (yield* r.browser.defaultProfile).id,
      owner: { kind: "person" },
    });
    const waited = yield* Effect.forkChild(
      r.browser.arrived(id).pipe(Effect.timeoutOption("30 millis")),
    );
    yield* TestClock.adjust("30 millis");
    expect(Option.isNone(yield* Fiber.join(waited))).toBe(true);
    r.core.draw(yield* handleIn(r, id));
    expect((yield* r.browser.arrived(id)).url).toBe("https://a.test/");
  }),
);

it.effect(
  "an agent's read waits for a page on its way as long as its call goes on, with no wait of its own",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      r.core.knobs.drawn = false;
      const opening = yield* Effect.forkChild(
        r.calling(own, r.tools.open({ url: "https://a.test/" })),
      );
      const tab = (yield* r.view((view) => view.tabs.length === 1))?.tabs[0]?.id as string;
      const handle = yield* handleIn(r, tab);
      const reading = yield* Effect.forkChild(r.calling(own, r.tools.snapshot({ tab })));
      yield* TestClock.adjust("60 seconds");
      expect(reading.pollUnsafe()).toBeUndefined();
      expect(opening.pollUnsafe()).toBeUndefined();
      r.core.draw(handle);
      expect(yield* through(Fiber.join(reading))).toContain('button "Sign in"');
      expect(yield* through(Fiber.join(opening))).toContain(`Opened tab ${tab}`);
    }),
);

it.effect("an agent's open stopped while its card waits leaves no tab behind", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const decides = agent("decides");
    const opening = yield* Effect.forkChild(
      r.calling(decides, r.tools.open({ url: "https://a.test/" })),
    );
    const card = yield* r.card;
    expect(yield* r.browser.tabs).toHaveLength(1);
    yield* Fiber.interrupt(opening);
    expect(card.closed).toBe(true);
    expect(yield* r.browser.tabs).toEqual([]);
    expect(r.core.pages.size).toBe(0);
  }),
);

it.effect(
  "a read waiting on another call's open ends with its own call, and the open goes on",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const decides = agent("decides");
      const opening = yield* Effect.forkChild(
        r.calling(decides, r.tools.open({ url: "https://a.test/" })),
      );
      const card = yield* r.card;
      const tab = (yield* r.browser.tabs)[0]?.id as string;
      const reading = yield* Effect.forkChild(r.calling(decides, r.tools.snapshot({ tab })));
      yield* Fiber.interrupt(reading);
      // The open's card stays up for the person to answer.
      expect(card.closed).toBe(false);
      yield* r.answer(card, "confirmed");
      expect(yield* through(Fiber.join(opening))).toContain(`Opened tab ${tab}`);
    }),
);

it.effect("a tab waiting on the person's card says so in status, rather than loading", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const decides = agent("decides");
    const opening = yield* Effect.forkChild(
      r.calling(decides, r.tools.open({ url: "https://a.test/" })),
    );
    const card = yield* r.card;
    const tab = (yield* r.browser.tabs)[0]?.id as string;
    expect((yield* r.calling(decides, r.tools.status({}))).split("\n")[0]).toBe(
      `${tab} · free · a.test · https://a.test/ · yours · waiting for the person's answer`,
    );
    yield* r.answer(card, "confirmed");
    yield* through(Fiber.join(opening));
    expect((yield* r.calling(decides, r.tools.status({}))).split("\n")[0]).toBe(
      `${tab} · you drive · a.test · https://a.test/ · yours`,
    );
  }),
);

it.effect(
  "snapshot reads on by cursor, by ref, as text, whole, or as the changes since an earlier one",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, own);
      const handle = yield* handleIn(r, tab);
      r.core.emit({
        type: "cdp",
        handle,
        method: "Runtime.consoleAPICalled",
        params: consoleSaid("error", "Uncaught TypeError"),
      });
      for (const said of requested("q1", "https://api.test/items", 500))
        r.core.emit({ type: "cdp", handle, ...said });
      yield* r.settled(tab);
      const snapshot = (input: Omit<Parameters<typeof r.tools.snapshot>[0], "tab">) =>
        r.calling(own, r.tools.snapshot({ tab, ...input }));
      const first = yield* snapshot({});
      expect(first.split("\n")[0]).toBe("a.test · https://a.test/ (snapshot s2)");
      expect(first).toContain("1 console error, 1 failed request: read them with logs.");
      // Its words: the stand-in's page has a heading and no prose, and no refs.
      const words = yield* snapshot({ of: "text" });
      expect(words.split("\n")[1]).toBe("# a.test");
      expect(words).not.toMatch(/\be\d+\b/);
      expect(yield* snapshot({ of: "e1" })).toContain('e1 button "Sign in"');
      expect(yield* snapshot({ of: "full" })).toContain('textbox "Email"');
      yield* through(r.calling(own, r.tools.act({ tab, action: "click", ref: "e1" })));
      const since = yield* snapshot({ of: "s2" });
      expect(since).toContain("changes since s2");
      expect(since).toContain('~ e1 button "Sign out"');
      // Another agent reads it as it is, and is told whose it is.
      const read = yield* r.calling(other, r.tools.snapshot({ tab }));
      expect(read).toContain("Matter's agent drives this tab: read it, act in a tab of your own.");
    }),
);

it.effect("logs are a summary, bad news first, with a cursor that reads only what came after", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const { tab } = yield* open(r, own);
    const handle = yield* handleIn(r, tab);
    for (const params of [consoleSaid("log", "Ready"), consoleSaid("error", "Uncaught TypeError")])
      r.core.emit({ type: "cdp", handle, method: "Runtime.consoleAPICalled", params });
    for (const said of [
      ...requested("q1", "https://api.test/items", 500),
      ...requested("q2", "https://api.test/me", 200),
    ])
      r.core.emit({ type: "cdp", handle, ...said });
    yield* r.settled(tab);
    expect(yield* r.calling(own, r.tools.logs({ tab, kind: "console" }))).toBe(
      [
        "1 info, 1 error.",
        "[error] Uncaught TypeError (https://a.test/app.js:10)",
        "[info] Ready",
        "Cursor 2: logs with after: 2 reads only what comes next.",
      ].join("\n"),
    );
    expect(yield* r.calling(own, r.tools.logs({ tab, kind: "console", after: 2 }))).toBe(
      "Nothing new.",
    );
    expect(
      (yield* r.calling(own, r.tools.logs({ tab, kind: "network" }))).split("\n").slice(0, 2),
    ).toEqual(["1 5xx, 1 2xx.", "GET https://api.test/items 500 (Fetch)"]);
  }),
);

it.effect("status pages a long list of tabs within its budget, and cursor reads on", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const profile = (yield* r.browser.defaultProfile).id;
    for (let n = 0; n < 60; n++)
      yield* r.browser.open({
        url: `https://site${n}.test/${"long-path/".repeat(40)}`,
        profile,
        owner: { kind: "person" },
      });
    const ids = new Set<string>();
    let cursor = 0;
    for (let pages = 0; pages < 20; pages++) {
      const page = yield* r.calling(own, r.tools.status({ cursor }));
      expect(page.length).toBeLessThanOrEqual(BUDGET.page);
      for (const id of page.match(/^b[a-f0-9]+(?= ·)/gm) ?? []) ids.add(id);
      const next = /cursor: (\d+)/.exec(page)?.[1];
      if (next === undefined) break;
      cursor = Number(next);
    }
    expect(ids.size).toBe(60);
  }),
);

it.effect(
  "a noisy page's logs stay at twelve lines, however many are errors, each a bounded length",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, own);
      const handle = yield* handleIn(r, tab);
      for (let n = 0; n < 37; n++)
        r.core.emit({
          type: "cdp",
          handle,
          method: "Runtime.consoleAPICalled",
          params: consoleSaid(n % 2 ? "error" : "log", `Message ${n} ${"x".repeat(2_000)}`),
        });
      yield* r.settled(tab);
      const lines = (yield* r.calling(own, r.tools.logs({ tab, kind: "console" }))).split("\n");
      // The counts, twelve entries, all of them errors here, and the cursor.
      expect(lines).toHaveLength(14);
      expect(lines.slice(1, 13).every((line) => line.startsWith("[error]"))).toBe(true);
      expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(500);
    }),
);

it.effect(
  "a page Matter makes anew gets new refs and snapshot ids, and the old ones name nothing",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, own);
      // Matter closes the page; it is made again when read.
      r.core.emit({ type: "closed", handle: yield* handleIn(r, tab), reason: "closed" });
      yield* r.until(tab, (each) => each.page.state === "asleep");
      const again = yield* through(r.calling(own, r.tools.snapshot({ tab })));
      expect(again).toContain('e4 button "Sign in"');
      expect(again).toContain("(snapshot s2)");
      expect(yield* codeOf(r.calling(own, r.tools.act({ tab, action: "click", ref: "e1" })))).toBe(
        "REF_UNKNOWN",
      );
      expect(yield* codeOf(r.calling(own, r.tools.snapshot({ tab, of: "s1" })))).toBe(
        "SNAPSHOT_GONE",
      );
      // Another tab's page starts no numbering of its own either.
      const { tab: next } = yield* open(r, own, "https://b.test/");
      const read = yield* r.calling(own, r.tools.snapshot({ tab: next }));
      expect(read).not.toMatch(/\be1 |\(snapshot s1\)/);
      expect(
        yield* codeOf(r.calling(own, r.tools.act({ tab: next, action: "click", ref: "e4" }))),
      ).toBe("REF_UNKNOWN");
      expect(r.core.inputs()).toEqual([]);
    }),
);

it.effect(
  "logs read without moving snapshots, and a snapshot counts only errors logs hasn't shown",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, own);
      const handle = yield* handleIn(r, tab);
      r.core.emit({
        type: "cdp",
        handle,
        method: "Runtime.consoleAPICalled",
        params: consoleSaid("error", "Uncaught TypeError"),
      });
      for (const said of requested("q1", "https://api.test/items", 500))
        r.core.emit({ type: "cdp", handle, ...said });
      yield* r.settled(tab);
      for (let n = 0; n < 6; n++) yield* r.calling(own, r.tools.logs({ tab, kind: "console" }));
      expect(yield* r.calling(own, r.tools.snapshot({ tab, of: "s1" }))).toContain(
        "Nothing changed.",
      );
      const after = yield* r.calling(own, r.tools.snapshot({ tab }));
      expect(after).toContain("1 failed request: read them with logs.");
      expect(after).not.toContain("console error");
    }),
);

it.effect("find that matches nothing says so plainly, not only the page's heading", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const { tab } = yield* open(r, own);
    const read = yield* r.calling(own, r.tools.snapshot({ tab, find: "zebra" }));
    expect(read.split("\n")[1]).toBe("Nothing on the page says “zebra”.");
  }),
);

it.effect(
  "a first view's cursor reads on in that view's order, though a scroll since put other rows in view first",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, own);
      const rows = Array.from({ length: 400 }, (_, at) => at + 1);
      // A long page of buttons, with these rows in view.
      let inView = (row: number) => row <= 20;
      r.core.knobs.instead = ({ method }) => {
        if (method === "Accessibility.getFullAXTree")
          return Effect.succeed({
            nodes: [
              {
                nodeId: "1",
                role: { value: "RootWebArea" },
                name: { value: "a.test" },
                childIds: rows.map((row) => `n${row}`),
              },
              ...rows.map((row) => ({
                nodeId: `n${row}`,
                parentId: "1",
                role: { value: "button" },
                name: { value: `Act ${row}` },
                backendDOMNodeId: 100 + row,
              })),
            ],
          });
        if (method === "DOMSnapshot.captureSnapshot")
          return Effect.succeed({
            documents: [
              {
                nodes: { backendNodeId: rows.map((row) => 100 + row) },
                layout: {
                  nodeIndex: rows.map((_, at) => at),
                  styles: rows.map(() => [0]),
                  bounds: rows.map((row) => [10, inView(row) ? 20 + row : 5_000 + row, 80, 1]),
                },
              },
            ],
            strings: ["1"],
          });
        return undefined;
      };
      const first = yield* r.calling(own, r.tools.snapshot({ tab }));
      const cursor = Number(/cursor: (\d+)/.exec(first)?.[1]);
      const lastShown = Number([...first.matchAll(/"Act (\d+)"/g)].at(-1)?.[1]);
      expect(lastShown).toBeLessThan(400);
      // Scrolled to the end since: the last rows are in view now.
      inView = (row) => row > 380;
      const more = yield* r.calling(own, r.tools.snapshot({ tab, cursor }));
      expect(more.split("\n")[1]).toMatch(new RegExp(`button "Act ${lastShown + 1}"$`));
    }),
);

it.effect("cursor reads on in a fresh read of the page, headed with what Matter read", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const { tab } = yield* open(r, own);
    const handle = yield* handleIn(r, tab);
    yield* r.calling(own, r.tools.snapshot({ tab }));
    // The page went elsewhere: a cursor reads where it is now, never the old outline.
    r.core.wander(handle, "https://a.test/next");
    yield* r.until(tab, (each) => each.url === "https://a.test/next");
    r.core.page(handle).clicked.push(BUTTON);
    const more = yield* through(r.calling(own, r.tools.snapshot({ tab, cursor: 1 })));
    expect(more.split("\n")[0]).toBe("a.test · https://a.test/next (snapshot s3)");
    expect(more).toContain('button "Sign out"');
  }),
);

it.effect(
  "a page too large to read never has its tree asked for, which would cut Matter off from every page: each read says so, and an action that what changed can't be told",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, own);
      yield* r.calling(own, r.tools.snapshot({ tab }));
      r.core.sent.length = 0;
      r.core.knobs.instead = ({ method, params }) =>
        method === "Runtime.evaluate" && String(params.expression).includes("createTreeWalker")
          ? Effect.succeed({ result: { value: true } })
          : undefined;
      const said = "This page is too large to read here.";
      for (const input of [{ tab }, { tab, find: "zebra" }, { tab, of: "text" }, { tab, of: "s1" }])
        expect((yield* r.calling(own, r.tools.snapshot(input))).split("\n")[1]).toContain(said);
      const acted = yield* through(
        r.calling(own, r.tools.act({ tab, action: "click", ref: "e1" })),
      );
      expect(acted).toContain(`What changed can't be told. ${said}`);
      // What it held before isn't said to be gone, nor this as words of the page.
      expect(acted).not.toContain("\n- ");
      expect(r.core.sent.map((each) => each.method)).not.toContain("Accessibility.getFullAXTree");
      // Small again, it is read again.
      r.core.knobs.instead = () => undefined;
      const again = yield* r.calling(own, r.tools.snapshot({ tab, of: "s3" }));
      expect(again).toContain("+ e1 button");
      expect(again).not.toContain("too large");
    }),
);
