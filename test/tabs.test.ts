// Browser's tabs over its real pages and a stand-in web core: what a tab
// shows and keeps, a new tab, restored tabs, a page's new tab, an agent at
// work in its tab and the window Browser asks for it, the person taking a
// tab and handing it back, and what is pressed in a page for the window.
import { expect, it } from "@effect/vitest";
import { type CallAgent, WebFailed } from "@matter/sdk";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { FULLSCREEN_EXIT, FULLSCREEN_OFF, FULLSCREEN_ON } from "../src/devtools/guards.js";
import type { SavedTab } from "../src/model.js";
import type { AgentActor } from "../src/pages/model.js";
import { PAGES_AWAKE } from "../src/tabs/life.js";
import { handleOf, pageOf } from "../src/tabs/state.js";
import { LEFT_MS } from "../src/tabs/windows.js";
import { type BrowserRig, browserRig, browserRigWith } from "./browser-rig.js";
import { DEFAULT_ID, other } from "./identities.js";
import { agent, codeOf, through } from "./rig.js";

/** The person's own press in Browser's window. */
const PERSON = { kind: "person", press: true } as const;
const PERSONS = { kind: "person" } as const;

const handle = (r: BrowserRig, id: string) =>
  r.browser.need(id).pipe(Effect.map((tab) => handleOf(tab) as string));
/** An agent's open of a tab of its own, through its tool: the tab's id. */
const opens = (r: BrowserRig, actor: AgentActor, url = "https://a.test/") =>
  Effect.gen(function* () {
    const said = yield* through(r.calling(actor, r.tools.open({ url })));
    return /Opened tab (\S+):/.exec(said)?.[1] as string;
  });
/** A ref the agent was given for `label` in what it read. */
const refOf = (said: string, label: string) =>
  new RegExp(`(e\\d+) ${label.replace(/[()[\]]/g, "\\$&")}`).exec(said)?.[1] as string;

it.effect("a tab shows its page as Matter reports it, and its visits are kept in its profile", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const profile = (yield* r.browser.defaultProfile).id;
    const id = yield* r.tab("https://example.com/");
    expect([...r.core.pages.values()].map((page) => page.state.profile)).toEqual([
      { id: profile, kind: "persistent" },
    ]);
    expect(yield* r.browser.tab(id)).toMatchObject({
      url: "https://example.com/",
      title: "example.com",
      state: { state: "ready" },
      back: false,
    });
    yield* r.settled(id);
    const now = yield* Clock.currentTimeMillis;
    // The first page is a visit too, though the tab asked for its address before Matter committed it.
    expect((yield* r.history.suggest(profile, "example", 5, now)).map((page) => page.url)).toEqual([
      "https://example.com/",
    ]);
    const visit = (yield* r.browser.tab(id)).visit;
    yield* r.browser.go(id, "https://example.com/docs", PERSON);
    yield* r.until(
      id,
      (tab) => tab.url === "https://example.com/docs" && pageOf(tab)?.loading === false,
    );
    yield* r.settled(id);
    // Each document is a visit of its own.
    expect(yield* r.browser.tab(id)).toMatchObject({
      url: "https://example.com/docs",
      back: true,
      visit: visit + 1,
    });
    expect((yield* r.history.suggest(profile, "docs", 5, now)).map((page) => page.url)).toEqual([
      "https://example.com/docs",
    ]);
    expect(
      yield* r.kept<{ tabs: SavedTab[] }>("tabs.json", (file) =>
        file.tabs.some((tab) => tab.url === "https://example.com/docs"),
      ),
    ).toEqual({
      tabs: [expect.objectContaining({ id, profile, url: "https://example.com/docs" })],
    });
  }),
);

it.effect(
  "a tab follows its page to another address in the same document, and its later title",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const profile = (yield* r.browser.defaultProfile).id;
      const id = yield* r.browser.open({ url: "https://a.test/inbox", profile, owner: PERSONS });
      yield* r.until(id, (tab) => pageOf(tab)?.loading === false);
      const { visit } = yield* r.browser.tab(id);
      const at = yield* handle(r, id);
      const page = r.core.page(at);
      const moveTo = (url: string) => {
        page.history = [...page.history, url];
        page.index = page.history.length - 1;
        r.core.emit({
          type: "cdp",
          handle: at,
          method: "Page.navigatedWithinDocument",
          params: {},
        });
      };
      // It moves at each step of a scroll: only where it rests is kept.
      moveTo("https://a.test/mail/0");
      moveTo("https://a.test/mail/1");
      yield* TestClock.adjust("250 millis");
      yield* r.until(id, (tab) => tab.url === "https://a.test/mail/1");
      // The same document: no visit of its own, so what is pinned on it stays.
      expect(yield* r.browser.tab(id)).toMatchObject({ back: true, visit });
      // The page names what it shows a moment after it moved.
      page.titles = { "https://a.test/mail/1": "Lunch on Friday" };
      yield* TestClock.adjust("1 second");
      yield* r.until(id, (tab) => tab.title === "Lunch on Friday");
      yield* r.settled(id);
      const kept = (yield* r.history.list(profile, "")).pages;
      expect(kept.map(({ url, title }) => ({ url, title }))).toEqual([
        { url: "https://a.test/mail/1", title: "Lunch on Friday" },
        { url: "https://a.test/inbox", title: "a.test" },
      ]);
    }),
);

it.effect("a new tab is Browser's start, with no page until the person goes somewhere", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const profile = (yield* r.browser.defaultProfile).id;
    const id = yield* r.browser.open({ url: "about:blank", profile, owner: PERSONS });
    expect(yield* r.browser.tab(id)).toMatchObject({
      url: "about:blank",
      state: { state: "asleep" },
    });
    expect(r.core.pages.size).toBe(0);
    expect(yield* r.kept("tabs.json")).toEqual({ tabs: [] });
    // A page that never comes: kept as soon as it has an address, whether or not its page answers.
    yield* r.browser.go(id, "https://a.test/never", PERSON);
    expect(
      yield* r.kept<{ tabs: SavedTab[] }>("tabs.json", (file) => file.tabs.length > 0),
    ).toEqual({ tabs: [expect.objectContaining({ id, url: "https://a.test/never" })] });
    expect((yield* r.browser.tab(id)).state).toEqual({ state: "loading" });
  }),
);

it.effect(
  "restored tabs sleep until shown or acted in; Matter closing a page puts its tab to sleep",
  () =>
    Effect.gen(function* () {
      const owner = { kind: "agent" as const, agent: { id: "agent-one", name: "Matter's agent" } };
      const r = yield* browserRigWith({
        "profiles.json": { profiles: [{ id: DEFAULT_ID, name: "Default", default: true }] },
        "tabs.json": {
          tabs: [
            {
              id: "brestored1",
              profile: DEFAULT_ID,
              url: "https://a.test/page",
              title: "A page",
              owner,
            },
          ],
        },
      });
      expect(yield* r.browser.tab("brestored1")).toMatchObject({
        state: { state: "asleep" },
        title: "A page",
        owner,
      });
      expect(r.core.pages.size).toBe(0);
      const own = agent("own");
      yield* through(r.calling(own, r.tools.snapshot({ tab: "brestored1" })));
      expect(r.core.pages.size).toBe(1);
      r.core.emit({ type: "closed", handle: yield* handle(r, "brestored1"), reason: "closed" });
      const asleep = yield* r.until("brestored1", (tab) => tab.page.state === "asleep");
      expect(handleOf(asleep)).toBeUndefined();
      expect(yield* r.browser.tab("brestored1")).not.toHaveProperty("handle");
    }),
);

it.effect(
  "a page's new tab opens beside it, in its profile, and is the agent's when the agent drove",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const work = yield* r.browser.addProfile("Work");
      const own = agent("own");
      const said = yield* through(
        r.calling(own, r.tools.open({ url: "https://a.test/", profile: work })),
      );
      const tab = /Opened tab (\S+):/.exec(said)?.[1] as string;
      const mine = yield* r.tab("https://z.test/");
      r.core.emit({
        type: "popup",
        handle: yield* handle(r, tab),
        url: "https://a.test/help",
        background: false,
      });
      const tabs = yield* r.view((view) => view.tabs.length === 3);
      expect(tabs?.tabs.map((each) => each.id)).toEqual([tab, tabs?.tabs[1]?.id, mine]);
      const opened = tabs?.tabs[1]?.id as string;
      expect(tabs?.tabs[1]).toMatchObject({
        url: "https://a.test/help",
        profile: work,
        owner: { kind: "agent", agent: { id: "agent-one", name: "Matter's agent" } },
      });
      // Its page is made from its opener as it asked: driven by the agent that drove it.
      const made = yield* r.until(opened, (each) => pageOf(each) !== undefined);
      expect(pageOf(made)?.driver).toEqual({
        kind: "agent",
        agent: { id: "agent-one", name: "Matter's agent" },
      });
      expect(r.core.page(handleOf(made) as string).state.profile).toEqual({
        id: work,
        kind: "persistent",
      });
    }),
);

it.effect(
  "a tab the person's page opens comes to the front at once; one an agent's page opens stays behind its tab",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const mine = yield* r.tab("https://x.test/");
      r.core.emit({
        type: "popup",
        handle: yield* handle(r, mine),
        url: "https://accounts.test/signin",
        background: false,
      });
      // The window showing the page that opened it goes to it.
      const asked = yield* r.view((view) => view.opened !== undefined);
      const popup = asked?.tabs.find((tab) => tab.url === "https://accounts.test/signin");
      expect(asked?.opened).toEqual({ tab: mine, to: popup?.id, n: 1 });
      // An agent's page asking: the tab opens beside it, and nothing is brought forward.
      const agentTab = yield* opens(r, agent("own"));
      r.core.emit({
        type: "popup",
        handle: yield* handle(r, agentTab),
        url: "https://a.test/help",
        background: false,
      });
      // Taken after the new tab, as pages' words are taken in order.
      r.core.emit({ type: "shortcut", handle: yield* handle(r, agentTab), ...COMMAND_L });
      const after = yield* r.view((view) => view.pressed !== undefined);
      expect(after?.tabs).toHaveLength(4);
      expect(after?.opened?.n).toBe(1);
    }),
);

/** Cmd-L (Ctrl-L off macOS), as Matter says a shortcut pressed in a page. */
const COMMAND_L = {
  key: "l",
  meta: process.platform === "darwin",
  ctrl: process.platform !== "darwin",
  alt: false,
  shift: false,
};

it.effect(
  "a shortcut pressed in a page goes to the window showing it, and a closed tab comes back with Cmd-Shift-T",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const id = yield* r.tab("https://a.test/");
      r.core.emit({ type: "shortcut", handle: yield* handle(r, id), ...COMMAND_L });
      expect((yield* r.view((view) => view.pressed !== undefined))?.pressed).toMatchObject({
        tab: id,
        shortcut: "address",
      });
      yield* r.browser.close(id);
      expect((yield* r.browser.tabs).find((tab) => tab.url === "https://a.test/")).toBeUndefined();
      const back = yield* r.browser.reopen;
      expect((yield* r.browser.tab(back)).url).toBe("https://a.test/");
      // Nothing more to bring back: it says so.
      expect(yield* codeOf(r.browser.reopen)).toBe("NOTHING_CLOSED");
    }),
);

it.effect(
  "a right-click in a page shows Browser's menu in the window showing it, and its edits reach that page",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const id = yield* r.tab("https://a.test/");
      const page = yield* handle(r, id);
      r.core.emit({
        type: "context-menu",
        handle: page,
        at: { x: 10, y: 20 },
        linkURL: "https://a.test/b",
        linkText: "B",
        mediaType: "none",
        srcURL: "",
        selectionText: "",
        isEditable: false,
        misspelledWord: "",
        dictionarySuggestions: [],
        editFlags: {
          canCut: false,
          canCopy: true,
          canPaste: false,
          canSelectAll: false,
          canUndo: false,
          canRedo: false,
        },
      });
      expect((yield* r.view((view) => view.menu !== undefined))?.menu).toMatchObject({
        tab: id,
        at: { x: 10, y: 20 },
        link: { url: "https://a.test/b", text: "B" },
      });
      yield* r.pages.edit(yield* r.browser.handleFor(id), "copy", PERSON);
      // The misspelled word the person right-clicked is the one chosen in the page.
      r.core.page(page).selected = ["helo"];
      yield* r.pages.edit(
        yield* r.browser.handleFor(id),
        { word: "hello", replacing: "helo" },
        PERSON,
      );
      expect(
        r.core.sent.filter(
          (each) =>
            each.method === "Runtime.evaluate" &&
            String(each.params.expression).includes('("copy")'),
        ),
      ).toHaveLength(1);
      expect(r.core.inputs().map((each) => [each.method, each.params.text])).toEqual([
        ["Input.insertText", "hello"],
      ]);
    }),
);

it.effect("a page in full screen shows on its tab, and Browser can end it", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const id = yield* r.tab("https://a.test/");
    const page = yield* handle(r, id);
    const guard = (word: string) =>
      r.core.emit({
        type: "cdp",
        handle: page,
        method: "Runtime.consoleAPICalled",
        params: { type: "debug", args: [{ value: word }] },
      });
    guard(FULLSCREEN_ON);
    yield* r.until(id, (tab) => pageOf(tab)?.fullscreen === true);
    expect((yield* r.browser.tab(id)).fullscreen).toBe(true);
    yield* r.pages.exitFullscreen(yield* r.browser.handleFor(id), PERSON);
    expect(
      r.core.sent.some(
        (each) =>
          each.method === "Runtime.evaluate" &&
          String(each.params.expression).includes(FULLSCREEN_EXIT),
      ),
    ).toBe(true);
    // The page leaves full screen, as its script says.
    guard(FULLSCREEN_OFF);
    yield* r.until(id, (tab) => pageOf(tab)?.fullscreen === undefined);
    expect((yield* r.browser.tab(id)).fullscreen).toBeUndefined();
  }),
);

it.effect(
  "an agent's tab shows it acting while its call runs and a little after, then working, then neither",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const tab = yield* opens(r, agent("own"));
      const at = r.browser.tab(tab).pipe(Effect.map((view) => view.agentAt));
      expect(yield* at).toBe("acting");
      yield* TestClock.adjust("3 seconds");
      expect(yield* at).toBe("working");
      yield* TestClock.adjust("20 seconds");
      expect(yield* at).toBeUndefined();
      // A call under way is acting however long it takes.
      const seen = yield* r.browser.during(
        tab,
        TestClock.adjust("60 seconds").pipe(Effect.andThen(at)),
      );
      expect(seen).toBe("acting");
    }),
);

it.effect(
  "closing a tab takes it off what windows draw at once, never asleep on the way, which a window would wake",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const id = yield* r.tab("https://a.test/");
      const seen: string[] = [];
      yield* r.browser.view.changes.pipe(
        Stream.runForEach((view) =>
          Effect.sync(() => {
            const tab = view.tabs.find((each) => each.id === id);
            seen.push(tab ? tab.state.state : "gone");
          }),
        ),
        Effect.forkChild,
      );
      yield* Effect.yieldNow;
      yield* r.browser.close(id);
      yield* r.view((view) => !view.tabs.some((each) => each.id === id));
      expect(seen.at(-1)).toBe("gone");
      expect(seen).not.toContain("asleep");
      expect(r.core.closed).toHaveLength(1);
    }),
);

it.effect(
  "with no Browser window open, an agent's tab opens one on it; with one open, nothing comes forward",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const own = agent("own");
      yield* r.browser.present("w0", false);
      const tab = yield* opens(r, own);
      expect(r.opened).toEqual([{ view: "browse", params: { tab } }]);
      // The window that opened says so; the agent's next steps open nothing more.
      yield* r.browser.present("w1", true);
      const read = yield* through(r.calling(own, r.tools.snapshot({ tab })));
      expect(r.opened).toHaveLength(1);
      // Its window closed, an action on the tab opens one again, at once.
      yield* r.browser.present("w1", false);
      yield* through(
        r.calling(own, r.tools.act({ tab, action: "click", ref: refOf(read, 'button "Sign in"') })),
      );
      expect(r.opened).toEqual([
        { view: "browse", params: { tab } },
        { view: "browse", params: { tab } },
      ]);
    }),
);

it.effect("an agent's action never brings its tab forward: the person's view is theirs", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const own = agent("own");
    yield* r.browser.present("w1", true);
    const tab = yield* opens(r, own);
    const read = yield* through(r.calling(own, r.tools.snapshot({ tab })));
    const ref = refOf(read, 'button "Sign in"');
    const changed = yield* through(
      r.calling(own, r.tools.act({ tab, action: "click", ref, element: "Sign in" })),
    );
    expect(changed).toContain(`~ ${ref} button "Sign out"`);
    expect(r.opened).toEqual([]);
    expect((yield* r.view(() => true))?.opened).toBeUndefined();
  }),
);

it.effect(
  "another quark's open for an agent opens the agent's page, as that agent's consent allows, in the background",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const asks: CallAgent = { ...other, access: "asks" };
      const tab = yield* r.calling(
        { kind: "agent", agent: asks, name: "Project planner" },
        r.tools.openTab(asks, "https://a.test/"),
      );
      expect(r.asked).toEqual([]);
      yield* r.until(tab, (each) => pageOf(each) !== undefined);
      expect(yield* r.browser.tab(tab)).toMatchObject({
        owner: { kind: "agent", agent: { id: other.id, name: "Project planner" } },
        driver: { kind: "agent", agent: { id: other.id, name: "Project planner" } },
      });
      expect(r.opened).toEqual([]);
      expect((yield* r.view(() => true))?.opened).toBeUndefined();
    }),
);

it.effect(
  "an agent is told how the person took its tab: a click, a key, or either when Matter doesn't say",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const tab = yield* opens(r, agent("own"));
      const page = yield* handle(r, tab);
      const takes = (input: Parameters<typeof r.core.personInput>[1]) =>
        Effect.gen(function* () {
          r.core.personInput(page, input);
          const told = yield* r.telling;
          expect(told.to).toBe("agent-one");
          // Handed back, for the next.
          yield* r.pages.control(page, "resume");
          expect((yield* r.telling).text).toMatch(/pressed Resume/);
          return told.text.match(/took over the tab .*? (by [a-z ]+|with [A-Za-z ]+)\./)?.[1];
        });
      expect(yield* takes({ kind: "mouseDown", from: "page" })).toBe("by clicking in it");
      expect(yield* takes({ kind: "keyDown", from: "cover" })).toBe("by typing in it");
      expect(yield* takes({})).toBe("by clicking or typing in it");
    }),
);

it.effect(
  "the person taking over and resuming: the agent is told each time, and the log says so",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const own = agent("own");
      const tab = yield* opens(r, own);
      const page = yield* handle(r, tab);
      const AGENT = { id: "agent-one", name: "Matter's agent" };
      yield* r.pages.control(page, "take");
      expect((yield* r.browser.tab(tab)).driver).toEqual({
        kind: "person",
        from: AGENT,
        by: { kind: "button" },
      });
      // The agent is told how, and plainly what to do.
      expect(yield* r.telling).toMatchObject({
        to: "agent-one",
        text: expect.stringMatching(
          /took over the tab .* with Take over\. Don't act there until you're told they pressed Resume/,
        ),
      });
      expect(yield* r.calling(own, r.tools.status({}))).toContain(
        "the person took it over: wait for Resume",
      );
      yield* r.pages.control(page, "resume");
      expect((yield* r.browser.tab(tab)).driver).toEqual({ kind: "agent", agent: AGENT });
      expect((yield* r.telling).text).toMatch(/pressed Resume/);
      expect((yield* r.browser.tab(tab)).log.map((line) => line.text).slice(-2)).toEqual([
        "You took over",
        "Matter's agent continues",
      ]);
    }),
);

it.effect(
  "as the last Browser window closes, the pages nobody would see sleep; one that plays sound, waits on its dialog, or that an agent drives, stays until it doesn't",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      yield* r.browser.present("w1", true);
      const quiet = yield* r.tab("https://a.test/");
      const loud = yield* r.tab("https://b.test/");
      const loudPage = yield* handle(r, loud);
      r.core.said(loudPage, { audible: true });
      yield* r.until(loud, (tab) => pageOf(tab)?.audible === true);
      const asking = yield* r.tab("https://c.test/");
      const askingPage = yield* handle(r, asking);
      const dialog = (method: string) =>
        r.core.emit({ type: "cdp", handle: askingPage, method, params: { type: "alert" } });
      dialog("Page.javascriptDialogOpening");
      yield* r.until(asking, (tab) => pageOf(tab)?.dialog !== undefined);
      const agents = yield* opens(r, agent("own"));
      // One window closing changes nothing while another is open.
      yield* r.browser.present("w1", false);
      expect((yield* r.browser.need(quiet)).page.state).toBe("open");
      yield* r.browser.present("w0", false);
      yield* TestClock.adjust(LEFT_MS);
      yield* r.until(quiet, (tab) => tab.page.state === "asleep");
      expect(
        yield* Effect.forEach([quiet, loud, asking, agents], (id) =>
          r.browser.need(id).pipe(Effect.map((tab) => tab.page.state)),
        ),
      ).toEqual(["asleep", "open", "open", "open"]);
      // Its sound ends, or its dialog is answered, with no window open: it sleeps then.
      r.core.said(loudPage, { audible: false });
      yield* r.until(loud, (tab) => tab.page.state === "asleep");
      dialog("Page.javascriptDialogClosed");
      yield* r.until(asking, (tab) => tab.page.state === "asleep");
      // Taken over, it stays for the agent that waits for Resume.
      const agentsPage = yield* handle(r, agents);
      yield* r.pages.control(agentsPage, "take");
      yield* r.until(agents, (tab) => pageOf(tab)?.driver.kind === "person");
      expect((yield* r.browser.need(agents)).page.state).toBe("open");
    }),
);

it.effect(
  "a page a place in another quark draws stays as Browser's last window closes, and sleeps once no place draws it",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const held = yield* r.tab("https://a.test/");
      const loose = yield* r.tab("https://b.test/");
      // A box in Code holds the tab: Matter says a place draws its page.
      yield* r.drawnElsewhere(held, true);
      yield* r.browser.present("w0", false);
      yield* TestClock.adjust(LEFT_MS);
      yield* r.until(loose, (tab) => tab.page.state === "asleep");
      const states = Effect.forEach([held, loose], (id) =>
        r.browser.need(id).pipe(Effect.map((tab) => tab.page.state)),
      );
      expect(yield* states).toEqual(["open", "asleep"]);
      // Its holder lets go: no place draws it, and it sleeps then.
      yield* r.drawnElsewhere(held, false);
      yield* r.until(held, (tab) => tab.page.state === "asleep");
      expect(yield* states).toEqual(["asleep", "asleep"]);
    }),
);

it.effect(
  "a tab a phone shows is marked for the windows to draw, awake once one is open, and let go as the phone leaves",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const tab = yield* r.tab("https://a.test/");
      yield* r.browser.present("w0", false);
      yield* TestClock.adjust(LEFT_MS);
      yield* r.until(tab, ({ page }) => page.state === "asleep");
      const drawn = yield* Deferred.make<void>();
      const phone = yield* Effect.forkChild(
        r.browser.watched(tab, (is) => (is ? Deferred.succeed(drawn, undefined) : Effect.void)),
      );
      yield* Effect.yieldNow;
      // No window is there to draw it: it wakes nothing and opens none.
      expect((yield* r.browser.tab(tab)).watched).toBe(true);
      expect((yield* r.browser.need(tab)).page.state).toBe("asleep");
      // Nor is one that shows History, which draws no page.
      yield* r.browser.present("w0", true, false);
      yield* Effect.yieldNow;
      expect((yield* r.browser.need(tab)).page.state).toBe("asleep");
      yield* r.browser.present("w1", true, true);
      yield* Deferred.await(drawn);
      expect((yield* r.browser.need(tab)).page.state).toBe("open");
      yield* Fiber.interrupt(phone);
      expect((yield* r.browser.tab(tab)).watched).toBeUndefined();
      expect(r.opened).toEqual([]);
    }),
);

it.effect(
  "a tab a phone shows that slept as the last window closed is drawn again each time one is there again",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const tab = yield* r.tab("https://a.test/");
      const drawn = yield* Queue.unbounded<void>();
      const phone = yield* Effect.forkChild(
        r.browser.watched(tab, (is) => (is ? Queue.offer(drawn, undefined) : Effect.void)),
      );
      yield* Queue.take(drawn);
      for (const window of ["w0", "w1"]) {
        yield* r.browser.present(window, false);
        yield* TestClock.adjust(LEFT_MS);
        yield* r.until(tab, ({ page }) => page.state === "asleep");
        yield* r.browser.present("w1", true);
        yield* Queue.take(drawn);
        expect((yield* r.browser.need(tab)).page.state).toBe("open");
      }
      // Another window beside it is no news.
      yield* r.browser.present("w2", true);
      yield* Effect.yieldNow;
      expect(yield* Queue.size(drawn)).toBe(0);
      yield* Fiber.interrupt(phone);
    }),
);

it.effect(
  "a phone is told its tab isn't drawn as the last window closes, also of one that goes on to another page meanwhile",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const tab = yield* r.tab("https://a.test/");
      const says = yield* Queue.unbounded<boolean>();
      const phone = yield* Effect.forkChild(r.browser.watched(tab, (is) => Queue.offer(says, is)));
      expect(yield* Queue.take(says)).toBe(true);
      yield* r.browser.present("w0", false);
      yield* TestClock.adjust(LEFT_MS);
      yield* r.until(tab, ({ page }) => page.state === "asleep");
      // The person types another address on the phone: its page is made with no window.
      yield* r.browser.go(tab, "https://b.test/", PERSON);
      expect((yield* r.browser.need(tab)).page.state).toBe("open");
      yield* r.browser.present("w1", true);
      yield* r.until(tab, (each) => pageOf(each)?.shown === true);
      yield* Effect.yieldNow;
      expect(yield* Queue.takeAll(says)).toEqual([false, true]);
      yield* Fiber.interrupt(phone);
    }),
);

it.effect(
  "a tab a phone shows that never came to be drawn is drawn once a window is there again",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const tab = yield* r.tab("https://a.test/");
      const slept = r.until(tab, ({ page }) => page.state === "asleep");
      yield* r.browser.present("w0", false);
      yield* TestClock.adjust(LEFT_MS);
      yield* slept;
      const drawn = yield* Deferred.make<void>();
      const phone = yield* Effect.forkChild(
        r.browser.watched(tab, (is) => (is ? Deferred.succeed(drawn, undefined) : Effect.void)),
      );
      // As one that failed: the window gives it no place.
      r.core.knobs.shown = false;
      yield* r.browser.present("w1", true);
      yield* r.until(tab, (each) => pageOf(each)?.shown === false);
      yield* r.browser.present("w1", false);
      yield* TestClock.adjust(LEFT_MS);
      yield* slept;
      expect(yield* Deferred.isDone(drawn)).toBe(false);
      r.core.knobs.shown = true;
      yield* r.browser.present("w2", true);
      yield* Deferred.await(drawn);
      yield* Fiber.interrupt(phone);
    }),
);

it.effect("when Browser is full, a page a place draws is never the one put to sleep", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    // Only the tab in front shows: those behind it are drawn nowhere.
    r.core.knobs.shown = false;
    // Shown least lately of all, and drawn by a box in another quark.
    const held = yield* r.tab("https://held.test/");
    r.core.said(yield* handle(r, held), { shown: true });
    yield* r.until(held, (tab) => pageOf(tab)?.shown === true);
    const filler: string[] = [];
    for (let n = 1; n <= PAGES_AWAKE; n++) {
      yield* TestClock.adjust("10 millis");
      filler.push(yield* r.tab(`https://filler${n}.test/`));
    }
    expect((yield* r.browser.need(held)).page.state).toBe("open");
    expect((yield* r.browser.need(filler[0] as string)).page.state).toBe("asleep");
  }),
);

it.effect(
  "when Browser is full, a tab the person took from an agent stays awake for them: the agent still waits for Resume",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      // Only the tab in front shows: those behind it are drawn nowhere.
      r.core.knobs.shown = false;
      const actor = agent("own");
      const taken = yield* opens(r, actor);
      const takenPage = yield* handle(r, taken);
      yield* r.pages.control(takenPage, "take");
      yield* r.until(taken, (tab) => pageOf(tab)?.driver.kind === "person");
      // Shown least lately of all: the tab the cap would put to sleep first.
      const filler: string[] = [];
      for (let n = 1; n <= PAGES_AWAKE; n++) {
        yield* TestClock.adjust("10 millis");
        filler.push(yield* r.tab(`https://filler${n}.test/`));
      }
      expect((yield* r.browser.need(taken)).page.state).toBe("open");
      expect(r.core.closed).not.toContain(takenPage);
      expect((yield* r.browser.need(filler[0] as string)).page.state).toBe("asleep");
      expect(
        yield* codeOf(r.calling(actor, r.tools.act({ tab: taken, action: "press", key: "Enter" }))),
      ).toBe("WEB_PERSON_DRIVING");
    }),
);

/** A fault of Browser's own while a page is made: alone, or beside a refusal of Matter's. */
const FAULT = "A fault of Browser's own";
for (const [made, fault] of [
  ["alone", Cause.die(new Error(FAULT))],
  [
    "beside a refusal",
    Cause.combine(
      Cause.fail(new WebFailed({ reason: "WEB_SURFACE_LIMIT", description: "Too many pages." })),
      Cause.die(new Error(FAULT)),
    ),
  ],
] as const)
  it.effect(
    `a page Browser fails to make by a fault of its own (${made}) leaves its tab broken and logged, never asleep to be woken again at once`,
    () =>
      Effect.gen(function* () {
        const asleep = "ba000000001";
        const r = yield* browserRigWith({
          "profiles.json": { profiles: [{ id: DEFAULT_ID, name: "Default", default: true }] },
          "tabs.json": {
            tabs: [
              {
                id: asleep,
                profile: DEFAULT_ID,
                url: "https://a.test/",
                title: "A",
                owner: PERSONS,
              },
            ],
          },
        });
        const logged: { message: string; level: string; cause: boolean }[] = [];
        const log = Logger.make(({ message, logLevel, cause }) => {
          logged.push({
            message: String(message),
            level: logLevel,
            cause: cause.reasons.length > 0,
          });
        });
        r.core.knobs.creating = Effect.failCause(fault);
        yield* r.browser.wake(asleep).pipe(Effect.provide(Logger.layer([log])));
        expect((yield* r.browser.tab(asleep)).state).toEqual({
          state: "failed",
          problem: { message: "Browser couldn't open this page.", guidance: "Try again." },
        });
        // An agent's read of it meets the fault itself, never a refusal or a page.
        const read = yield* Effect.exit(r.browser.handleFor(asleep));
        expect(Exit.isFailure(read) && !Cause.hasFails(read.cause)).toBe(true);
        expect(Exit.isFailure(read) && Cause.squash(read.cause)).toMatchObject({ message: FAULT });
        expect(logged).toContainEqual({
          message: "A tab's page wasn't made",
          level: "Error",
          cause: true,
        });
        // Tried again when asked, it is made.
        r.core.knobs.creating = Effect.void;
        yield* r.browser.wake(asleep);
        expect((yield* r.browser.need(asleep)).page.state).toBe("open");
      }),
  );

it.effect(
  "an agent's call on a tab that doesn't exist is refused and leaves nothing of it behind",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const id = yield* r.tab();
      const page = yield* handle(r, id);
      const zoomed = (zoom: number) =>
        r.view((view) => view.tabs.some((tab) => tab.id === id && tab.zoom === zoom));
      const actor = agent("own");
      // Browser knows the agent from an earlier call.
      yield* r.calling(actor, r.tools.status({}));
      r.core.said(page, { zoom: 2 });
      yield* zoomed(2);
      const before = yield* r.published;
      const refused = [
        yield* codeOf(r.calling(actor, r.tools.snapshot({ tab: "bnothere01" }))),
        yield* codeOf(
          r.calling(actor, r.tools.act({ tab: "bnothere02", action: "press", key: "Enter" })),
        ),
        yield* codeOf(
          r.calling(actor, r.tools.navigate({ tab: "bnothere03", to: "https://b.test/" })),
        ),
      ];
      expect(refused).toEqual(["TAB_NOT_FOUND", "TAB_NOT_FOUND", "TAB_NOT_FOUND"]);
      // Nothing of those tabs was kept: what windows draw changes only for the page's zoom.
      r.core.said(page, { zoom: 1 });
      yield* zoomed(1);
      expect((yield* r.published) - before).toBe(1);
    }),
);

it.effect(
  "when Browser is full and the page put to sleep for room fails to close by a fault of its own, the new tab is left broken and logged, never waking",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      // Only the tab in front shows: those behind it are drawn nowhere.
      r.core.knobs.shown = false;
      const profile = (yield* r.browser.defaultProfile).id;
      const filler: string[] = [];
      for (let n = 1; n <= PAGES_AWAKE; n++) {
        yield* TestClock.adjust("10 millis");
        filler.push(yield* r.tab(`https://filler${n}.test/`));
      }
      const evicted = yield* handle(r, filler[0] as string);
      const reached = yield* Deferred.make<void>();
      r.core.knobs.closing = (closing) =>
        closing === evicted
          ? Deferred.succeed(reached, undefined).pipe(
              Effect.andThen(Effect.die(new Error("A fault closing a page"))),
            )
          : Effect.void;
      const logged: { message: string; level: string }[] = [];
      const log = Logger.make(({ message, logLevel }) => {
        logged.push({ message: String(message), level: logLevel });
      });
      const opening = yield* r.browser
        .open({ url: "https://new.test/", profile, owner: PERSONS })
        .pipe(Effect.provide(Logger.layer([log])), Effect.forkChild({ startImmediately: true }));
      yield* Deferred.await(reached);
      // Whoever waits on the new tab hears what came of it.
      const id = yield* through(Fiber.join(opening).pipe(Effect.timeoutOption("10 seconds")));
      expect(Option.isSome(id)).toBe(true);
      expect((yield* r.browser.tab(Option.getOrThrow(id))).state).toEqual({
        state: "failed",
        problem: { message: "Browser couldn't open this page.", guidance: "Try again." },
      });
      expect(logged).toContainEqual({ message: "A tab's page wasn't made", level: "Error" });
    }),
);

it.effect(
  "Try again on a crashed page reloads it; one Matter let go is made again, as a new place for the window to draw",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const id = yield* r.tab("https://a.test/");
      const first = yield* handle(r, id);
      const crashed = (problem: string | undefined) =>
        r.until(id, (tab) => tab.page.state === "open" && pageOf(tab)?.crashed === problem);
      // Its process stopped: the page is still Matter's, and loads again in place.
      r.core.said(first, { crashed: "crashed" });
      yield* crashed("crashed");
      expect((yield* r.browser.tab(id)).state).toMatchObject({ problem: { code: "PAGE_GONE" } });
      yield* r.browser.history(id, { kind: "reload" }, PERSON);
      yield* crashed(undefined);
      expect(yield* handle(r, id)).toBe(first);
      // Matter couldn't reach it and let it go: Try again makes the tab's page anew.
      r.core.said(first, { crashed: "unreachable" });
      yield* crashed("unreachable");
      yield* r.browser.history(id, { kind: "reload" }, PERSON);
      expect(r.core.closed).toContain(first);
      const remade = handleOf(yield* r.browser.need(id));
      expect(remade).toBeDefined();
      expect(remade).not.toBe(first);
      const made = yield* r.until(
        id,
        (tab) => tab.page.state === "open" && tab.page.arrived && pageOf(tab)?.loading === false,
      );
      expect(made.url).toBe("https://a.test/");
      expect((yield* r.browser.tab(id)).state).toEqual({ state: "ready" });
    }),
);

it.effect(
  "a page Matter let go after a crash, made again, stays the person's when they had taken it from an agent: the agent waits for Resume",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const actor = agent("own");
      const id = yield* opens(r, actor);
      const first = yield* handle(r, id);
      yield* r.pages.control(first, "take");
      yield* r.until(id, (tab) => pageOf(tab)?.driver.kind === "person");
      r.core.said(first, { crashed: "unreachable" });
      yield* r.until(id, (tab) => pageOf(tab)?.crashed === "unreachable");
      yield* r.browser.history(id, { kind: "reload" }, PERSON);
      const made = yield* handle(r, id);
      expect(made).not.toBe(first);
      expect(
        yield* through(
          codeOf(r.calling(actor, r.tools.act({ tab: id, action: "press", key: "Enter" }))),
        ).pipe(Effect.catch(() => Effect.succeed("SUCCESS"))),
      ).toBe("WEB_PERSON_DRIVING");
      // Resume gives it back.
      yield* r.pages.control(made, "resume");
      yield* through(r.calling(actor, r.tools.act({ tab: id, action: "press", key: "Enter" })));
    }),
);

it.effect(
  "a busy page publishes what windows draw only when an event changes what its tab shows",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const id = yield* r.tab();
      const page = yield* handle(r, id);
      const zoomed = (zoom: number) =>
        r.view((view) => view.tabs.some((tab) => tab.id === id && tab.zoom === zoom));
      r.core.said(page, { zoom: 2 });
      yield* zoomed(2);
      const before = yield* r.published;
      const cdp = (method: string, params: object) =>
        r.core.emit({ type: "cdp", handle: page, method, params });
      // Events Browser keeps nothing of, and requests whose lines only an
      // agent's logs read: the tab shows none of them.
      for (let n = 0; n < 1_000; n++) {
        cdp("Network.dataReceived", { requestId: `d${n}`, dataLength: 1 });
        cdp("Runtime.executionContextsCleared", {});
        cdp("Page.javascriptDialogClosed", {});
      }
      for (let n = 0; n < 500; n++) {
        const url = `https://a.test/data/${n}`;
        cdp("Network.requestWillBeSent", {
          requestId: `q${n}`,
          type: "Fetch",
          request: { method: "GET", url },
        });
        cdp("Network.responseReceived", {
          requestId: `q${n}`,
          type: "Fetch",
          response: { url, status: 200 },
        });
      }
      // What the tab shows changes once: that is published, once.
      r.core.said(page, { zoom: 1 });
      yield* zoomed(1);
      expect((yield* r.published) - before).toBe(1);
    }),
);

it.effect(
  "a tab an agent reads without driving it shows as worked in while its call runs and a little after, so its page keeps a place",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const mine = yield* r.tab("https://a.test/");
      const worked = r.browser.tab(mine).pipe(Effect.map((view) => view.worked));
      expect(yield* worked).toBeUndefined();
      yield* through(r.calling(agent("own"), r.tools.snapshot({ tab: mine })));
      expect(yield* r.browser.tab(mine)).toMatchObject({ worked: true, driver: { kind: "free" } });
      expect((yield* r.browser.tab(mine)).agentAt).toBeUndefined();
      yield* TestClock.adjust("21 seconds");
      expect(yield* worked).toBeUndefined();
    }),
);

/** Holds Matter's closing of the tab's page: `reached` once it began, until `release`d. */
const holdClosing = (r: BrowserRig, tab: string) =>
  Effect.gen(function* () {
    const reached = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const held = yield* handle(r, tab);
    r.core.knobs.closing = (page) =>
      page === held
        ? Deferred.succeed(reached, undefined).pipe(Effect.andThen(Deferred.await(release)))
        : Effect.void;
    return { reached: Deferred.await(reached), release: Deferred.succeed(release, undefined) };
  });

it.effect(
  "an agent that took a tab while the last window's closing put pages to sleep keeps that tab's page",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const first = yield* r.tab("https://a.test/");
      const taken = yield* r.tab("https://b.test/");
      const quiet = yield* r.tab("https://c.test/");
      // Matter is slow to close the first page: the others' turn hasn't come.
      const held = yield* holdClosing(r, first);
      yield* r.browser.present("w0", false);
      yield* TestClock.adjust(LEFT_MS);
      yield* held.reached;
      const own = agent("own");
      yield* through(r.calling(own, r.tools.navigate({ tab: taken, to: "https://b.test/next" })));
      yield* held.release;
      yield* r.until(quiet, (tab) => tab.page.state === "asleep");
      expect(
        yield* Effect.forEach([first, taken, quiet], (id) =>
          r.browser.need(id).pipe(Effect.map((tab) => tab.page.state)),
        ),
      ).toEqual(["asleep", "open", "asleep"]);
    }),
);

it.effect(
  "a window opened while the last one's closing put pages to sleep keeps the pages not yet asleep, and the one closing closes whole",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const first = yield* r.tab("https://a.test/");
      const second = yield* r.tab("https://b.test/");
      const firstPage = yield* handle(r, first);
      const held = yield* holdClosing(r, first);
      yield* r.browser.present("w0", false);
      yield* TestClock.adjust(LEFT_MS);
      yield* held.reached;
      yield* r.browser.present("w1", true);
      yield* held.release;
      yield* through(Effect.sleep("1 second"));
      expect(r.core.closed).toEqual([firstPage]);
      expect((yield* r.browser.need(second)).page.state).toBe("open");
    }),
);

it.effect(
  "an agent's navigate the person refused leaves their tab as it was: its address, what is saved, and what it loads when shown",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRigWith({
        "profiles.json": { profiles: [{ id: DEFAULT_ID, name: "Default", default: true }] },
        "tabs.json": {
          tabs: [
            {
              id: "bmine00001",
              profile: DEFAULT_ID,
              url: "https://a.test/mine",
              title: "Mine",
              owner: { kind: "person" },
            },
          ],
        },
      });
      const blank = yield* r.browser.open({
        url: "about:blank",
        profile: DEFAULT_ID,
        owner: PERSONS,
      });
      const asks = agent("decides");
      // The person says no to its card: on a restored tab asleep, and on a new, empty one.
      for (const tab of ["bmine00001", blank]) {
        const going = yield* Effect.forkChild(
          codeOf(r.calling(asks, r.tools.navigate({ tab, to: "https://evil.test/" }))),
        );
        const card = yield* r.card;
        // Nothing of the tab says the agent's address while the person decides.
        expect((yield* r.browser.tab(tab)).url).not.toContain("evil.test");
        yield* r.answer(card, "cancelled");
        expect(yield* Fiber.join(going)).toBe("DECLINED");
      }
      // A site the person blocked for agents: refused with no card.
      yield* r.pages.answer(DEFAULT_ID, "https://blocked.test:443", "agents", false);
      expect(
        yield* codeOf(
          r.calling(asks, r.tools.navigate({ tab: "bmine00001", to: "https://blocked.test/" })),
        ),
      ).toBe("WEB_SITE_DENIED");
      expect((yield* r.browser.tabs).map((tab) => tab.url)).toEqual([
        "https://a.test/mine",
        "about:blank",
      ]);
      expect((yield* r.kept<{ tabs: SavedTab[] }>("tabs.json")).tabs.map((tab) => tab.url)).toEqual(
        ["https://a.test/mine"],
      );
      expect(r.core.pages.size).toBe(0);
      // Shown, the person's tab loads the person's page.
      yield* r.browser.wake("bmine00001");
      yield* r.until("bmine00001", (tab) => pageOf(tab)?.loading === false);
      expect([...r.core.pages.values()].map((page) => page.url)).toEqual(["https://a.test/mine"]);
    }),
);

it.effect(
  "an agent's navigate the person allowed makes the tab's page at its address, and isn't an address the person typed",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const blank = yield* r.browser.open({
        url: "about:blank",
        profile: (yield* r.browser.defaultProfile).id,
        owner: PERSONS,
      });
      const asks = agent("decides");
      const going = yield* Effect.forkChild(
        r.calling(asks, r.tools.navigate({ tab: blank, to: "https://b.test/" })),
      );
      yield* r.answer(yield* r.card, "confirmed");
      expect(yield* through(Fiber.join(going))).toContain("b.test");
      const tab = yield* r.browser.need(blank);
      expect([tab.url, tab.typed]).toEqual(["https://b.test/", undefined]);
      // Where it has a page, an agent's navigate types nothing for the person either.
      const mine = yield* r.tab("https://a.test/");
      yield* through(
        r.calling(
          agent("own", "agent-two"),
          r.tools.navigate({ tab: mine, to: "https://a.test/x" }),
        ),
      );
      expect((yield* r.browser.need(mine)).typed).toBeUndefined();
    }),
);

it.effect(
  "of the person's tabs at one address in a profile, the one shown last is the one a holder's open answers",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      // Only the tab in front shows: a tab's time shown moves only as Matter draws it.
      r.core.knobs.shown = false;
      const profile = (yield* r.browser.defaultProfile).id;
      const first = yield* r.tab("https://shop.test/");
      yield* TestClock.adjust("10 millis");
      const second = yield* r.tab("https://shop.test/");
      expect(yield* r.browser.personsTabAt(profile, "https://shop.test/")).toBe(second);
      yield* TestClock.adjust("10 millis");
      r.core.said(yield* handle(r, first), { shown: true });
      yield* r.until(first, (tab) => pageOf(tab)?.shown === true);
      expect(yield* r.browser.personsTabAt(profile, "https://shop.test/")).toBe(first);
      expect(yield* r.browser.personsTabAt(profile, "https://elsewhere.test/")).toBeUndefined();
    }),
);
