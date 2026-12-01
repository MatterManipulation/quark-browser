import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import type { Call } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import type { AgentActor } from "../src/pages/model.js";
import { pageOf } from "../src/tabs/state.js";
import type { BrowserRig } from "./browser-rig.js";
import { browserRig } from "./browser-rig.js";
import { agent, through } from "./rig.js";
import { handleIn, open } from "./tools-rig.js";

/** A second Browser card fails at once, rather than waiting for its answer. */
const unasked = <A, E>(r: BrowserRig, work: Effect.Effect<A, E>) =>
  Effect.gen(function* () {
    const result = yield* Effect.raceFirst(
      through(work).pipe(Effect.map((value) => ({ kind: "done", value }) as const)),
      r.card.pipe(Effect.as({ kind: "asked" } as const)),
    );
    expect(result.kind).toBe("done");
    if (result.kind === "asked") return yield* Effect.die("Unexpected Browser card");
    return result.value;
  });

for (const access of ["own", "asks", "decides"] as const)
  it.effect(
    `${access}: Browser adds only the unanswered site's consent, never another mode card`,
    () =>
      Effect.gen(function* () {
        const r = yield* browserRig;
        r.core.knobs.recordingsAt = join(r.dataDir, "web-recordings");
        const actor = agent(access);
        const opened =
          access === "decides"
            ? yield* Effect.gen(function* () {
                const opening = yield* Effect.forkChild(open(r, actor));
                const card = yield* r.card;
                expect(card.input.title).toBe("Let Matter's agent work on a.test?");
                yield* r.answer(card, "confirmed");
                return yield* Fiber.join(opening);
              })
            : yield* unasked(r, open(r, actor));
        const { tab } = opened;
        const call = <A, E>(work: Effect.Effect<A, E, Call>) => unasked(r, r.calling(actor, work));
        const handle = yield* handleIn(r, tab);
        yield* call(r.tools.act({ tab, action: "click", ref: "e1" }));
        expect(r.core.page(handle).clicked).toHaveLength(1);
        yield* call(r.tools.resize({ tab, size: "phone" }));
        r.core.knobs.instead = ({ method, params }) =>
          method === "Runtime.evaluate" && params.expression === "6 * 7"
            ? Effect.succeed({ result: { type: "number", value: 42 } })
            : undefined;
        expect(yield* call(r.tools.evaluate({ tab, script: "6 * 7" }))).toBe("42");
        r.core.emit({
          type: "cdp",
          handle,
          method: "Page.javascriptDialogOpening",
          params: {
            type: "confirm",
            message: "Send?",
            url: "https://a.test/",
          },
        });
        yield* r.until(tab, (each) => pageOf(each)?.dialog !== undefined);
        expect(yield* call(r.tools.dialog({ tab, accept: false }))).toContain("Dismissed");
        yield* call(r.tools.record({ tab, action: "start" }));
        yield* r.until(tab, (each) => pageOf(each)?.recording !== undefined);
        expect((yield* r.browser.tab(tab)).recording).toBeDefined();
        yield* call(r.tools.record({ tab, action: "stop" }));
        yield* call(r.tools.navigate({ tab, to: "https://a.test/next" }));
        yield* call(r.tools.close({ tab }));
        expect(r.asked).toHaveLength(access === "decides" ? 1 : 0);
      }),
  );

it.effect(
  "in Asks before each change, an agent outside Matter, which no card of Matter's stands before, is asked by Browser for each change",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const outside: AgentActor = {
        kind: "agent",
        agent: {
          id: "outside:one",
          kind: "outside",
          session: "one",
          name: "A client",
          access: "asks",
        },
        name: "A client",
      };
      const opening = yield* Effect.forkChild(open(r, outside));
      yield* r.answer(yield* r.card, "confirmed");
      const { tab } = yield* Fiber.join(opening);
      const handle = yield* handleIn(r, tab);
      const acting = yield* Effect.forkChild(
        through(r.calling(outside, r.tools.act({ tab, action: "click", ref: "e1" }))),
      );
      // Nothing is clicked before the person's yes.
      const card = yield* r.card;
      expect(r.core.page(handle).clicked).toHaveLength(0);
      expect(card.input.rows).toEqual([
        { label: "Site", value: "a.test" },
        { label: "On", value: 'button "Sign in"' },
      ]);
      yield* r.answer(card, "confirmed");
      yield* Fiber.join(acting);
      expect(r.core.page(handle).clicked).toHaveLength(1);
      expect(r.asked.map((each) => each.input.title)).toEqual([
        "Let A client open a.test?",
        "Let A client click?",
      ]);
    }),
);

it.effect(
  "a linked helper outside Matter with matterAsks in Asks before each change gets no duplicate Browser card, and falls back to asking each time when matterAsks is absent",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const linkedAsks: AgentActor = {
        kind: "agent",
        agent: {
          id: "outside:computer:dev:tree:helper",
          kind: "outside",
          session: "computer:dev:tree:helper",
          name: "Matter on Tower",
          access: "asks",
          matterAsks: true,
        },
        name: "Matter on Tower",
      };
      const { tab } = yield* unasked(r, open(r, linkedAsks));
      const handle = yield* handleIn(r, tab);
      yield* unasked(r, r.calling(linkedAsks, r.tools.act({ tab, action: "click", ref: "e1" })));
      expect(r.core.page(handle).clicked).toHaveLength(1);
      expect(r.asked).toHaveLength(0);

      // Without matterAsks (e.g. read/plan fallback), Browser asks on each change.
      const linkedFallback: AgentActor = {
        kind: "agent",
        agent: {
          id: "outside:computer:dev:tree:helper",
          kind: "outside",
          session: "computer:dev:tree:helper",
          name: "Matter on Tower",
          access: "asks",
        },
        name: "Matter on Tower",
      };
      const acting = yield* Effect.forkChild(
        through(r.calling(linkedFallback, r.tools.act({ tab, action: "click", ref: "e1" }))),
      );
      const card = yield* r.card;
      expect(card.input.title).toBe("Let Matter on Tower click?");
      yield* r.answer(card, "confirmed");
      yield* Fiber.join(acting);
      expect(r.core.page(handle).clicked).toHaveLength(2);
    }),
);

it.effect(
  "consent cards log agent, site, card kind, access and matterAsks without URLs or typed text",
  () =>
    Effect.gen(function* () {
      const entries: { message: unknown; annotations: Record<string, unknown> }[] = [];
      const capture = Logger.map(Logger.formatStructured, (entry) => {
        entries.push({ message: entry.message, annotations: entry.annotations });
      });
      yield* Effect.gen(function* () {
        const r = yield* browserRig;
        const outside: AgentActor = {
          kind: "agent",
          agent: {
            id: "outside:one",
            kind: "outside",
            session: "one",
            name: "A client",
            access: "asks",
          },
          name: "A client",
        };
        const opening = yield* Effect.forkChild(
          open(r, outside, "https://a.test/secret-path?token=xyz"),
        );
        yield* r.answer(yield* r.card, "confirmed");
        yield* Fiber.join(opening);
      }).pipe(Effect.provide(Logger.layer([capture])));

      const cardLog = entries.find((each) =>
        Array.isArray(each.message)
          ? each.message.includes("A consent card went up")
          : each.message === "A consent card went up",
      );
      expect(cardLog?.annotations).toEqual({
        agent: "outside:one",
        site: "a.test",
        card: "each",
        access: "asks",
        matterAsks: false,
      });
      expect(JSON.stringify(cardLog)).not.toContain("secret-path");
      expect(JSON.stringify(cardLog)).not.toContain("token=xyz");
    }),
);

it.effect(
  "a downgraded call arriving before agentChanged immediately narrows cached access and prompts",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const asOwn: AgentActor = {
        kind: "agent",
        agent: {
          id: "outside:computer:dev:tree:helper",
          kind: "outside",
          session: "computer:dev:tree:helper",
          name: "Matter on Tower",
          access: "own",
        },
        name: "Matter on Tower",
      };
      const { tab } = yield* unasked(r, open(r, asOwn));
      const handle = yield* handleIn(r, tab);
      // Before any agentChanged arrives, a downgraded call stamped Asks before each
      // change without matterAsks must narrow Browser's cached Works on its own
      // access and prompt instead of passing unasked.
      const asDowngraded: AgentActor = {
        ...asOwn,
        agent: { ...asOwn.agent, access: "asks" },
      };
      const acting = yield* Effect.forkChild(
        through(r.calling(asDowngraded, r.tools.act({ tab, action: "click", ref: "e1" }))),
      );
      const card = yield* r.card;
      expect(card.input.title).toBe("Let Matter on Tower click?");
      yield* r.answer(card, "confirmed");
      yield* Fiber.join(acting);
      expect(r.core.page(handle).clicked).toHaveLength(1);
    }),
);

it.effect(
  "closing a linked helper clears task site grants, tab driver and held-page directives while preserving tab ownership on reopen",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const conversation = "outside:computer:dev:tree:helper";
      const firstLife: AgentActor = {
        kind: "agent",
        agent: {
          id: `${conversation}:life1`,
          kind: "outside",
          session: "computer:dev:tree:helper:life1",
          name: "Matter on Tower",
          conversation,
          access: "decides",
        },
        name: "Matter on Tower",
      };
      const opening = yield* Effect.forkChild(open(r, firstLife));
      yield* r.answer(yield* r.card, "confirmed");
      const { tab } = yield* Fiber.join(opening);
      const handle = yield* handleIn(r, tab);
      yield* unasked(r, r.calling(firstLife, r.tools.act({ tab, action: "click", ref: "e1" })));
      expect((yield* r.browser.tab(tab)).driver).toEqual({
        kind: "agent",
        agent: { id: firstLife.agent.id, name: "Matter on Tower" },
      });

      // Tree closes -> Matter sends gone: Browser frees the tab, ends its task grant,
      // and narrows directives to empty sites (no autonomous navigation).
      yield* r.agentChanged({ agent: firstLife.agent.id, gone: true });
      yield* r.until(tab, (each) => pageOf(each)?.driver.kind === "free");
      for (let i = 0; i < 40; i++) {
        const nav = r.core.page(handle).directives?.navigation;
        if (nav?.kind === "sites" && nav.sites.length === 0) break;
        yield* Effect.yieldNow;
      }
      expect(r.core.page(handle).directives?.navigation).toEqual({
        kind: "sites",
        sites: [],
      });

      // Reopened tree gets a fresh life ID with the same stable conversation ID:
      // asks anew for site consent, drives the tab cleanly, and still owns the tab
      // (evaluate and close succeed without TAB_NOT_YOURS).
      const secondLife: AgentActor = {
        kind: "agent",
        agent: {
          id: `${conversation}:life2`,
          kind: "outside",
          session: "computer:dev:tree:helper:life2",
          name: "Matter on Tower",
          conversation,
          access: "decides",
        },
        name: "Matter on Tower",
      };
      const acting = yield* Effect.forkChild(
        through(r.calling(secondLife, r.tools.act({ tab, action: "click", ref: "e1" }))),
      );
      const card = yield* r.card;
      expect(card.input.title).toBe("Let Matter on Tower work on a.test?");
      yield* r.answer(card, "confirmed");
      yield* Fiber.join(acting);
      expect(r.core.page(handle).clicked).toHaveLength(2);
      expect((yield* r.browser.tab(tab)).driver).toEqual({
        kind: "agent",
        agent: { id: secondLife.agent.id, name: "Matter on Tower" },
      });
      yield* unasked(r, r.calling(secondLife, r.tools.evaluate({ tab, script: "1 + 1" })));
      yield* unasked(r, r.calling(secondLife, r.tools.close({ tab })));
    }),
);

it.effect(
  "agentChanged reconfigures navigation directives on a free tab still held by that agent",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const actor: AgentActor = {
        kind: "agent",
        agent: {
          id: "outside:computer:dev:tree:helper:life1",
          kind: "outside",
          session: "computer:dev:tree:helper:life1",
          name: "Matter on Tower",
          access: "own",
        },
        name: "Matter on Tower",
      };
      const { tab } = yield* unasked(r, open(r, actor));
      const handle = yield* handleIn(r, tab);
      // Opening a popup to a denied site leaves driver free while holder stays the agent.
      const denied: AgentActor = {
        ...actor,
        agent: { ...actor.agent, access: "decides" },
      };
      yield* r.agentChanged({ agent: actor.agent.id, access: "decides" });
      for (let i = 0; i < 40; i++) {
        if (r.core.page(handle).directives?.navigation?.kind === "sites") break;
        yield* Effect.yieldNow;
      }
      expect(r.core.page(handle).directives?.navigation).toEqual({
        kind: "sites",
        sites: ["https://a.test:443"],
      });
      // A popup to an ungranted cross-site opens with driver=free while holder stays the agent.
      r.core.emit({
        type: "popup",
        handle,
        url: "https://b.test/",
        background: false,
      });
      const view = yield* r.view((each) => each.tabs.length === 2);
      const popup = view?.tabs.find((each) => each.id !== tab);
      expect(popup).toBeDefined();
      if (!popup) return;
      const popupHandle = yield* handleIn(r, popup.id);
      expect((yield* r.browser.tab(popup.id)).driver.kind).toBe("free");
      // When the agent goes gone, the free popup it still holds must be reconfigured to no sites.
      yield* r.agentChanged({ agent: denied.agent.id, gone: true });
      for (let i = 0; i < 40; i++) {
        const nav = r.core.page(popupHandle).directives?.navigation;
        if (nav?.kind === "sites" && nav.sites.length === 0) break;
        yield* Effect.yieldNow;
      }
      expect(r.core.page(popupHandle).directives?.navigation).toEqual({
        kind: "sites",
        sites: [],
      });
    }),
);

it.effect(
  "a tab whose saved owner is a per-life ID (from an older Browser) still belongs to that live helper",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const conversation = "outside:computer:dev:tree:helper";
      const lifeId = `${conversation}:life1`;
      // Tab opened before Browser upgrade was saved with the per-life ID as owner.
      const tab = yield* r.browser.open({
        url: "https://a.test/",
        profile: (yield* r.browser.defaultProfile).id,
        owner: { kind: "agent", agent: { id: lifeId, name: "Matter on Tower" } },
      });
      yield* handleIn(r, tab);
      const liveHelper: AgentActor = {
        kind: "agent",
        agent: {
          id: lifeId,
          kind: "outside",
          session: "computer:dev:tree:helper:life1",
          name: "Matter on Tower",
          conversation,
          access: "own",
        },
        name: "Matter on Tower",
      };
      const statusText = yield* through(r.calling(liveHelper, r.tools.status({})));
      expect(statusText).toContain(`${tab} · free · `);
      expect(statusText).toContain(" · yours");
      yield* unasked(r, r.calling(liveHelper, r.tools.evaluate({ tab, script: "1 + 1" })));
      yield* unasked(r, r.calling(liveHelper, r.tools.close({ tab })));
    }),
);
