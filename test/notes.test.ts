// The person's notes on a tab's page, over Browser's real pages: the area
// and Matter's picture of it, the document a note belongs to, what a draft
// is handed, how many a tab holds, and where notes can go.
import { expect, it } from "@effect/vitest";
import { type CallAgent, WebFailed } from "@matter/sdk";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { NOTES_MAX } from "../src/annotations.js";
import type { AgentActor } from "../src/pages/model.js";
import { handleOf, pageOf } from "../src/tabs/state.js";
import { noteDestinations } from "../src/view.js";
import { type BrowserRig, browserRig } from "./browser-rig.js";
import { other } from "./identities.js";
import { codeOf, through } from "./rig.js";

const PERSON = { kind: "person", press: true } as const;
/** A note on an area of the tab's page as the window shows it now. */
const AREA = { x: 100, y: 200, width: 240, height: 160 };
const APP = "https://app.test/";
/** Where the page's view was when an area was marked: at the page's top. */
const AT = { pageX: 0, pageY: 0 };

/** The person pins a note on the tab's page as they see it now. */
const addNote = (r: BrowserRig, id: string, comment: string, area = AREA) =>
  r.browser
    .tab(id)
    .pipe(Effect.flatMap(({ visit }) => r.browser.notes.add(id, { comment, area, at: AT, visit })));
const notesOf = (r: BrowserRig, id: string) =>
  r.browser.need(id).pipe(Effect.map((tab) => tab.notes));
const handle = (r: BrowserRig, id: string) =>
  r.browser.need(id).pipe(Effect.map((tab) => handleOf(tab) as string));
/** The tab once its page shows another document than `visit`'s, loaded. */
const movedOn = (r: BrowserRig, id: string, visit: number) =>
  r.until(id, (tab) => tab.visit !== visit && pageOf(tab)?.loading === false);
const actorOf = (agent: CallAgent): AgentActor => ({
  kind: "agent",
  agent,
  name: agent.name ?? "",
});

it.effect(
  "a note carries the area the person picked and Matter's picture of it, hands a draft a passage each with its picture, and leaves once sent",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const id = yield* r.tab(APP);
      yield* addNote(r, id, "Make this bigger");
      yield* addNote(r, id, "This area is cramped", { x: 0, y: 0, width: 300, height: 200 });
      expect(
        (yield* r.browser.tab(id)).notes.map((note) => [
          note.n,
          note.comment,
          note.area,
          note.image,
        ]),
      ).toEqual([
        [1, "Make this bigger", AREA, true],
        [2, "This area is cramped", { x: 0, y: 0, width: 300, height: 200 }, true],
      ]);
      // Each picture is of exactly the area picked, as the window drew it.
      expect(r.core.captures.map((each) => each.command.rect)).toEqual([
        AREA,
        { x: 0, y: 0, width: 300, height: 200 },
      ]);
      const [first] = yield* notesOf(r, id);
      expect(first).toMatchObject({ area: AREA, image: "iVBORw0KGgo=", page: { url: APP } });
      const handoff = yield* r.browser.notes.handoff(id);
      expect(handoff.items.map((item) => item.title)).toEqual([
        "Note 1: Make this bigger",
        "Note 2: This area is cramped",
      ]);
      expect(handoff.items[0]?.text).toContain("Note 1 on https://app.test/: Make this bigger");
      expect(handoff.items[0]?.text).toContain(
        "The area: 240×160 at 100,200 of the page's view, in its CSS pixels. Its picture is note-1.png.",
      );
      expect(handoff.images).toEqual([
        { name: "note-1.png", png: "iVBORw0KGgo=" },
        { name: "note-2.png", png: "iVBORw0KGgo=" },
      ]);
      // A note pinned, or one edited, while the hand-off was on its way stays, with its words.
      yield* addNote(r, id, "And this");
      yield* r.browser.notes.edit(id, first?.id as string, "Make this much bigger");
      yield* r.browser.notes.sent(id, handoff.notes);
      expect((yield* notesOf(r, id)).map((note) => note.comment)).toEqual([
        "Make this much bigger",
        "And this",
      ]);
    }),
);

it.effect("a picture Matter can't take leaves the note without one, and the agent is told", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const id = yield* r.tab(APP);
    r.knobs.capturing = Effect.fail(
      new WebFailed({ reason: "WEB_CAPTURE_TIMED_OUT", description: "No picture came." }),
    );
    yield* addNote(r, id, "Make this bigger");
    expect((yield* r.browser.tab(id)).notes.map((note) => [note.comment, note.image])).toEqual([
      ["Make this bigger", false],
    ]);
    const handoff = yield* r.browser.notes.handoff(id);
    expect(handoff.items[0]?.text).toContain("No picture: Browser couldn't take one.");
    expect(handoff.images).toEqual([]);
  }),
);

it.effect(
  "a note on the page as it was is refused once the tab's page moved on, and nothing is pictured",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const id = yield* r.tab(APP);
      const seen = (yield* r.browser.tab(id)).visit;
      r.core.wander(yield* handle(r, id), "https://app.test/next");
      yield* movedOn(r, id, seen);
      expect(
        yield* codeOf(
          r.browser.notes.add(id, { comment: "Here", area: AREA, at: AT, visit: seen }),
        ),
      ).toBe("PAGE_CHANGED");
      expect(yield* notesOf(r, id)).toEqual([]);
      expect(r.core.captures).toEqual([]);
    }),
);

it.effect(
  "a note belongs to the document it was pinned on: a reload at the same address starts the page without it",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const id = yield* r.tab(APP);
      yield* addNote(r, id, "Make this bigger");
      const pinned = (yield* notesOf(r, id))[0]?.visit as number;
      expect(pinned).toBe((yield* r.browser.tab(id)).visit);
      // The page reloads at the same address: a new document.
      r.core.wander(yield* handle(r, id), APP);
      yield* movedOn(r, id, pinned);
      expect((yield* r.browser.tab(id)).url).toBe(APP);
      expect((yield* notesOf(r, id))[0]?.visit).toBe(pinned);
    }),
);

it.effect("a note's pin shows only on the page it was made on", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const id = yield* r.tab(APP);
    yield* addNote(r, id, "Here");
    const pinned = (yield* r.browser.tab(id)).notes[0]?.visit as number;
    expect(pinned).toBe((yield* r.browser.tab(id)).visit);
    yield* r.browser.go(id, "https://app.test/next", PERSON);
    yield* movedOn(r, id, pinned);
    expect((yield* r.browser.tab(id)).notes[0]?.visit).toBe(pinned);
    expect((yield* r.browser.tab(id)).visit).not.toBe(pinned);
  }),
);

it.effect("a tab holds NOTES_MAX notes with a passage and picture each, and refuses one more", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const id = yield* r.tab(APP);
    const comments = Array.from({ length: NOTES_MAX }, (_, index) => `Note ${index + 1}`);
    for (const comment of comments) yield* addNote(r, id, comment);
    expect(yield* codeOf(addNote(r, id, "Overflow"))).toBe("TOO_MANY_NOTES");
    expect((yield* notesOf(r, id)).map((note) => note.comment)).toEqual(comments);
    const { items, images } = yield* r.browser.notes.handoff(id);
    expect(items.map((item) => item.title)).toEqual(
      comments.map((comment, index) => `Note ${index + 1}: ${comment}`),
    );
    expect(images).toHaveLength(NOTES_MAX);
  }),
);

it.effect("two notes added at once never take a tab past NOTES_MAX", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const id = yield* r.tab(APP);
    for (let n = 1; n < NOTES_MAX; n++) yield* addNote(r, id, `Note ${n}`);
    const both = yield* Effect.all(
      [Effect.exit(addNote(r, id, "Last")), Effect.exit(addNote(r, id, "Overflow"))],
      { concurrency: "unbounded" },
    );
    expect(both.map(Exit.isSuccess)).toEqual([true, false]);
    expect((yield* notesOf(r, id)).map((note) => note.comment).at(-1)).toBe("Last");
    expect(yield* notesOf(r, id)).toHaveLength(NOTES_MAX);
  }),
);

it.effect(
  "a tab's notes go first to the agent that worked in it, then Matter's agent, then the others in the order Browser heard them",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const writer: CallAgent = {
        id: "agent-writer",
        kind: "quark",
        quark: { id: "projects", title: "Projects" },
        name: "Writer",
        access: "own",
      };
      // The writer is heard first; the planner opens a tab and drives it.
      yield* r.calling(actorOf(writer), r.tools.status({}));
      const said = yield* through(
        r.calling(actorOf(other), r.tools.open({ url: "https://a.test/" })),
      );
      const tab = /Opened tab (\S+):/.exec(said)?.[1] as string;
      const destinations = (id: string) =>
        Effect.gen(function* () {
          const view = yield* r.view(
            (each) => each.agents.length === 2 && each.tabs.some((one) => one.id === id),
          );
          return noteDestinations(
            view?.tabs.find((each) => each.id === id) as Parameters<typeof noteDestinations>[0],
            view?.agents ?? [],
          );
        });
      const planner = { to: "agent-other", title: "Project planner" };
      const writes = { to: "agent-writer", title: "Writer" };
      const matter = { title: "Matter's agent" };
      // The driver wins over the order in which Browser first heard of them.
      expect(yield* destinations(tab)).toEqual([planner, matter, writes]);
      // Taken over from it, and its page gone: still the agent that worked there.
      yield* r.pages.control(yield* handle(r, tab), "take");
      yield* r.until(tab, (each) => pageOf(each)?.driver.kind === "person");
      expect(yield* destinations(tab)).toEqual([planner, matter, writes]);
      r.core.emit({ type: "closed", handle: yield* handle(r, tab), reason: "closed" });
      yield* r.until(tab, (each) => each.page.state === "asleep");
      expect((yield* r.browser.tab(tab)).state.state).toBe("asleep");
      expect(yield* destinations(tab)).toEqual([planner, matter, writes]);
      const mine = yield* r.tab("https://b.test/");
      expect(yield* destinations(mine)).toEqual([matter, writes, planner]);
    }),
);

it.effect(
  "an agent outside Matter, or Matter's own, has no conversation here: its tab's notes go to Matter's agent",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const outside: CallAgent = {
        id: "outside-1",
        kind: "outside",
        session: "session-1",
        access: "own",
        name: "External caller",
      };
      const said = yield* through(
        r.calling(actorOf(outside), r.tools.open({ url: "https://a.test/" })),
      );
      const tab = /Opened tab (\S+):/.exec(said)?.[1] as string;
      const matterOwn: CallAgent = {
        id: "agent-claude",
        kind: "matter",
        name: "Matter's agent",
        access: "own",
      };
      yield* r.calling(actorOf(matterOwn), r.tools.status({}));
      // A quark's agent heard after them is listed: only it.
      yield* r.calling(actorOf(other), r.tools.status({}));
      const view = yield* r.view((each) => each.agents.length > 0);
      expect(view?.agents).toEqual([{ id: "agent-other", name: "Project planner" }]);
      expect(
        noteDestinations(
          view?.tabs.find((each) => each.id === tab) as Parameters<typeof noteDestinations>[0],
          [],
        ),
      ).toEqual([{ title: "Matter's agent" }]);
    }),
);

/** What a page's development build answers Browser's question of what draws a point. */
const answering =
  (answer: () => Record<string, unknown>) =>
  (sent: { method: string; params: Record<string, unknown> }) =>
    sent.method === "Runtime.evaluate" && String(sent.params.expression).includes("__reactFiber$")
      ? Effect.sync(answer)
      : undefined;
const asked = (r: BrowserRig) =>
  r.core.sent.filter(
    (each) =>
      each.method === "Runtime.evaluate" &&
      String(each.params.expression).includes("__reactFiber$"),
  );

it.effect(
  "on a local development page a note carries the component and its file and line its build names, as the page's own word; elsewhere nothing is asked",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      r.core.knobs.instead = answering(() => ({
        result: { value: { component: "CartRow", file: "/app/src/cart/Row.tsx", line: 42 } },
      }));
      const dev = yield* r.tab("http://localhost:5173/cart");
      const [note] = yield* Effect.andThen(addNote(r, dev, "Too tight"), notesOf(r, dev));
      expect(note?.source).toEqual({
        component: "CartRow",
        file: "/app/src/cart/Row.tsx",
        line: 42,
      });
      // Asked of the middle of the area, in the page's own world, within a moment.
      expect(asked(r).at(-1)?.params).toMatchObject({
        expression: expect.stringMatching(/\)\(220, 280\)$/),
        returnByValue: true,
        timeout: 500,
      });
      expect(asked(r).at(-1)?.params.contextId).toBeUndefined();
      expect((yield* r.browser.tab(dev)).notes[0]?.source).toEqual(note?.source);
      const { items } = yield* r.browser.notes.handoff(dev);
      expect(items[0]?.text).toContain(
        'Its development build said it shows: {"component":"CartRow","file":"/app/src/cart/Row.tsx","line":42}.',
      );
      // Any other page, a local network's name too, is never asked.
      const before = asked(r).length;
      for (const url of [
        "https://app.test/",
        "http://dev.localhost:3000/",
        "http://192.168.1.4:3000/",
      ]) {
        const id = yield* r.tab(url);
        const [elsewhere] = yield* Effect.andThen(addNote(r, id, "Here"), notesOf(r, id));
        expect(elsewhere?.source).toBeUndefined();
      }
      expect(asked(r)).toHaveLength(before);
    }),
);

it.effect(
  "a local page whose build throws, or answers what no note holds, gives its note no source",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const dev = yield* r.tab("http://127.0.0.1:8080/");
      const sourceOf = (answer: () => Record<string, unknown>) =>
        Effect.gen(function* () {
          r.core.knobs.instead = answering(answer);
          const notes = yield* Effect.andThen(addNote(r, dev, "This"), notesOf(r, dev));
          return notes.at(-1)?.source;
        });
      expect(
        yield* sourceOf(() => ({ result: {}, exceptionDetails: { text: "Uncaught" } })),
      ).toBeUndefined();
      expect(
        yield* sourceOf(() => ({ result: { value: { component: 7, file: ["x"] } } })),
      ).toBeUndefined();
      // A line without its file says nothing; what's too long for a note isn't kept.
      expect(yield* sourceOf(() => ({ result: { value: { component: "App", line: 3 } } }))).toEqual(
        {
          component: "App",
        },
      );
      expect(
        yield* sourceOf(() => ({ result: { value: { component: "A".repeat(201) } } })),
      ).toBeUndefined();
    }),
);

/** The page's metrics, at its own `scale`, its view `x`,`y` into the page,
 * inside a layout viewport at the page's top. */
const shows = (scale: number, x = 0, y = 0) => ({
  cssVisualViewport: {
    clientWidth: 390 / scale,
    clientHeight: 844 / scale,
    pageX: x,
    pageY: y,
    offsetX: x,
    offsetY: y,
    scale,
  },
  cssLayoutViewport: { pageX: 0, pageY: 0, clientWidth: 390 },
  layoutViewport: { clientWidth: 390 },
});

it.effect(
  "a note on a page zoomed in to its own scale 2, which Browser last read at 1, is of the area the person marked",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const id = yield* r.tab(APP);
      // Browser read the page at scale 1 as it loaded.
      yield* through(Effect.sleep("1 second"));
      // The person zoomed in since Browser last read the page.
      r.core.knobs.instead = ({ method }) =>
        method === "Page.getLayoutMetrics" ? Effect.succeed(shows(2)) : undefined;
      // The button, drawn twice its size at 200,400.
      const shown = { x: 200, y: 400, width: 320, height: 96 };
      const marked = yield* r.browser.notes.mark(id, shown);
      expect(marked).toEqual({ area: { x: 100, y: 200, width: 160, height: 48 }, at: AT });
      const { visit } = yield* r.browser.tab(id);
      yield* r.browser.notes.add(id, { comment: "This", ...marked, visit });
      expect(r.core.captures.at(-1)?.command.rect).toEqual(shown);
      expect((yield* notesOf(r, id)).map((note) => note.area)).toEqual([marked.area]);
    }),
);

it.effect(
  "a note whose page's view moved before it was kept is carried to where that part of the page is, and its source is asked where the page's script measures",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      // A development page on this computer, whose build says what draws a point.
      const id = yield* r.tab("http://127.0.0.1:5173/");
      let view = shows(2);
      r.core.knobs.instead = ({ method }) =>
        method === "Page.getLayoutMetrics" ? Effect.succeed(view) : undefined;
      const marked = yield* r.browser.notes.mark(id, { x: 200, y: 400, width: 320, height: 96 });
      // Moved 30,30 into the page before the person kept the note.
      view = shows(2, 30, 30);
      const { visit } = yield* r.browser.tab(id);
      yield* r.browser.notes.add(id, { comment: "This", ...marked, visit });
      expect((yield* notesOf(r, id)).map((note) => note.area)).toEqual([
        { x: 70, y: 170, width: 160, height: 48 },
      ]);
      expect(r.core.captures.at(-1)?.command.rect).toEqual({
        x: 140,
        y: 340,
        width: 320,
        height: 96,
      });
      // The view's 150,194 is the layout viewport's 180,224.
      const asked = r.core.sent.filter(
        (each) =>
          each.method === "Runtime.evaluate" && String(each.params.expression).includes("__vue"),
      );
      expect(String(asked.at(-1)?.params.expression)).toContain("(180, 224)");
    }),
);
