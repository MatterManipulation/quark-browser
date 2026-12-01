// What Matter applies as a page acts on its own, from whom the page is held
// to and the person's answers: where it may go by itself (a redirect, a
// script, a link), what its popups are, what it may use, and what is left
// when Matter refuses a directive.
import { expect, it } from "@effect/vitest";
import { WEB_LIMITS } from "@matter/sdk";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { LINK } from "./core.js";
import { A, agent, B, click, codeOf, PROFILE, rig, through } from "./rig.js";

it.effect(
  "a page an agent may only work on goes nowhere else by itself, and the agent is told why",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const decides = agent("decides");
      yield* r.pages.answer(PROFILE.id, A, "agents", true);
      const handle = yield* r.opened(decides);
      expect(r.core.page(handle).directives.navigation).toEqual({ kind: "sites", sites: [A] });
      // Its link goes to b.test, where the agent would need consent: the page stays.
      expect(
        yield* through(codeOf(r.calling(decides, r.pages.act(handle, click(LINK), decides)))),
      ).toBe("WEB_SITE_NEEDS_CONSENT");
      expect((yield* r.state(handle)).url).toBe("https://a.test/");
    }),
);

it.effect(
  "a redirect to another site stops the page and fails at once, naming the site, with nothing asked",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const decides = agent("decides");
      yield* r.pages.answer(PROFILE.id, A, "agents", true);
      const handle = yield* r.opened(decides);
      const failure = yield* through(
        Effect.flip(
          r.calling(
            decides,
            r.pages.navigate(handle, { kind: "url", url: "https://a.test/moved" }, decides),
          ),
        ),
      );
      expect(failure).toMatchObject({
        code: "WEB_SITE_NEEDS_CONSENT",
        message: expect.stringContaining("b.test"),
      });
      expect(r.asked).toEqual([]);
      expect((yield* r.state(handle)).loading).toBe(false);
    }),
);

it.effect(
  "a page whose script sends it on to another site as it loads stops there, and the navigate fails naming the site",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const decides = agent("decides");
      yield* r.pages.answer(PROFILE.id, A, "agents", true);
      const handle = yield* r.opened(decides);
      const failure = yield* through(
        Effect.flip(
          r.calling(
            decides,
            r.pages.navigate(handle, { kind: "url", url: "https://a.test/later" }, decides),
          ),
        ),
      );
      expect(failure).toMatchObject({
        code: "WEB_SITE_NEEDS_CONSENT",
        message: expect.stringContaining("b.test"),
      });
      expect(r.asked).toEqual([]);
    }),
);

it.effect(
  "a redirect to a site the person denied fails at once, naming it, and a first load stopped there leaves the page done loading",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const decides = agent("decides");
      yield* r.pages.answer(PROFILE.id, A, "agents", true);
      yield* r.pages.answer(PROFILE.id, B, "agents", false);
      const handle = yield* r.opened(decides);
      const failure = yield* through(
        Effect.flip(
          r.calling(
            decides,
            r.pages.navigate(handle, { kind: "url", url: "https://a.test/moved" }, decides),
          ),
        ),
      );
      expect(failure).toMatchObject({
        code: "WEB_SITE_DENIED",
        message: expect.stringContaining("b.test"),
      });
      const first = yield* r.pages.create({
        profile: PROFILE,
        url: "https://a.test/moved",
        agent: decides,
      });
      yield* r.until(first, (state) => state.blocked !== undefined);
      const stopped = yield* r.state(first);
      expect(stopped.blocked).toEqual({ url: "https://b.test/", denied: true });
      expect(stopped.loading).toBe(false);
    }),
);

it.effect(
  "a page an agent works on alone goes anywhere but a denied site, stopped before its request",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const own = agent("own");
      yield* r.pages.answer(PROFILE.id, B, "agents", false);
      const handle = yield* r.opened(own);
      expect(r.core.page(handle).directives.navigation).toEqual({ kind: "any", except: [B] });
      // Its link goes to b.test: Matter stops it before the request, and the agent hears so.
      expect(yield* through(codeOf(r.calling(own, r.pages.act(handle, click(LINK), own))))).toBe(
        "WEB_SITE_DENIED",
      );
      expect((yield* r.state(handle)).url).toBe("https://a.test/");
    }),
);

it.effect(
  "an agent taking a page the person used has Matter hold it to the agent before any input goes",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const decides = agent("decides");
      yield* r.pages.answer(PROFILE.id, A, "agents", true);
      const handle = yield* r.made();
      r.core.order.length = 0;
      yield* through(r.calling(decides, r.pages.act(handle, click(), decides)));
      const firstInput = r.core.order.findIndex((each) => each.startsWith("send Input."));
      expect(firstInput).toBeGreaterThan(-1);
      const configured = r.core.order
        .slice(0, firstInput)
        .filter((each) => each.startsWith("configure"));
      expect(configured.at(-1)).toBe(`configure ${JSON.stringify({ kind: "sites", sites: [A] })}`);
    }),
);

it.effect(
  "more answers than Matter takes in a directive keep an agent's page closed, not open",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const own = agent("own");
      for (let index = 0; index < WEB_LIMITS.sites + 44; index += 1) {
        yield* r.pages.answer(PROFILE.id, `https://s${index}.test:443`, "agents", false);
        yield* r.pages.answer(PROFILE.id, `https://s${index}.test:443`, "camera", true);
      }
      const handle = yield* r.opened(own);
      const { navigation, permissions } = r.core.page(handle).directives;
      // Where it is, at most: never "anywhere but" a list Matter can't take whole.
      expect(navigation).toMatchObject({ kind: "sites" });
      expect(navigation?.kind === "sites" && navigation.sites.every((site) => site === A)).toBe(
        true,
      );
      expect(permissions?.length).toBeLessThanOrEqual(WEB_LIMITS.sites);
    }),
);

it.effect("directives Matter refuses leave the page with none of the person's permits", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    yield* r.pages.answer(PROFILE.id, A, "camera", true);
    const handle = yield* r.made();
    expect(r.core.page(handle).directives.permissions).toEqual([{ site: A, permission: "camera" }]);
    const fellBack = yield* Deferred.make<void>();
    r.core.knobs.refuses = (_handle, directives) => directives.permissions?.length !== 0;
    r.core.knobs.configured = (_handle, directives) =>
      directives.permissions?.length === 0
        ? Effect.asVoid(Deferred.succeed(fellBack, undefined))
        : Effect.void;
    yield* r.pages.answer(PROFILE.id, B, "microphone", true);
    yield* Deferred.await(fellBack);
    expect(r.core.page(handle).directives.permissions).toEqual([]);
  }),
);

it.effect(
  "the person taking a page goes anywhere at once, as does their input in a page an agent held",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const decides = agent("decides");
      yield* r.pages.answer(PROFILE.id, A, "agents", true);
      const handle = yield* r.opened(decides);
      expect(r.core.page(handle).directives.navigation).toEqual({ kind: "sites", sites: [A] });
      yield* r.pages.control(handle, "take");
      expect(r.core.page(handle).directives.navigation).toEqual({ kind: "any" });
      // A tab the agent's page asked for, held to it but not driven by it.
      yield* r.pages.control(handle, "resume");
      yield* through(r.calling(decides, r.pages.act(handle, click(), decides)));
      r.core.emit({ type: "popup", handle, url: "https://b.test/", background: false });
      const asked = (yield* r.happened((events) => events.some((each) => each.type === "open")))
        .flatMap((each) => (each.type === "open" ? [each] : []))
        .at(0);
      if (!asked) return yield* Effect.die("No tab was asked for");
      const popup = yield* r.pages.create({ profile: PROFILE, url: asked.url, opener: asked.from });
      yield* r.until(popup, (state) => !state.loading && state.url !== "");
      expect((yield* r.state(popup)).driver).toEqual({ kind: "free" });
      expect(r.core.page(popup).directives.navigation).toMatchObject({ kind: "sites" });
      const anywhere = yield* Deferred.make<void>();
      r.core.knobs.configured = (configured, directives) =>
        configured === popup && directives.navigation?.kind === "any"
          ? Effect.asVoid(Deferred.succeed(anywhere, undefined))
          : Effect.void;
      r.core.personInput(popup);
      yield* Deferred.await(anywhere);
      expect(r.core.page(popup).directives.navigation).toEqual({ kind: "any" });
    }),
);

it.effect(
  "a page's popups are real windows whoever holds it, so a sign-in keeps its opener; an agent whose action opened one is told only the person can use it",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.made();
      expect(r.core.page(handle).directives.popups).toBe("window");
      const own = agent("own");
      const act = r.calling(own, r.pages.act(handle, click(), own));
      yield* through(act);
      expect(r.core.page(handle).directives.popups).toBe("window");
      // The agent's click opens a sign-in window: its answer says so.
      r.core.knobs.after = ({ handle: target, method, params }) =>
        Effect.sync(() => {
          if (method === "Input.dispatchMouseEvent" && params.type === "mouseReleased")
            r.core.emit({
              type: "cdp",
              handle: target,
              method: "Page.windowOpen",
              params: {
                url: "https://accounts.test/signin",
                windowName: "auth",
                windowFeatures: ["width=480", "height=600"],
                userGesture: true,
              },
            });
        });
      expect(yield* through(act)).toMatchObject({
        window: { url: "https://accounts.test/signin" },
      });
      // An action that opens none says none.
      r.core.knobs.after = () => Effect.void;
      expect(yield* through(act)).not.toHaveProperty("window");
    }),
);
