// Where a navigation goes and what it answers: the page it reached, a load
// that failed, a download, or the page staying; and a page whose setup
// failed is set up again by the next that needs it.
import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { agent, codeOf, PERSON, PROFILE, type Rig, rig, through } from "./rig.js";

/** Where the page was sent and when it was stopped, in order, since `from`. */
const sentSince = (r: Rig, from: number) =>
  r.core.sent
    .slice(from)
    .flatMap((each) =>
      each.method === "Page.navigate"
        ? [String(each.params.url)]
        : each.method === "Page.stopLoading"
          ? ["stop"]
          : [],
    );

/** The agent that works on its own goes to `url` on the page. */
const going = (r: Rig, handle: string, url: string) => {
  const own = agent("own");
  return r.calling(own, r.pages.navigate(handle, { kind: "url", url }, own));
};

it.effect(
  "a navigation answers with the page it reached: its own title, and its status when the server failed",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.opened(agent("own"));
      expect(yield* through(going(r, handle, "https://b.test/"))).toEqual({
        outcome: "page",
        url: "https://b.test/",
        title: "b.test",
      });
      expect(yield* through(going(r, handle, "https://c.test/500"))).toMatchObject({
        outcome: "page",
        title: "c.test",
        status: 500,
      });
    }),
);

it.effect("Back is off at a page's first address: only its blank start is before it", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const own = agent("own");
    const handle = yield* r.opened(own);
    const goes = (kind: "back" | "forward") =>
      through(codeOf(r.calling(own, r.pages.navigate(handle, { kind }, own))));
    const { url: first, canGoBack } = yield* r.state(handle);
    expect(canGoBack).toBe(false);
    expect(yield* goes("back")).toBe("WEB_NO_HISTORY");
    // The page's own history is as it was: there and back, and no further.
    yield* through(going(r, handle, "https://b.test/"));
    expect(yield* r.state(handle)).toMatchObject({ canGoBack: true, canGoForward: false });
    yield* through(r.calling(own, r.pages.navigate(handle, { kind: "back" }, own)));
    expect(yield* r.state(handle)).toMatchObject({
      url: first,
      canGoBack: false,
      canGoForward: true,
    });
    expect((yield* r.state(handle)).url).not.toBe("about:blank");
  }),
);

it.effect("a navigation that failed fails only itself: the next isn't told its error", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(agent("own"));
    expect(yield* through(codeOf(going(r, handle, "https://fail.test/")))).toBe("WEB_LOAD_FAILED");
    expect(yield* through(going(r, handle, "https://c.test/"))).toMatchObject({
      outcome: "page",
      title: "c.test",
    });
  }),
);

it.effect("an agent's reload of a page that failed to load needs what going there does", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    yield* r.pages.answer(PROFILE.id, "https://fail.test:443", "agents", false);
    const fails = "https://fail.test/";
    // A tab that never showed a page, and one that shows another site's.
    const fresh = yield* r.pages.create({ profile: PROFILE, url: fails });
    const shown = yield* r.made();
    yield* r.pages.go(shown, { kind: "url", url: fails }, PERSON);
    for (const handle of [fresh, shown]) {
      yield* r.until(handle, (state) => state.failed !== undefined);
      const { document } = yield* r.state(handle);
      const own = agent("own");
      const reload = r.calling(own, r.pages.navigate(handle, { kind: "reload" }, own));
      expect(yield* through(codeOf(reload))).toBe("WEB_SITE_DENIED");
      const after = yield* r.state(handle);
      expect(after.document).toBe(document);
      expect(after.driver.kind).not.toBe("agent");
    }
  }),
);

it.effect("a navigation that turns into a download says so, and the page stays as it was", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(agent("own"));
    expect(yield* through(going(r, handle, "https://a.test/report.csv"))).toEqual({
      outcome: "download",
      name: "report.csv",
      url: "https://a.test/",
    });
  }),
);

it.effect("a navigation that loads nothing in the page's place says the page stayed", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(agent("own"));
    // The page holds it: nothing commits, nothing fails.
    r.core.knobs.instead = ({ method }) =>
      method === "Page.navigate" ? Effect.succeed({ frameId: "main" }) : undefined;
    expect(yield* through(going(r, handle, "https://b.test/"))).toMatchObject({
      outcome: "stayed",
      url: "https://a.test/",
    });
  }),
);

it.effect("Back in a web app reaches the page before at once, though no document comes", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(agent("own"));
    const page = r.core.page(handle);
    page.history = ["https://a.test/", "https://a.test/mail/1"];
    page.index = 1;
    r.core.emit({ type: "cdp", handle, method: "Page.loadEventFired", params: {} });
    yield* r.until(handle, (state) => state.url === "https://a.test/mail/1");
    r.core.knobs.instead = ({ method, params }) => {
      if (method !== "Page.navigateToHistoryEntry") return undefined;
      page.index = Number(params.entryId);
      r.core.emit({ type: "cdp", handle, method: "Page.navigatedWithinDocument", params: {} });
      return Effect.succeed({});
    };
    const own = agent("own");
    const back = through(r.calling(own, r.pages.navigate(handle, { kind: "back" }, own)));
    const asked = yield* Clock.currentTimeMillis;
    expect(yield* back).toMatchObject({ outcome: "page", url: "https://a.test/" });
    expect((yield* Clock.currentTimeMillis) - asked).toBeLessThan(1_000);
  }),
);

it.effect(
  "an address of its own that a page moves to meanwhile is not where a navigation went",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.opened(agent("own"));
      // The page holds it (it asks before leaving, say), and moves in its document.
      r.core.knobs.instead = ({ method }) => {
        if (method !== "Page.navigate") return undefined;
        const page = r.core.page(handle);
        page.history = [...page.history, "https://a.test/draft"];
        page.index = page.history.length - 1;
        r.core.emit({ type: "cdp", handle, method: "Page.navigatedWithinDocument", params: {} });
        return Effect.succeed({ frameId: "main" });
      };
      expect(yield* through(going(r, handle, "https://b.test/"))).toEqual({
        outcome: "stayed",
        url: "https://a.test/draft",
      });
    }),
);

it.effect("navigation retries an attached page whose earlier setup failed", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    let refusing = true;
    r.core.knobs.refuses = () => refusing;
    const handle = yield* r.pages.create({ profile: PROFILE, url: "https://a.test/" });
    yield* r.heard(handle);
    // What reads the page waits for its setup, and fails with it.
    expect(yield* Effect.flip(r.pages.picture(handle))).toMatchObject({
      reason: "WEB_BAD_DIRECTIVES",
    });
    refusing = false;
    yield* r.pages.go(handle, { kind: "url", url: "https://a.test/next" }, PERSON);
    expect(r.core.page(handle).url).toBe("https://a.test/next");
  }),
);

it.effect(
  "the person's address answers once the page was told: Stop and another address go while the first still loads",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.made();
      const from = r.core.sent.length;
      // A server that never answers: Chromium says nothing of the navigation.
      r.core.knobs.instead = ({ method, params }) =>
        method === "Page.navigate" && params.url === "https://slow.test/"
          ? Effect.never
          : undefined;
      yield* r.pages.go(handle, { kind: "url", url: "https://slow.test/" }, PERSON);
      yield* r.pages.go(handle, { kind: "stop" }, PERSON);
      yield* r.pages.go(handle, { kind: "url", url: "https://slow.test/" }, PERSON);
      yield* r.pages.go(handle, { kind: "url", url: "https://b.test/" }, PERSON);
      yield* r.until(handle, (state) => state.url === "https://b.test/");
      expect(sentSince(r, from)).toEqual([
        "https://slow.test/",
        "stop",
        "https://slow.test/",
        "https://b.test/",
      ]);
    }),
);

it.effect(
  "the person's address that fails to load says so on the page, after its call answered",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.made();
      yield* r.pages.go(handle, { kind: "url", url: "https://fail.test/" }, PERSON);
      yield* r.until(handle, (state) => state.failed !== undefined);
      expect((yield* r.state(handle)).failed).toMatchObject({ url: "https://fail.test/" });
    }),
);

it.effect(
  "the person's address reaches a page that moved on as it was sent: what they asked stands",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.made();
      // The person clicks in the page as their address is on its way to it.
      let moved = false;
      r.core.knobs.sending = ({ method }) => {
        if (method !== "Page.navigate" || moved) return;
        moved = true;
        r.core.personInput(handle);
      };
      yield* r.pages.go(handle, { kind: "url", url: "https://b.test/" }, PERSON);
      yield* r.until(handle, (state) => state.url === "https://b.test/");
      expect(moved).toBe(true);
    }),
);

it.effect("Stop ends the loading the person sees, of a page that hadn't come yet too", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.made();
    // A server that never answers: the navigation starts and nothing commits.
    r.core.knobs.instead = ({ handle: target, method, params }) => {
      if (method !== "Page.navigate" || params.url !== "https://slow.test/") return undefined;
      r.core.emit({
        type: "navigation",
        handle: target,
        phase: "start",
        url: "https://slow.test/",
      });
      return Effect.never;
    };
    yield* r.pages.go(handle, { kind: "url", url: "https://slow.test/" }, PERSON);
    yield* r.until(handle, (state) => state.loading);
    yield* r.pages.go(handle, { kind: "stop" }, PERSON);
    yield* r.until(handle, (state) => !state.loading);
    expect((yield* r.state(handle)).url).toBe("https://a.test/");
  }),
);
