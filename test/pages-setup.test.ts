// How a page is set up and what it says of itself beyond its content: set up
// as Chrome before it loads, on Matter's glass, gone back where it was when
// another window draws it; its passkey request and full screen said on its
// tab; Browser's shortcuts and menu kept Browser's.
import { expect, it } from "@effect/vitest";
import { type WebContextMenu, WebFailed } from "@matter/sdk";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import {
  FULLSCREEN_EXIT,
  FULLSCREEN_OFF,
  FULLSCREEN_ON,
  PAGE_WHITE,
  PASSKEY_ASKED,
  PASSKEY_ENDED,
  PASSKEY_STOP,
} from "../src/devtools/guards.js";
import { agent, codeOf, PERSON, PROFILE, type Rig, rig, through } from "./rig.js";

/** The page says something to Browser, as its guard scripts do, in its console. */
const say = (r: Rig, handle: string, what: string) =>
  r.core.emit({
    type: "cdp",
    handle,
    method: "Runtime.consoleAPICalled",
    params: { type: "debug", args: [{ type: "string", value: what }] },
  });

/** What an agent reads of the page's console from the start. */
const consoleOf = (r: Rig, handle: string) => {
  const own = agent("own");
  return r.calling(own, r.pages.logs(handle, own, 0)).pipe(Effect.map((logs) => logs.console));
};

it.effect(
  "a read waiting on a page's setup ends with its call: a snapshot, a picture and the logs",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const own = agent("own");
      // Matter never applies its directives: its setup waits.
      r.core.knobs.configuring = Effect.never;
      const handle = yield* r.pages.create({
        profile: PROFILE,
        url: "https://a.test/",
        agent: own,
      });
      const reads: Fiber.Fiber<unknown, unknown>[] = [
        yield* Effect.forkChild(r.calling(own, r.pages.snapshot(handle, {}, own))),
        yield* Effect.forkChild(r.calling(own, r.pages.capture(handle, own))),
        yield* Effect.forkChild(r.calling(own, r.pages.logs(handle, own, 0))),
      ];
      yield* r.heard(handle);
      for (const read of reads) {
        expect(read.pollUnsafe()).toBeUndefined();
        yield* Fiber.interrupt(read);
        const exit = yield* Fiber.await(read);
        expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true);
      }
    }),
);

it.effect("what a page downloads is heard of and not kept, in a guest made anew too", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.made("https://a.test/");
    r.core.moved(handle);
    yield* r.heard(handle);
    const asked = () => r.core.sent.filter((each) => each.method === "Network.enable");
    yield* r.until(handle, (state) => !state.loading && asked().length === 2);
    for (const { params } of asked())
      expect(params).toEqual({
        maxTotalBufferSize: 0,
        maxResourceBufferSize: 0,
        maxPostDataSize: 1,
      });
  }),
);

it.effect("a page whose guest Matter makes anew goes back where it was", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.made("https://a.test/");
    const before = (yield* r.state(handle)).document;
    r.core.moved(handle);
    // Its guest drawn anew, then the page it went back to, loaded.
    const drawn = r.core.page(handle).state.document;
    yield* r.until(
      handle,
      (state) =>
        state.document !== undefined &&
        state.document !== before &&
        state.document !== drawn &&
        !state.loading,
    );
    expect(r.core.page(handle).url).toBe("https://a.test/");
    expect((yield* r.state(handle)).url).toBe("https://a.test/");
  }),
);

it.effect(
  "a page is set up as Chrome before it first loads: its client hints and window.chrome",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      yield* r.made();
      const first = (method: string) => r.core.order.indexOf(`send ${method}`);
      expect(first("Page.addScriptToEvaluateOnNewDocument")).toBeGreaterThanOrEqual(0);
      expect(first("Page.addScriptToEvaluateOnNewDocument")).toBeLessThan(first("Page.navigate"));
    }),
);

it.effect("every page, open or to come, gets the script that paints a plain page white, once", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const open = yield* r.made();
    const scripts = (handle: string) =>
      r.core.sent.filter(
        (each) =>
          each.handle === handle &&
          each.method === "Page.addScriptToEvaluateOnNewDocument" &&
          each.params.source === PAGE_WHITE,
      );
    expect(scripts(open)).toHaveLength(1);
    // Matter's theme changing changes nothing of it.
    yield* r.pages.setTheme("#101014");
    expect(scripts(open)).toHaveLength(1);
    expect(scripts(yield* r.made())).toHaveLength(1);
  }),
);

it.effect(
  "a page's passkey request shows on its tab at once, stays out of its logs, and the person's other way ends it",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.made();
      say(r, handle, PASSKEY_ASKED);
      yield* r.heard(handle);
      expect((yield* r.state(handle)).passkey).toBe(true);
      expect(yield* through(consoleOf(r, handle))).toEqual([]);
      yield* r.pages.passkeyElsewhere(handle, PERSON);
      expect(String(r.core.sent.at(-1)?.params.expression)).toContain(PASSKEY_STOP);
      say(r, handle, PASSKEY_ENDED);
      yield* r.heard(handle);
      expect((yield* r.state(handle)).passkey).toBeUndefined();
    }),
);

it.effect(
  "a page leaves Browser's shortcuts to Browser: Matter takes them from it, and each comes back as Browser's",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.made();
      const mac = process.platform === "darwin";
      expect(r.core.page(handle).directives.shortcuts).toContainEqual(
        mac ? { key: "l", meta: true } : { key: "l", ctrl: true },
      );
      r.core.emit({
        type: "shortcut",
        handle,
        key: "L",
        meta: mac,
        ctrl: !mac,
        alt: false,
        shift: false,
      });
      const events = yield* r.happened((all) => all.some((each) => each.type === "shortcut"));
      expect(events.filter((event) => event.type === "shortcut")).toEqual([
        { type: "shortcut", handle, shortcut: "address" },
      ]);
    }),
);

it.effect(
  "the person's right-click comes back as Browser's menu, with only what was clicked, and its edits are the page's own",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.made();
      const raw: WebContextMenu = {
        linkURL: "",
        linkText: "",
        mediaType: "none",
        srcURL: "",
        selectionText: "helo",
        isEditable: true,
        misspelledWord: "helo",
        dictionarySuggestions: ["hello", "help"],
        editFlags: {
          canCut: false,
          canCopy: true,
          canPaste: true,
          canSelectAll: false,
          canUndo: false,
          canRedo: false,
        },
      };
      // One for a page that's gone is nobody's.
      r.core.emit({ type: "context-menu", handle: "gone", at: { x: 1, y: 1 }, ...raw });
      r.core.emit({ type: "context-menu", handle, at: { x: 40, y: 60 }, ...raw });
      const events = yield* r.happened((all) => all.some((each) => each.type === "context-menu"));
      expect(events.filter((event) => event.type === "context-menu")).toEqual([
        {
          type: "context-menu",
          handle,
          menu: {
            at: { x: 40, y: 60 },
            selection: "helo",
            // Paste isn't Browser's menu's: ⌘V in the page pastes.
            editable: { misspelled: "helo", suggestions: ["hello", "help"], can: ["copy"] },
          },
        },
      ]);
      const keys = () =>
        r.core.sent
          .filter((each) => each.method.startsWith("Input."))
          .map((each) => [each.method, each.params.text]);
      // The page's own edits run in the page, as the person's; no DevTools
      // editing command.
      yield* r.pages.edit(handle, "copy", PERSON);
      expect(
        r.core.sent.filter((each) => String(each.params.expression).includes("execCommand")).at(-1)
          ?.params,
      ).toMatchObject({ userGesture: true });
      expect(keys()).toEqual([]);
      // A suggestion takes the place of the misspelled word the right-click chose.
      const page = r.core.page(handle);
      page.selected = ["helo"];
      yield* r.pages.edit(handle, { word: "hello", replacing: "helo" }, PERSON);
      expect(keys()).toEqual([["Input.insertText", "hello"]]);
      // Where the right-click chose nothing, the word at the caret is chosen.
      page.selected = ["", "helo"];
      yield* r.pages.edit(handle, { word: "hello", replacing: "helo" }, PERSON);
      expect(keys().slice(1)).toEqual([["Input.insertText", "hello"]]);
      // A word that isn't there any more is left alone.
      page.selected = ["", "other"];
      expect(
        yield* codeOf(r.pages.edit(handle, { word: "hello", replacing: "helo" }, PERSON)),
      ).toBe("WEB_EDIT_MOVED");
      expect(keys().filter(([method]) => method === "Input.insertText")).toHaveLength(2);
    }),
);

it.effect(
  "a page in full screen says so on its tab, until it leaves, Browser ends it, or a new page comes",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.made();
      say(r, handle, FULLSCREEN_ON);
      yield* r.heard(handle);
      expect((yield* r.state(handle)).fullscreen).toBe(true);
      // Browser's word, never the page's log.
      expect(yield* through(consoleOf(r, handle))).toEqual([]);
      say(r, handle, FULLSCREEN_OFF);
      yield* r.heard(handle);
      expect((yield* r.state(handle)).fullscreen).toBeUndefined();
      say(r, handle, FULLSCREEN_ON);
      yield* r.heard(handle);
      yield* r.pages.exitFullscreen(handle, PERSON);
      expect(String(r.core.sent.at(-1)?.params.expression)).toContain(FULLSCREEN_EXIT);
      // A new document starts out of full screen.
      r.core.wander(handle, "https://b.test/");
      yield* r.until(handle, (state) => state.url === "https://b.test/");
      expect((yield* r.state(handle)).fullscreen).toBeUndefined();
    }),
);

it.effect(
  "a page says itself again only when what it says changed: DevTools events that change nothing of it publish nothing",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.made();
      let said = 0;
      const watching = yield* r.pages.changes(handle).pipe(
        Stream.runForEach(() =>
          Effect.sync(() => {
            said += 1;
          }),
        ),
        Effect.forkChild({ startImmediately: true }),
      );
      yield* r.heard(handle);
      const before = said;
      // A busy page: events Browser keeps nothing of, and a request still on its way.
      for (let n = 0; n < 50; n++) {
        r.core.emit({
          type: "cdp",
          handle,
          method: "Network.dataReceived",
          params: { requestId: "q" },
        });
        r.core.emit({ type: "cdp", handle, method: "Page.frameResized", params: {} });
      }
      r.core.emit({
        type: "cdp",
        handle,
        method: "Network.requestWillBeSent",
        params: {
          requestId: "q1",
          request: { method: "GET", url: "https://a.test/x" },
          type: "XHR",
        },
      });
      // What changes what the page says of itself is said, once.
      say(r, handle, FULLSCREEN_ON);
      yield* r.until(handle, (state) => state.fullscreen === true);
      // The barrier's own word (the page's sound) is one more.
      yield* r.heard(handle);
      expect(said - before).toBe(2);
      yield* Fiber.interrupt(watching);
    }),
);

it.effect(
  "a page whose guest is drawn anew before its first load commits still goes to its address, never left blank and loading",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      let first = true;
      // The first navigation is on its way as Matter draws the guest anew (a
      // window restoring at a restart, the place that asks moving).
      r.core.knobs.instead = (sent) => {
        if (sent.method !== "Page.navigate" || !first) return undefined;
        first = false;
        r.core.moved(sent.handle);
        return Effect.succeed({ frameId: "main" });
      };
      const handle = yield* r.pages.create({ profile: PROFILE, url: "https://a.test/" });
      yield* r.until(handle, (state) => state.url === "https://a.test/" && !state.loading);
      expect(r.core.page(handle).url).toBe("https://a.test/");
    }),
);

const SILENT = "https://slow.test/";

/** A new tab whose address has a server that never answers: Chromium answers
 * its navigation only once another, or a stop, takes its place. */
const silentTab = (agents = false) =>
  Effect.gen(function* () {
    const r = yield* rig;
    let ended = Deferred.makeUnsafe<{ errorText: string }>();
    r.core.knobs.instead = ({ handle, method, params }) => {
      if (method === "Page.navigate" || method === "Page.stopLoading")
        Deferred.doneUnsafe(ended, Effect.succeed({ errorText: "net::ERR_ABORTED" }));
      if (method !== "Page.navigate" || params.url !== SILENT) return undefined;
      r.core.emit({ type: "navigation", handle, phase: "start", url: SILENT });
      ended = Deferred.makeUnsafe();
      return Deferred.await(ended);
    };
    const own = agent("own");
    const handle = yield* r.pages.create({
      profile: PROFILE,
      url: SILENT,
      ...(agents ? { agent: own } : {}),
    });
    const wentTo = () =>
      r.core.sent.filter((each) => each.method === "Page.navigate").map(({ params }) => params.url);
    yield* TestClock.adjust("1 second");
    expect(wentTo()).toEqual([SILENT]);
    return { r, own, handle, wentTo, ended: () => ended };
  });

it.effect("the person goes elsewhere from a new tab whose server never answers", () =>
  Effect.gen(function* () {
    // Their own tab, and one an agent opened, which they take.
    for (const agents of [false, true]) {
      const { r, handle, wentTo } = yield* silentTab(agents);
      yield* r.pages.go(handle, { kind: "url", url: "https://b.test/" }, PERSON);
      yield* r.until(handle, (state) => state.url === "https://b.test/" && !state.loading);
      expect(wentTo()).toEqual([SILENT, "https://b.test/"]);
      expect((yield* r.state(handle)).failed).toBeUndefined();
      // Set up once, its directives applied before it first went anywhere.
      yield* r.pages.picture(handle);
      const { order } = r.core;
      expect(order.filter((each) => each === "send Page.enable")).toHaveLength(1);
      const directed = order.findIndex((each) => each.startsWith("configure "));
      expect(directed).toBeGreaterThanOrEqual(0);
      expect(directed).toBeLessThan(order.indexOf("send Page.navigate"));
    }
  }),
);

it.effect("the person stops a new tab whose server never answers, however often drawn anew", () =>
  Effect.gen(function* () {
    // The address it opened with, or the one they typed next.
    for (const next of [undefined, "https://slow.test/next"]) {
      const { r, handle, wentTo } = yield* silentTab();
      const { instead } = r.core.knobs;
      r.core.knobs.instead = (sent) => {
        const answer = instead(sent);
        return sent.params.url === next && next ? Effect.never : answer;
      };
      if (next) yield* r.pages.go(handle, { kind: "url", url: next }, PERSON);
      yield* TestClock.adjust("1 second");
      yield* r.pages.go(handle, { kind: "stop" }, PERSON);
      yield* r.until(handle, (state) => !state.loading);
      r.core.moved(handle);
      yield* r.pages.picture(handle);
      expect(wentTo()).toEqual(next ? [SILENT, next] : [SILENT]);
    }
  }),
);

it.effect("a new tab the person left hears nothing more of the address it opened with", () =>
  Effect.gen(function* () {
    const { r, handle, ended } = yield* silentTab();
    const { instead } = r.core.knobs;
    const first = ended();
    // The first server's connection fails just as the next is asked, which is slow.
    r.core.knobs.instead = (sent) => {
      if (sent.method !== "Page.navigate") return instead(sent);
      r.core.knobs.instead = () => undefined;
      Deferred.doneUnsafe(first, Effect.succeed({ errorText: "net::ERR_CONNECTION_TIMED_OUT" }));
      return Effect.never;
    };
    yield* r.pages.go(handle, { kind: "url", url: "https://b.test/" }, PERSON);
    yield* r.pages.picture(handle);
    expect((yield* r.state(handle)).failed).toBeUndefined();
  }),
);

it.effect("a set-up tried again doesn't go where the person stopped the page from going", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const again = yield* Deferred.make<void>();
    let enables = 0;
    r.core.knobs.instead = ({ method }) => {
      // Matter moved the guest's revision as it was sent off; its set-up starts over, slowly.
      if (method === "Page.navigate")
        return Effect.fail(new WebFailed({ reason: "WEB_STALE_REVISION", description: "Moved." }));
      if (method === "Page.enable" && ++enables === 2)
        return Deferred.await(again).pipe(Effect.as({}));
      return undefined;
    };
    const handle = yield* r.pages.create({ profile: PROFILE, url: "https://a.test/" });
    yield* TestClock.adjust("100 millis");
    r.core.said(handle, {});
    yield* TestClock.adjust("100 millis");
    expect(enables).toBe(2);
    yield* r.pages.go(handle, { kind: "stop" }, PERSON);
    yield* Deferred.succeed(again, undefined);
    yield* r.pages.picture(handle);
    expect(r.core.sent.filter((each) => each.method === "Page.navigate")).toHaveLength(1);
  }),
);

it.effect("agents, and all else the person does, wait for a new tab's silent server", () =>
  Effect.gen(function* () {
    const { r, own, handle, wentTo } = yield* silentTab(true);
    const waits: readonly Effect.Effect<unknown, unknown>[] = [
      r.calling(own, r.pages.snapshot(handle, {}, own)),
      r.calling(own, r.pages.navigate(handle, { kind: "url", url: "https://b.test/" }, own)),
      r.pages.go(handle, { kind: "reload" }, PERSON),
      r.pages.picture(handle),
    ];
    const fibers = yield* Effect.forEach(waits, (each) => Effect.forkChild(Effect.exit(each)));
    yield* TestClock.adjust("60 seconds");
    for (const fiber of fibers) expect(fiber.pollUnsafe()).toBeUndefined();
    expect(wentTo()).toEqual([SILENT]);
    yield* Fiber.interruptAll(fibers);
  }),
);

it.effect(
  "a page whose revision moves while setup is in flight retries on the new revision without duplicating init scripts",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      let bumped = false;
      r.core.knobs.instead = (sent) => {
        if (sent.method !== "Runtime.evaluate" || bumped) return undefined;
        bumped = true;
        const page = r.core.page(sent.handle);
        page.state = { ...page.state, revision: "r-bumped", document: "blank.2" };
        r.core.emit({ type: "state", state: structuredClone(page.state) });
        return Effect.fail(
          new WebFailed({
            reason: "WEB_STALE_REVISION",
            description: "The page has changed since it was read.",
          }),
        );
      };
      const handle = yield* r.pages.create({ profile: PROFILE, url: "https://a.test/" });
      yield* r.until(handle, (state) => state.url === "https://a.test/" && !state.loading);
      expect(r.core.page(handle).url).toBe("https://a.test/");
      const scripts = r.core.sent.filter(
        (each) => each.handle === handle && each.method === "Page.addScriptToEvaluateOnNewDocument",
      );
      expect(scripts).toHaveLength(2);
    }),
);

/** The page logs `args`, as DevTools tells it. */
const logs = (r: Rig, handle: string, ...args: object[]) =>
  r.core.emit({
    type: "cdp",
    handle,
    method: "Runtime.consoleAPICalled",
    params: { type: "log", args },
  });
const OBJECT = { type: "object", description: "Object", objectId: "7.1.1" };
/** The commands that had the page let go of what it logged. */
const lettingGo = (r: Rig) =>
  r.core.sent.filter((each) => each.method === "Runtime.releaseObjectGroup");

it.effect("a page is asked for the one stack frame Browser reads, once its console is heard", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    let hears = false;
    const asked: unknown[] = [];
    r.core.knobs.instead = ({ method, params }) => {
      if (method === "Runtime.enable")
        return Effect.yieldNow.pipe(
          Effect.andThen(
            Effect.sync(() => {
              hears = true;
              return {};
            }),
          ),
        );
      if (method !== "Runtime.setMaxCallStackSizeToCapture") return undefined;
      // Chromium refuses it before then, which would fail the page's set-up.
      return Effect.sync(() => {
        asked.push({ ...params, hears });
        return {};
      });
    };
    yield* r.made();
    expect(asked).toEqual([{ size: 1, hears: true }]);
  }),
);

it.effect("a page lets go of the objects it logged, once for all it logged in a second", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.made();
    // Words hold nothing in the page.
    logs(r, handle, { type: "string", value: "ready" });
    yield* r.heard(handle);
    yield* TestClock.adjust("5 seconds");
    expect(lettingGo(r)).toHaveLength(0);
    for (let n = 0; n < 50; n += 1) logs(r, handle, { type: "string", value: "state" }, OBJECT);
    yield* r.heard(handle);
    expect(lettingGo(r)).toHaveLength(0);
    yield* TestClock.adjust("1 second");
    expect(lettingGo(r)).toMatchObject([{ handle, params: { objectGroup: "console" } }]);
    yield* TestClock.adjust("5 seconds");
    expect(lettingGo(r)).toHaveLength(1);
    // An error nobody caught is held as a logged one is; a refusal ends nothing.
    r.core.knobs.instead = ({ method }) =>
      method === "Runtime.releaseObjectGroup" ? Effect.die("target closed") : undefined;
    for (const count of [2, 3]) {
      r.core.emit({
        type: "cdp",
        handle,
        method: "Runtime.exceptionThrown",
        params: { exceptionDetails: { text: "Uncaught", exception: OBJECT } },
      });
      yield* r.heard(handle);
      yield* TestClock.adjust("1 second");
      expect(lettingGo(r)).toHaveLength(count);
    }
  }),
);

it.effect(
  "a page too busy to let go is asked once, still heard, and never has the command taken back",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      let cancelled = false;
      r.core.knobs.instead = ({ method }) =>
        method === "Runtime.releaseObjectGroup"
          ? Effect.never.pipe(
              Effect.onInterrupt(() =>
                Effect.sync(() => {
                  cancelled = true;
                }),
              ),
            )
          : undefined;
      const scope = yield* Scope.make();
      const handle = yield* r.made().pipe(Scope.provide(scope));
      for (let n = 0; n < 3; n += 1) {
        logs(r, handle, OBJECT);
        yield* r.heard(handle);
        yield* TestClock.adjust("2 seconds");
      }
      expect(lettingGo(r)).toHaveLength(1);
      // Its next document is asked anew: the last one's objects went with it.
      r.core.wander(handle, "https://a.test/next");
      yield* r.until(handle, (state) => state.url === "https://a.test/next" && !state.loading);
      logs(r, handle, OBJECT);
      yield* r.heard(handle);
      yield* TestClock.adjust("1 second");
      expect(lettingGo(r)).toHaveLength(2);
      yield* Scope.close(scope, Exit.void);
      expect(cancelled).toBe(false);
    }),
);

it.effect(
  "pages one after the other, each logging, are asked at their own pace and no oftener",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.made();
      for (const at of [1, 2, 3, 4]) {
        logs(r, handle, OBJECT);
        yield* r.heard(handle);
        yield* TestClock.adjust("200 millis");
        r.core.wander(handle, `https://a.test/${at}`);
        yield* r.until(handle, (state) => state.url === `https://a.test/${at}` && !state.loading);
      }
      // What the pages gone by asked for ends; the last is asked once a second.
      for (let n = 0; n < 20; n += 1) {
        logs(r, handle, OBJECT);
        yield* r.heard(handle);
        yield* TestClock.adjust("100 millis");
      }
      const before = lettingGo(r).length;
      for (let n = 0; n < 50; n += 1) {
        logs(r, handle, OBJECT);
        yield* r.heard(handle);
        yield* TestClock.adjust("100 millis");
      }
      expect(lettingGo(r).length - before).toBeLessThanOrEqual(5);
    }),
);
