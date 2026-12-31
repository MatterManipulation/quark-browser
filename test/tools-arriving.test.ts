// Where an agent's open or navigation arrives at an app that loads before it
// has drawn: it is waited for, and where it went, or what it asked, meanwhile
// is answered as at any arrival.
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { type BrowserRig, browserRig } from "./browser-rig.js";
import { A, agent, B, codeOf, through } from "./rig.js";
import { open } from "./tools-rig.js";

const own = agent("own");
const LATE = 'button "Act 11"';

/** Pages that ask for their rows as they load, and what comes of it 400 ms later. */
const apps = Effect.gen(function* () {
  const r = yield* browserRig;
  const rowsOf = { url: "https://a.test/rows", method: "GET" };
  const app = {
    /** The buttons the page shows. */
    rows: 0,
    asks: true,
    /** How often the page was read. */
    reads: 0,
    /** Its dialog holds it: it answers nothing. */
    held: false,
    next: (handle: string): Effect.Effect<void> =>
      Effect.sync(() => {
        app.rows = 12;
        const params = { requestId: "rows", type: "Fetch", response: { ...rowsOf, status: 200 } };
        r.core.emit({ type: "cdp", handle, method: "Network.responseReceived", params });
      }),
  };
  r.core.knobs.instead = ({ method }) => {
    if (app.held) return Effect.never;
    if (method !== "Accessibility.getFullAXTree") return undefined;
    app.reads += 1;
    const shown = Array.from({ length: app.rows }, (_, at) => `n${at}`);
    const root = { nodeId: "1", role: { value: "RootWebArea" }, childIds: shown };
    const buttons = shown.map((nodeId, at) => ({
      nodeId,
      parentId: "1",
      role: { value: "button" },
      name: { value: `Act ${at}` },
      backendDOMNodeId: 100 + at,
    }));
    return Effect.succeed({ nodes: [root, ...buttons] });
  };
  r.core.knobs.after = ({ handle, method }) =>
    Effect.gen(function* () {
      if (method !== "Page.navigate" || !app.asks) return;
      const params = { requestId: "rows", type: "Fetch", request: rowsOf };
      r.core.emit({ type: "cdp", handle, method: "Network.requestWillBeSent", params });
      yield* Effect.sleep(400).pipe(
        Effect.andThen(Effect.suspend(() => app.next(handle))),
        Effect.forkDetach,
      );
    });
  return { r, app };
});

/** `work`, failing where it waits on a page that never answers. */
const inTime = <A, E, R>(work: Effect.Effect<A, E, R>) => work.pipe(Effect.timeout(20_000));

const goTo = (r: BrowserRig, tab: string, actor = own) =>
  r.calling(actor, r.tools.navigate({ tab, to: "https://a.test/next" }));

it.effect(
  "an open or a navigation waits for a page with next to nothing on it to draw what it asked for, and for no other",
  () =>
    Effect.gen(function* () {
      const { r, app } = yield* apps;
      const { tab, text } = yield* open(r, own);
      expect(text).toContain(LATE);
      app.rows = 0;
      expect(yield* through(goTo(r, tab))).toContain(LATE);
      // One that shows its page already is read once, whatever it still asks for.
      app.reads = 0;
      expect((yield* open(r, own)).text).toContain(LATE);
      expect(app.reads).toBe(1);
      // So is a small page that waits for nothing.
      Object.assign(app, { rows: 1, reads: 0, asks: false });
      expect((yield* open(r, own)).text).toContain('button "Act 0"');
      expect(app.reads).toBe(1);
    }),
);

it.effect(
  "a page that goes on to a site the person blocked or hasn't allowed, as it is waited for, stops there: the open or navigation says so",
  () =>
    Effect.gen(function* () {
      for (const [actor, code] of [
        [own, "WEB_SITE_DENIED"],
        [agent("decides"), "WEB_SITE_NEEDS_CONSENT"],
      ] as const) {
        const { r, app } = yield* apps;
        const profile = (yield* r.browser.defaultProfile).id;
        yield* r.pages.answer(profile, A, "agents", true);
        if (code === "WEB_SITE_DENIED") yield* r.pages.answer(profile, B, "agents", false);
        app.next = (handle) => Effect.sync(() => r.core.wander(handle, "https://b.test/"));
        const opening = r.calling(actor, r.tools.open({ url: "https://a.test/" }));
        expect(yield* through(codeOf(opening)), `open ${code}`).toBe(code);
        app.rows = 12;
        const { tab } = yield* open(r, actor);
        app.rows = 0;
        expect(yield* through(codeOf(goTo(r, tab, actor))), `navigate ${code}`).toBe(code);
      }
    }),
);

it.effect(
  "a page that goes on to another as it is waited for is read once that one has loaded",
  () =>
    Effect.gen(function* () {
      const { r, app } = yield* apps;
      app.next = (handle) =>
        Effect.gen(function* () {
          r.core.wander(handle, "https://a.test/slow");
          yield* Effect.sleep(700);
          app.rows = 12;
          r.core.emit({ type: "cdp", handle, method: "Page.loadEventFired", params: {} });
        });
      const { tab, text } = yield* open(r, own);
      expect(text).toContain("https://a.test/slow");
      expect(text).toContain(LATE);
      app.rows = 0;
      const next = yield* through(goTo(r, tab));
      expect(next).toContain("https://a.test/slow");
      expect(next).toContain(LATE);
    }),
);

it.effect(
  "a dialog a page opens as it is waited for is said at once, with the page as it was read before: it answers nothing more",
  () =>
    Effect.gen(function* () {
      const { r, app } = yield* apps;
      app.rows = 1;
      app.next = (handle) =>
        Effect.sync(() => {
          app.held = true;
          const params = { type: "alert", message: "Welcome" };
          r.core.emit({ type: "cdp", handle, method: "Page.javascriptDialogOpening", params });
        });
      const said = 'An alert dialog waits: "Welcome". Answer it with dialog.';
      const { text } = yield* inTime(open(r, own));
      expect(text).toContain('button "Act 0"');
      expect(text).toContain(said);
      app.held = false;
      app.asks = false;
      const { tab } = yield* open(r, own);
      app.asks = true;
      const next = yield* through(inTime(goTo(r, tab)));
      expect(next).toContain('button "Act 0"');
      expect(next).toContain(said);
    }),
);
