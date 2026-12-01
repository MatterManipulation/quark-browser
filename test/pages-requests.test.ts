// A page's own requests (to use something, an HTTP sign-in), which Browser
// asks the person itself, one card at a time across Browser. A request's card
// stands on the request and on who drives the page, never on the person's own
// input in it; one asked while an agent drives waits until the person takes
// over, and an answer to a card that was ended goes nowhere.
import { expect, it } from "@effect/vitest";
import type { WebPermission } from "@matter/sdk";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import { A, agent, B, click, PROFILE, type Rig, rig, through } from "./rig.js";

/** The page asks to use `permissions` on `site`, as Matter holds it for Browser. */
const permission = (
  r: Rig,
  handle: string,
  id: string,
  permissions: WebPermission[] = ["camera"],
  site = A,
) =>
  r.core.request({
    id,
    handle,
    deadline: Date.now() + 60_000,
    kind: "permission",
    site,
    permissions,
  });

/** The page's server asks for an HTTP sign-in. */
const signIn = (r: Rig, handle: string, id: string) =>
  r.core.request({
    id,
    handle,
    deadline: Date.now() + 60_000,
    kind: "sign-in",
    url: "https://a.test/private",
    realm: "Private",
  });

type Stage = "permission" | "user name" | "password";
const STAGES: readonly Stage[] = ["permission", "user name", "password"];

/** The card of a request at `stage`: a permission's, or a sign-in's user
 * name, or its password once the user name was given. */
const cardAt = (r: Rig, handle: string, id: string, stage: Stage) =>
  Effect.gen(function* () {
    if (stage === "permission") permission(r, handle, id);
    else signIn(r, handle, id);
    const card = yield* r.card;
    expect(card.as).toBe("browser");
    if (stage !== "password") return card;
    yield* r.answer(card, { value: "local-user" });
    const password = yield* r.card;
    expect(password.input.input).toEqual({ label: "Password", secret: true });
    return password;
  });

/** A late answer to a card at `stage`: the most it could have given. */
const late = (stage: Stage) => (stage === "permission" ? "alternative" : { value: "late" });

it.effect(
  "what a page asks to use together is answered together: asked once, allowed only if every part is",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.made();
      permission(r, handle, "q1", ["camera", "microphone"]);
      const card = yield* r.card;
      expect(card.as).toBe("browser");
      // A page's own request is answered for itself alone, not for an agent's task.
      expect(card.input).toMatchObject({
        title: "Let a.test use your camera and your microphone?",
        confirmLabel: "Allow once",
        alternative: { label: "Always allow" },
      });
      yield* r.answer(card, "alternative");
      expect(yield* r.core.nextAnswer).toEqual({
        id: "q1",
        answer: { kind: "permission", allow: true },
      });
      // Both kept: asked again, it is allowed unasked; one part refused refuses the whole.
      permission(r, handle, "q2", ["camera"]);
      expect(yield* r.core.nextAnswer).toEqual({
        id: "q2",
        answer: { kind: "permission", allow: true },
      });
      yield* r.pages.answer(PROFILE.id, A, "microphone", false);
      permission(r, handle, "q3", ["camera", "microphone"]);
      expect(yield* r.core.nextAnswer).toEqual({
        id: "q3",
        answer: { kind: "permission", allow: false },
      });
      expect(r.asked).toHaveLength(1);
    }),
);

it.effect(
  "a page's request that ended before the person answered is answered and kept by nobody",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.made();
      permission(r, handle, "q1");
      const card = yield* r.card;
      r.core.emit({ type: "request-ended", id: "q1" });
      yield* r.heard(handle);
      expect(card.closed).toBe(true);
      yield* r.answer(card, "alternative");
      // A request after it is answered: everything before it has gone to Matter.
      permission(r, handle, "fresh");
      yield* r.answer(yield* r.card, "confirmed");
      expect(yield* r.core.nextAnswer).toMatchObject({ id: "fresh" });
      expect(yield* r.core.unanswered).toBe(0);
      expect((yield* r.grants.answers).get(PROFILE.id, A, "camera")).toBeUndefined();
    }),
);

it.effect("a page's requests are asked one card at a time across Browser", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const first = yield* r.made();
    const second = yield* r.made("https://b.test/");
    permission(r, first, "one");
    const card = yield* r.card;
    permission(r, second, "two", ["camera"], B);
    yield* r.heard(second);
    expect(r.asked).toHaveLength(1);
    yield* r.answer(card, "confirmed");
    expect((yield* r.card).input.title).toBe("Let b.test use your camera?");
  }),
);

it.effect("the Take over button presents an agent page's queued permission without a reload", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(agent("own"));
    permission(r, handle, "queued-location", ["location"]);
    yield* r.heard(handle);
    // While the agent drives, it waits, said over the page.
    expect(r.asked).toEqual([]);
    expect((yield* r.state(handle)).permission).toEqual({
      kind: "permission",
      permissions: ["location"],
      site: A,
    });
    const document = r.core.page(handle).state.document;
    yield* r.pages.control(handle, "take");
    const card = yield* r.card;
    expect(card.as).toBe("browser");
    yield* r.answer(card, "confirmed");
    expect(yield* r.core.nextAnswer).toEqual({
      id: "queued-location",
      answer: { kind: "permission", allow: true },
    });
    expect(r.core.page(handle).state.document).toBe(document);
    expect((yield* r.state(handle)).permission).toBeUndefined();
  }),
);

it.effect(
  "closing a tab while Take over waits on configuration closes its card and answers nothing",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const tab = yield* Scope.make();
      const handle = yield* r.opened(agent("own")).pipe(Scope.provide(tab));
      permission(r, handle, "closed-queued");
      yield* r.heard(handle);
      const held = yield* Deferred.make<void>();
      r.core.knobs.configuring = Deferred.await(held);
      const taking = yield* Effect.forkChild(r.pages.control(handle, "take"));
      // Its card goes up as the person takes the page, while Matter is still to apply it.
      const card = yield* r.card;
      yield* Scope.close(tab, Exit.void);
      r.core.emit({ type: "request-ended", id: "closed-queued" });
      yield* Deferred.succeed(held, undefined);
      yield* Fiber.await(taking);
      expect(card.closed).toBe(true);
      yield* r.answer(card, "confirmed");
      expect(r.asked).toHaveLength(1);
      expect(r.core.answered).toEqual([]);
    }),
);

// What the person answers on a page's own cards, and what reaches Matter.

for (const alternative of [false, true]) {
  it.effect(
    `callerless permission ${alternative ? "Always allow is saved" : "Allow once is not saved"}`,
    () =>
      Effect.gen(function* () {
        const r = yield* rig;
        const handle = yield* r.made();
        permission(r, handle, "permission-1", ["camera", "microphone"]);
        const card = yield* r.card;
        expect(card.as).toBe("browser");
        expect(card.input).toMatchObject({
          rows: [{ label: "Site", value: A }],
          confirmLabel: "Allow once",
          alternative: { label: "Always allow" },
          declineLabel: "Block",
        });
        yield* r.answer(card, alternative ? "alternative" : "confirmed");
        expect(yield* r.core.nextAnswer).toEqual({
          id: "permission-1",
          answer: { kind: "permission", allow: true },
        });
        expect((yield* r.grants.answers).list(PROFILE.id)).toEqual(
          alternative
            ? expect.arrayContaining([
                expect.objectContaining({ site: A, kind: "camera", allowed: true }),
                expect.objectContaining({ site: A, kind: "microphone", allowed: true }),
              ])
            : [],
        );
      }),
  );
}

it.effect("callerless sign-in sends both typed fields to the exact page request", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.made();
    signIn(r, handle, "login-1");
    const user = yield* r.card;
    expect(user.as).toBe("browser");
    expect(user.input).toMatchObject({ input: { label: "User name" }, confirmLabel: "Next" });
    yield* r.answer(user, { value: "local-user" });
    const password = yield* r.card;
    expect(password.input).toMatchObject({
      input: { label: "Password", secret: true },
      confirmLabel: "Sign in",
    });
    yield* r.answer(password, { value: "fixture-password" });
    expect(yield* r.core.nextAnswer).toEqual({
      id: "login-1",
      answer: {
        kind: "sign-in",
        credentials: { user: "local-user", password: "fixture-password" },
      },
    });
  }),
);

for (const stage of STAGES) {
  it.effect(`ending a callerless ${stage} closes its card and ignores its late answer`, () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const handle = yield* r.made();
      const card = yield* cardAt(r, handle, "ended", stage);
      r.core.emit({ type: "request-ended", id: "ended" });
      yield* r.heard(handle);
      expect(card.closed).toBe(true);
      yield* r.answer(card, late(stage));
      // A fresh card works after it; its answer is a barrier for late work.
      permission(r, handle, "fresh");
      yield* r.answer(yield* r.card, "confirmed");
      expect(yield* r.core.nextAnswer).toMatchObject({ id: "fresh" });
      expect(yield* r.core.unanswered).toBe(0);
      expect((yield* r.grants.answers).list(PROFILE.id)).toEqual([]);
    }),
  );
}

for (const stage of STAGES) {
  it.effect(
    `the person's input in the page leaves the ${stage} card up, and its answer goes to the page`,
    () =>
      Effect.gen(function* () {
        const r = yield* rig;
        const handle = yield* r.made();
        const card = yield* cardAt(r, handle, "kept", stage);
        r.core.personInput(handle);
        r.core.personInput(handle, { kind: "keyDown", from: "page" });
        yield* r.heard(handle);
        expect(card.closed).toBe(false);
        if (stage === "permission") {
          yield* r.answer(card, "confirmed");
          expect(yield* r.core.nextAnswer).toEqual({
            id: "kept",
            answer: { kind: "permission", allow: true },
          });
          return;
        }
        yield* r.answer(card, { value: "typed" });
        if (stage === "user name") yield* r.answer(yield* r.card, { value: "secret" });
        expect(yield* r.core.nextAnswer).toEqual({
          id: "kept",
          answer: {
            kind: "sign-in",
            credentials:
              stage === "user name"
                ? { user: "typed", password: "secret" }
                : { user: "local-user", password: "typed" },
          },
        });
      }),
  );
}

for (const stage of STAGES) {
  it.effect(
    `an agent taking the page closes the ${stage} card and rejects its late answer; the person taking over is asked again`,
    () =>
      Effect.gen(function* () {
        const r = yield* rig;
        const own = agent("own");
        const handle = yield* r.made();
        const card = yield* cardAt(r, handle, "stale", stage);
        yield* through(r.calling(own, r.pages.act(handle, click(), own)));
        expect(card.closed).toBe(true);
        yield* r.answer(card, late(stage));
        // The request still waits on the person: taking the page asks it anew.
        yield* r.pages.control(handle, "take");
        const again = yield* r.card;
        if (stage === "permission") {
          expect(again.input.title).toBe("Let a.test use your camera?");
          yield* r.answer(again, "confirmed");
          expect(yield* r.core.nextAnswer).toEqual({
            id: "stale",
            answer: { kind: "permission", allow: true },
          });
        } else {
          expect(again.input.input).toEqual({ label: "User name" });
          yield* r.answer(again, { value: "user" });
          yield* r.answer(yield* r.card, { value: "pass" });
          expect(yield* r.core.nextAnswer).toEqual({
            id: "stale",
            answer: { kind: "sign-in", credentials: { user: "user", password: "pass" } },
          });
        }
        expect(yield* r.core.unanswered).toBe(0);
        expect((yield* r.grants.answers).list(PROFILE.id)).toEqual([]);
      }),
  );
}

it.effect("a permission queued behind an agent survives the Take over call that presents it", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.made();
    const asks = agent("decides");
    const navigating = yield* Effect.forkChild(
      r.calling(
        asks,
        r.pages.navigate(handle, { kind: "url", url: "https://a.test/queued" }, asks),
      ),
    );
    const action = yield* r.card;
    expect(action.as).toBe("call");
    yield* r.answer(action, "confirmed");
    yield* through(Fiber.join(navigating));
    permission(r, handle, "queued");
    yield* r.heard(handle);
    expect(r.asked).toHaveLength(1);
    yield* r.pages.control(handle, "take");
    const card = yield* r.card;
    expect(card.as).toBe("browser");
    yield* r.answer(card, "confirmed");
    expect(yield* r.core.nextAnswer).toEqual({
      id: "queued",
      answer: { kind: "permission", allow: true },
    });
  }),
);
