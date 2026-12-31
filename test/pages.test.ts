// Browser's pages over a stand-in for Matter's thin web core: who drives a
// page, when an agent must ask, what a late answer or a takeover does to
// what an agent was doing, where a page may go by itself, and whose a
// download or a new tab is.
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { BUTTON } from "./core.js";
import {
  A,
  agent,
  B,
  click,
  codeOf,
  PERSON,
  PROFILE,
  type Rig,
  rig,
  through,
  WINDOW,
} from "./rig.js";

/** Holds the next write of the person's answers: `started` once it has
 * begun, and it ends once `release`d. */
const holdWrite = (r: Rig) =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    r.hooks.writing = Deferred.succeed(started, undefined).pipe(
      Effect.andThen(Deferred.await(release)),
    );
    return { started: Deferred.await(started), release: Deferred.succeed(release, undefined) };
  });

/** Once Matter applied what an agent that asks may do by itself (the change
 * Matter told of reached the page), for a test to wait on. */
const toldAsks = (r: Rig) =>
  Effect.gen(function* () {
    const applied = yield* Deferred.make<void>();
    r.core.knobs.configured = (_handle, directives) =>
      directives.navigation?.kind === "sites"
        ? Effect.asVoid(Deferred.succeed(applied, undefined))
        : Effect.void;
    return Deferred.await(applied);
  });

it.effect("an agent that works on its own acts unasked anywhere but a site the person denied", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const own = agent("own");
    const handle = yield* r.opened(own);
    const act = r.calling(own, r.pages.act(handle, click(), own));
    yield* through(act);
    expect(r.asked).toEqual([]);
    expect(r.core.page(handle).clicked).toEqual([BUTTON]);
    yield* r.pages.answer(PROFILE.id, A, "agents", false);
    const before = r.core.inputs().length;
    expect(yield* through(codeOf(act))).toBe("WEB_SITE_DENIED");
    expect(r.core.inputs()).toHaveLength(before);
    // Opening the denied site is refused before a page is made.
    expect(yield* codeOf(r.opening(own, "https://a.test/x"))).toBe("WEB_SITE_DENIED");
    expect(r.core.pages.size).toBe(1);
  }),
);

it.effect(
  "one that decides asks once per site for its task: Allow for this task holds across its tabs, another agent asks for itself, Always allow is kept, Not now keeps nothing",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const decides = agent("decides");
      const opening = yield* Effect.forkChild(r.opening(decides));
      const first = yield* r.card;
      // Its buttons and rows, in the words Sites lists the answers by.
      expect(first.input).toMatchObject({
        title: "Let Matter's agent work on a.test?",
        confirmLabel: "Allow for this task",
        alternative: { label: "Always allow" },
        declineLabel: "Not now",
        rows: [
          { label: "Site", value: "a.test" },
          { label: "First", value: "open https://a.test/" },
        ],
      });
      yield* r.answer(first, "confirmed");
      const handle = yield* Fiber.join(opening);
      // Allowed for its task: it goes on unasked, in this tab and the next it
      // opens there, and nothing is kept.
      yield* through(r.calling(decides, r.pages.act(handle, click(), decides)));
      const again = yield* r.opening(decides, "https://a.test/other");
      yield* through(r.calling(decides, r.pages.act(again, click(), decides)));
      expect(r.asked).toHaveLength(1);
      expect(yield* r.answered(A)).toBeUndefined();
      // Another agent's task is its own: it asks.
      const another = yield* Effect.forkChild(r.opening(agent("decides", "agent-two")));
      yield* r.answer(yield* r.card, "confirmed");
      yield* Fiber.join(another);
      expect(r.asked).toHaveLength(2);
      // Another site, Always allow: kept.
      const second = yield* Effect.forkChild(r.opening(decides, "https://b.test/"));
      yield* r.answer(yield* r.card, "alternative");
      yield* Fiber.join(second);
      expect(yield* r.answered(B)).toBe(true);
      // A third, Not now: this request refused, nothing kept in Sites, and
      // the next request for that site asks again. Blocking is Sites' alone.
      const third = yield* Effect.forkChild(r.opening(decides, "https://c.test/"));
      yield* r.answer(yield* r.card, "cancelled");
      const refused = yield* Effect.flip(Fiber.join(third));
      expect(refused).toMatchObject({ code: "DECLINED" });
      expect(refused.message).toBe(
        "The person said not now to letting Matter's agent open the page on c.test.",
      );
      expect(yield* r.answered("https://c.test:443")).toBeUndefined();
      const fourth = yield* Effect.forkChild(r.opening(decides, "https://c.test/"));
      yield* r.answer(yield* r.card, "confirmed");
      yield* Fiber.join(fourth);
      // Asked again for c.test: five cards in all.
      expect(r.asked).toHaveLength(5);
    }),
);

it.effect("an open whose card the agent's call stopped closes its card, with nothing made", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const opening = yield* Effect.forkChild(r.opening(agent("decides")));
    const card = yield* r.card;
    yield* Fiber.interrupt(opening);
    expect(card.closed).toBe(true);
    expect(r.core.pages.size).toBe(0);
    expect(yield* r.answered(A)).toBeUndefined();
  }),
);

it.effect(
  "an agent gone while its card waits is granted nothing, on a free page or an open: no Always allow kept, no task",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const decides = agent("decides");
      const handle = yield* r.made();
      const acting = yield* Effect.forkChild(
        codeOf(r.calling(decides, r.pages.act(handle, click(), decides))),
      );
      const card = yield* r.card;
      yield* r.agentChanged({ agent: "agent-one", gone: true });
      expect(yield* Fiber.join(acting)).toBe("AGENT_GONE");
      // Its card closed with it: an answer to it now goes nowhere.
      expect(card.closed).toBe(true);
      yield* r.answer(card, "alternative");
      expect(yield* r.answered(A)).toBeUndefined();
      expect(r.core.inputs()).toEqual([]);
      const other = agent("decides", "agent-two");
      const opening = yield* Effect.forkChild(codeOf(r.opening(other, "https://b.test/")));
      const second = yield* r.card;
      yield* r.agentChanged({ agent: "agent-two", gone: true });
      expect(yield* Fiber.join(opening)).toBe("AGENT_GONE");
      expect(second.closed).toBe(true);
      expect((yield* r.grants.answers).forTask("agent-two", PROFILE.id, B)).toBe(false);
      expect(r.core.pages.size).toBe(1);
    }),
);

it.effect("Ask again, or clearing a profile, ends what was allowed for a task too", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const decides = agent("decides");
    const allowed = Effect.gen(function* () {
      const opening = yield* Effect.forkChild(r.opening(decides));
      yield* r.answer(yield* r.card, "confirmed");
      return yield* Fiber.join(opening);
    });
    yield* allowed;
    yield* r.pages.answer(PROFILE.id, A, "agents", undefined);
    yield* allowed;
    expect(r.asked).toHaveLength(2);
    yield* r.pages.clearProfile(PROFILE);
    yield* allowed;
    expect(r.asked).toHaveLength(3);
  }),
);

it.effect(
  "Matter's Asks before each change card leaves no second Browser card or saved site answer",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const asks = agent("asks");
      const result = yield* Effect.raceFirst(
        r.opening(asks).pipe(Effect.map((handle) => ({ kind: "opened", handle }) as const)),
        r.card.pipe(Effect.as({ kind: "asked" } as const)),
      );
      expect(result.kind).toBe("opened");
      if (result.kind !== "opened") return;
      yield* through(r.calling(asks, r.pages.act(result.handle, click(), asks)));
      expect(r.asked).toEqual([]);
      expect(yield* r.answered(A)).toBeUndefined();
      expect(r.core.page(result.handle).clicked).toEqual([BUTTON]);
    }),
);

it.effect(
  "a card the person's input in the page closed does nothing when answered: no step goes, no answer is kept",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const decides = agent("decides");
      const handle = yield* r.made();
      const acting = yield* Effect.forkChild(
        codeOf(r.calling(decides, r.pages.act(handle, click(), decides))),
      );
      const card = yield* r.card;
      r.core.personInput(handle);
      expect(yield* Fiber.join(acting)).toBe("WEB_PAGE_CHANGED");
      expect(card.closed).toBe(true);
      yield* r.answer(card, "alternative");
      expect(r.core.inputs()).toEqual([]);
      expect(yield* r.answered(A)).toBeUndefined();
    }),
);

it.effect("the person's input stops what an agent was doing, mid-action, and takes the page", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const own = agent("own");
    const handle = yield* r.opened(own);
    // The person moves in the page as the agent's pointer arrives.
    r.core.knobs.after = ({ method, params }) =>
      Effect.sync(() => {
        if (method === "Input.dispatchMouseEvent" && params.type === "mouseMoved")
          r.core.personInput(handle);
      });
    expect(yield* through(codeOf(r.calling(own, r.pages.act(handle, click(), own))))).toBe(
      "WEB_PERSON_DRIVING",
    );
    expect(r.core.inputs().map((each) => each.params.type)).toEqual(["mouseMoved"]);
    expect((yield* r.state(handle)).driver).toEqual({
      kind: "person",
      from: { id: "agent-one", name: "Matter's agent" },
      by: { kind: "page" },
    });
  }),
);

it.effect(
  "a wheel never takes an agent's tab, as scrolling to look isn't acting; a press does, and says what it was",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const own = agent("own");
      const handle = yield* r.opened(own);
      r.core.personInput(handle, { kind: "mouseWheel", from: "page" });
      r.core.personInput(handle, { kind: "mouseWheel", from: "cover" });
      yield* r.heard(handle);
      expect((yield* r.state(handle)).driver.kind).toBe("agent");
      yield* through(r.calling(own, r.pages.act(handle, click(), own)));
      r.core.personInput(handle, { kind: "mouseDown", from: "cover" });
      yield* r.heard(handle);
      expect((yield* r.state(handle)).driver).toEqual({
        kind: "person",
        from: { id: "agent-one", name: "Matter's agent" },
        by: { kind: "page", input: "mouseDown", from: "cover" },
      });
    }),
);

it.effect(
  "only the person's own press takes an agent's tab: Browser's window on its own may read it, and its changes are refused",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const own = agent("own");
      const handle = yield* r.opened(own);
      yield* r.pages.picture(handle);
      expect(yield* codeOf(r.pages.go(handle, { kind: "reload" }, WINDOW))).toBe(
        "WEB_AGENT_DRIVES",
      );
      expect(yield* codeOf(r.pages.exitFullscreen(handle, WINDOW))).toBe("WEB_AGENT_DRIVES");
      expect((yield* r.state(handle)).driver.kind).toBe("agent");
      // The person's press takes it, and says which.
      yield* r.pages.go(handle, { kind: "reload" }, PERSON);
      expect((yield* r.state(handle)).driver).toEqual({
        kind: "person",
        from: { id: "agent-one", name: "Matter's agent" },
        by: { kind: "press", what: "reload the page" },
      });
    }),
);

it.effect(
  "an agent that's gone drives nothing: its page is free and what it does next is refused",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const own = agent("own");
      const handle = yield* r.opened(own);
      yield* r.agentChanged({ agent: "agent-one", gone: true });
      yield* r.until(handle, (state) => state.driver.kind === "free");
      expect(yield* codeOf(r.calling(own, r.pages.act(handle, click(), own)))).toBe("AGENT_GONE");
      expect(yield* codeOf(r.calling(own, r.pages.snapshot(handle, {}, own)))).toBe("AGENT_GONE");
    }),
);

it.effect("changing an answer in Sites ends what agents were doing", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const own = agent("own");
    const handle = yield* r.opened(own);
    // The person blocks another site in Sites, in a call of their own, while
    // one of the agent's commands is on its way.
    const sites = yield* Effect.scope;
    r.core.knobs.after = ({ method }) =>
      method === "DOM.scrollIntoViewIfNeeded"
        ? Effect.forkIn(r.pages.answer(PROFILE.id, B, "agents", false), sites).pipe(
            Effect.flatMap(Fiber.await),
            Effect.asVoid,
          )
        : Effect.void;
    expect(yield* through(codeOf(r.calling(own, r.pages.act(handle, click(), own))))).toBe(
      "WEB_PAGE_CHANGED",
    );
    expect(r.core.inputs()).toEqual([]);
  }),
);

it.effect(
  "an agent works in the mode its call says, and a change Matter tells of mid-action ends that action",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const own = agent("own");
      const handle = yield* r.opened(own);
      yield* through(r.calling(own, r.pages.act(handle, click(), own)));
      expect(r.asked).toEqual([]);
      // The person switches it to asking before each change as it acts.
      const told = yield* toldAsks(r);
      r.core.knobs.after = ({ method }) =>
        method === "DOM.scrollIntoViewIfNeeded"
          ? r.agentChanged({ agent: "agent-one", access: "asks" }).pipe(Effect.andThen(told))
          : Effect.void;
      const before = r.core.inputs().length;
      expect(yield* through(codeOf(r.calling(own, r.pages.act(handle, click(), own))))).toBe(
        "WEB_PAGE_CHANGED",
      );
      expect(r.core.inputs()).toHaveLength(before);
      // Matter has asked for its next call in the new mode; Browser adds no card.
      r.core.knobs.after = () => Effect.void;
      const asks = agent("asks");
      yield* through(r.calling(asks, r.pages.act(handle, click(), asks)));
      expect(r.asked).toEqual([]);
    }),
);

it.effect("a call that began before a mode change doesn't bring the old mode back", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(agent("own"));
    const told = yield* toldAsks(r);
    yield* r.agentChanged({ agent: "agent-one", access: "decides" });
    yield* told;
    // A call made while it still worked on its own arrives after the change.
    const own = agent("own");
    const acting = yield* Effect.forkChild(r.calling(own, r.pages.act(handle, click(), own)));
    const card = yield* r.card;
    expect(card.input.title).toBe("Let Matter's agent work on a.test?");
    yield* r.answer(card, "confirmed");
    yield* through(Fiber.join(acting));
    expect(r.core.page(handle).clicked).toEqual([BUTTON]);
  }),
);

it.effect(
  "a takeover while Always allow is written wins: the agent doesn't take the page back",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const decides = agent("decides");
      yield* r.pages.answer(PROFILE.id, A, "agents", true);
      const handle = yield* r.opened(decides);
      const held = yield* holdWrite(r);
      const going = yield* Effect.forkChild(
        codeOf(
          r.calling(
            decides,
            r.pages.navigate(handle, { kind: "url", url: "https://b.test/" }, decides),
          ),
        ),
      );
      yield* r.answer(yield* r.card, "alternative");
      yield* held.started;
      // The person takes the page while their answer is written.
      r.core.personInput(handle);
      yield* r.heard(handle);
      yield* held.release;
      expect(yield* through(Fiber.join(going))).toBe("WEB_PERSON_DRIVING");
      expect((yield* r.state(handle)).driver).toMatchObject({ kind: "person" });
      expect(r.core.sent.filter((each) => each.method === "Page.navigate")).toHaveLength(1);
      // Their answer is theirs, in force once written.
      expect(yield* r.answered(B)).toBe(true);
    }),
);

it.effect("an agent gone while its Always allow is written opens nothing", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const decides = agent("decides");
    const first = yield* r.opened(decides);
    const held = yield* holdWrite(r);
    const opening = yield* Effect.forkChild(codeOf(r.opening(decides, "https://b.test/")));
    yield* r.answer(yield* r.card, "alternative");
    yield* held.started;
    yield* r.agentChanged({ agent: "agent-one", gone: true });
    yield* r.until(first, (state) => state.driver.kind === "free");
    yield* held.release;
    expect(yield* Fiber.join(opening)).toBe("AGENT_GONE");
    expect(r.core.pages.size).toBe(1);
    // The person's answer is theirs, for every agent: kept once written.
    expect(yield* r.answered(B)).toBe(true);
  }),
);

it.effect("an action Always allow let go on goes on once its answer is written", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const decides = agent("decides");
    const handle = yield* r.made();
    const held = yield* holdWrite(r);
    const acting = yield* Effect.forkChild(
      r.calling(decides, r.pages.act(handle, click(), decides)),
    );
    yield* r.answer(yield* r.card, "alternative");
    yield* held.started;
    // Nothing goes before the answer it stands on is written.
    expect(r.core.inputs()).toEqual([]);
    yield* held.release;
    yield* through(Fiber.join(acting));
    expect(yield* r.answered(A)).toBe(true);
    expect(r.core.page(handle).clicked).toEqual([BUTTON]);
  }),
);

/** Holds each directive Matter is asked to apply from now: `started` once
 * one has begun, and they go on once `release`d. */
const holdDirectives = (r: Rig) =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    r.core.knobs.configuring = Deferred.succeed(started, undefined).pipe(
      Effect.andThen(Deferred.await(release)),
    );
    return { started: Deferred.await(started), release: Deferred.succeed(release, undefined) };
  });

it.effect(
  "an agent switched to asking while Matter applies its take of the page doesn't go on unasked",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const own = agent("own");
      const handle = yield* r.made();
      const held = yield* holdDirectives(r);
      const acting = yield* Effect.forkChild(
        codeOf(r.calling(own, r.pages.act(handle, click(), own))),
      );
      yield* through(held.started);
      // The person has it ask before each change, as Matter is still to apply its take.
      yield* r.agentChanged({ agent: "agent-one", access: "asks" });
      expect(yield* Fiber.join(acting)).toBe("WEB_PAGE_CHANGED");
      yield* held.release;
      yield* r.heard(handle);
      expect(r.core.inputs()).toEqual([]);
      expect(r.asked).toEqual([]);
    }),
);

it.effect("a site blocked while Matter applies an agent's take of its page ends the change", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const decides = agent("decides");
    yield* r.pages.answer(PROFILE.id, A, "agents", true);
    const handle = yield* r.made();
    const held = yield* holdDirectives(r);
    const acting = yield* Effect.forkChild(
      codeOf(r.calling(decides, r.pages.act(handle, click(), decides))),
    );
    yield* through(held.started);
    yield* r.pages.answer(PROFILE.id, A, "agents", false);
    yield* held.release;
    expect(yield* through(Fiber.join(acting))).toBe("WEB_PAGE_CHANGED");
    expect(r.core.inputs()).toEqual([]);
  }),
);

it.effect(
  "an open's card ends when the person answers about its site elsewhere: a late Always allow opens nothing and changes no answer",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const decides = agent("decides");
      const opening = yield* Effect.forkChild(codeOf(r.opening(decides, "https://a.test/")));
      const card = yield* r.card;
      // The person blocks the site in Sites while the card is up.
      yield* r.pages.answer(PROFILE.id, A, "agents", false);
      expect(card.closed).toBe(true);
      yield* r.answer(card, "alternative");
      expect(yield* Fiber.join(opening)).toBe("WEB_SITE_DENIED");
      expect(yield* r.answered(A)).toBe(false);
      expect(r.core.pages.size).toBe(0);
    }),
);

it.effect(
  "Always allow for one site ends nothing of other agents: their card stays up and answers, and what they do goes on",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const [one, two, three] = [
        agent("decides"),
        agent("decides", "agent-two"),
        agent("own", "agent-three"),
      ];
      const page = yield* r.made();
      const held = yield* holdDirectives(r);
      const acting = yield* Effect.forkChild(r.calling(three, r.pages.act(page, click(), three)));
      yield* through(held.started);
      const opening = yield* Effect.forkChild(r.opening(two, "https://b.test/"));
      const waiting = yield* r.card;
      const other = yield* Effect.forkChild(r.opening(one, "https://c.test/"));
      yield* r.answer(yield* r.card, "alternative");
      yield* held.release;
      yield* through(Fiber.join(other));
      yield* through(Fiber.join(acting));
      expect(r.core.page(page).clicked).toEqual([BUTTON]);
      expect(waiting.closed).toBe(false);
      yield* r.answer(waiting, "confirmed");
      yield* through(Fiber.join(opening));
      expect(yield* r.answered(B)).toBeUndefined();
    }),
);

it.effect(
  "Always allow closes the other cards about that site at once, and their agents ask anew: one since told to ask does nothing unasked",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const [one, two] = [agent("decides"), agent("decides", "agent-two")];
      const handle = yield* r.made();
      const first = yield* Effect.forkChild(r.opening(one));
      const card = yield* r.card;
      const opening = yield* Effect.forkChild(codeOf(r.opening(two)));
      const acting = yield* Effect.forkChild(
        codeOf(r.calling(two, r.pages.act(handle, click(), two))),
      );
      const others = [yield* r.card, yield* r.card];
      yield* r.agentChanged({ agent: "agent-two", access: "asks" });
      yield* r.answer(card, "alternative");
      yield* through(Fiber.join(first));
      expect(yield* through(Fiber.join(opening))).toBe("WEB_PAGE_CHANGED");
      expect(yield* through(Fiber.join(acting))).toBe("WEB_PAGE_CHANGED");
      expect(others.map((each) => each.closed)).toEqual([true, true]);
      expect(r.core.pages.size).toBe(2);
      expect(r.core.inputs()).toEqual([]);
      // One that decides goes on unasked when it tries again.
      yield* through(r.opening(agent("decides", "agent-three")));
      expect(r.asked).toHaveLength(3);
    }),
);

it.effect("a card is closed by Always allow for its site however soon it comes after it", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const opening = yield* Effect.forkChild(codeOf(r.opening(agent("decides"))));
    const card = yield* r.card;
    yield* r.pages.answer(PROFILE.id, B, "agents", true);
    yield* r.pages.answer("7a2d3b5f-2c8e-4d4b-8f3a-1b2c3d4e5f60", A, "agents", true);
    yield* r.pages.answer(PROFILE.id, A, "camera", true);
    expect(card.closed).toBe(false);
    yield* r.pages.answer(PROFILE.id, A, "agents", true);
    expect(yield* Fiber.join(opening)).toBe("WEB_PAGE_CHANGED");
    expect(card.closed).toBe(true);
  }),
);

it.effect(
  "an agent gone while Matter makes the page it opened gets no page: nothing loads for it",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const own = agent("own");
      const first = yield* r.opened(own);
      const before = r.core.sent.filter((each) => each.method === "Page.navigate").length;
      const reached = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      r.core.knobs.creating = Deferred.succeed(reached, undefined).pipe(
        Effect.andThen(Deferred.await(release)),
      );
      const making = yield* Effect.forkChild(
        codeOf(r.pages.create({ profile: PROFILE, url: "https://b.test/", agent: own })),
      );
      yield* Deferred.await(reached);
      yield* r.agentChanged({ agent: "agent-one", gone: true });
      yield* r.until(first, (state) => state.driver.kind === "free");
      yield* Deferred.succeed(release, undefined);
      expect(yield* Fiber.join(making)).toBe("AGENT_GONE");
      expect(r.core.sent.filter((each) => each.method === "Page.navigate")).toHaveLength(before);
    }),
);

it.effect(
  "an ask from a site already answered Not now in this run offers Block this site in Always allow's place; it is kept, and refused from then on",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const decides = agent("decides");
      const first = yield* Effect.forkChild(r.opening(decides, "https://c.test/"));
      const asked = yield* r.card;
      expect(asked.input).toMatchObject({ alternative: { label: "Always allow" } });
      yield* r.answer(asked, "cancelled");
      expect(yield* codeOf(Fiber.join(first))).toBe("DECLINED");
      // Asked again in this run, by any agent: the card offers to block it.
      const second = yield* Effect.forkChild(
        codeOf(r.opening(agent("decides", "agent-two"), "https://c.test/")),
      );
      const again = yield* r.card;
      expect(again.input).toMatchObject({
        confirmLabel: "Allow for this task",
        alternative: { label: "Block this site" },
        declineLabel: "Not now",
      });
      yield* r.answer(again, "alternative");
      expect(yield* Fiber.join(second)).toBe("WEB_SITE_DENIED");
      expect(yield* r.answered("https://c.test:443")).toBe(false);
      expect(yield* codeOf(r.opening(decides, "https://c.test/"))).toBe("WEB_SITE_DENIED");
      // Another site's first ask is as ever.
      const other = yield* Effect.forkChild(r.opening(decides, "https://d.test/"));
      expect((yield* r.card).input).toMatchObject({ alternative: { label: "Always allow" } });
      yield* Fiber.interrupt(other);
    }),
);
