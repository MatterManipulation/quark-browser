// The person's profiles over Browser's real pages: clearing one's browsing
// data, a clearing that fails, Default that stays, and names kept unique
// however many changes come at once.
import { expect, it } from "@effect/vitest";
import { StateWriteFailed, WebFailed } from "@matter/sdk";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import type { Profile } from "../src/model.js";
import { pageOf } from "../src/tabs/state.js";
import { type BrowserRig, browserRig } from "./browser-rig.js";
import { codeOf } from "./rig.js";

const PERSON = { kind: "person" } as const;

/** A tab the person opened in `profile`, its page loaded and its visit kept. */
const opened = (r: BrowserRig, profile: string, url = "https://a.test/") =>
  Effect.gen(function* () {
    const id = yield* r.browser.open({ url, profile, owner: PERSON });
    yield* r.until(id, (tab) => pageOf(tab)?.loading === false && pageOf(tab)?.url === url);
    yield* r.settled(id);
    return id;
  });
const clearOf = (r: BrowserRig, profile: string) =>
  r
    .view(() => true)
    .pipe(Effect.map((view) => view?.profiles.find((each) => each.id === profile)?.clear));

it.effect(
  "clearing a profile closes its tabs, has Matter clear it, forgets its history, and opens nothing meanwhile",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const work = yield* r.browser.addProfile("Work");
      const tab = yield* opened(r, work);
      const now = yield* Clock.currentTimeMillis;
      expect(yield* r.history.suggest(work, "a.test", 5, now)).toHaveLength(1);
      // Matter clears it when the test lets it, once its tabs are closed.
      const reached = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      r.knobs.clearing = Deferred.succeed(reached, undefined).pipe(
        Effect.andThen(Deferred.await(release)),
      );
      const clearing = yield* Effect.forkChild(r.browser.clearProfile(work));
      yield* Deferred.await(reached);
      // Its tabs are closed before Matter clears it, and the profile shows its clearing.
      expect((yield* r.browser.tabs).map((each) => each.id)).not.toContain(tab);
      yield* r.view((view) =>
        view.profiles.some((each) => each.id === work && each.clear?.state === "running"),
      );
      expect(r.core.pages.size).toBe(0);
      expect(
        yield* codeOf(r.browser.open({ url: "https://a.test/", profile: work, owner: PERSON })),
      ).toBe("PROFILE_CLEARING");
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(clearing);
      expect(r.core.cleared).toEqual([{ id: work, kind: "persistent" }]);
      expect(yield* r.history.suggest(work, "a.test", 5, now)).toEqual([]);
      // A closed tab of a cleared profile doesn't come back.
      expect(yield* codeOf(r.browser.reopen)).toBe("NOTHING_CLOSED");
      expect(
        (yield* r.view((view) => view.profiles.every((each) => each.clear === undefined)))
          ?.profiles,
      ).toHaveLength(2);
    }),
);

it.effect(
  "a clearing that fails stays shown, and the profile opens nothing until it's cleared",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const work = yield* r.browser.addProfile("Work");
      r.knobs.clearing = Effect.fail(
        new WebFailed({ reason: "DISK_FULL", description: "disk full" }),
      );
      expect(yield* codeOf(r.browser.clearProfile(work))).toBe("CLEAR_FAILED");
      yield* r.view((view) =>
        view.profiles.some((each) => each.id === work && each.clear?.state === "failed"),
      );
      expect(yield* clearOf(r, work)).toMatchObject({
        state: "failed",
        problem: { message: "Browsing data wasn't cleared." },
      });
      expect(
        yield* codeOf(r.browser.open({ url: "https://a.test/", profile: work, owner: PERSON })),
      ).toBe("CLEAR_FAILED");
      r.knobs.clearing = Effect.void;
      yield* r.browser.clearProfile(work);
      yield* r.view((view) => view.profiles.every((each) => each.clear === undefined));
      expect(yield* clearOf(r, work)).toBeUndefined();
      yield* opened(r, work);
    }),
);

it.effect(
  "a clearing that can't forget the person's answers about the profile's sites fails, and the profile stays closed",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const work = yield* r.browser.addProfile("Work");
      yield* r.pages.answer(work, "https://a.test:443", "camera", true);
      // The answers' file can't be written: what the person allowed would stay.
      r.knobs.storing = (file) =>
        file === "grants.json" ? Effect.fail(new StateWriteFailed({ file })) : Effect.void;
      expect(yield* codeOf(r.browser.clearProfile(work))).toBe("CLEAR_FAILED");
      yield* r.view((view) =>
        view.profiles.some((each) => each.id === work && each.clear?.state === "failed"),
      );
      expect(
        yield* codeOf(r.browser.open({ url: "https://a.test/", profile: work, owner: PERSON })),
      ).toBe("CLEAR_FAILED");
      expect((yield* r.grants.answers).get(work, "https://a.test:443", "camera")).toBe(true);
    }),
);

it.effect("Default can't be removed or its name taken; a named profile goes with its tabs", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const profile = (yield* r.browser.defaultProfile).id;
    expect(yield* codeOf(r.browser.removeProfile(profile))).toBe("PROFILE_IS_DEFAULT");
    const work = yield* r.browser.addProfile("Work");
    yield* opened(r, work);
    yield* r.browser.removeProfile(work);
    expect((yield* r.browser.profiles).map((each) => each.name)).toEqual(["Default"]);
    expect(yield* r.browser.tabs).toEqual([]);
    expect(r.core.cleared).toEqual([{ id: work, kind: "persistent" }]);
    expect(yield* codeOf(r.browser.addProfile("default"))).toBe("PROFILE_NAME_TAKEN");
  }),
);

it.effect("concurrent profile additions and renames keep case-insensitive names unique", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const work = yield* r.browser.addProfile("Work");
    // The first change's write of the profiles is held, so the others come while it is under way.
    const reached = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    r.knobs.storing = (file) =>
      file === "profiles.json"
        ? Deferred.succeed(reached, undefined).pipe(Effect.andThen(Deferred.await(release)))
        : Effect.void;
    const changes = [
      r.browser.addProfile("Personal"),
      r.browser.addProfile("personal"),
      r.browser.renameProfile(work, "PERSONAL"),
    ];
    const fibers = yield* Effect.forEach(changes, (change) =>
      Effect.forkChild(Effect.exit(change)),
    );
    yield* Deferred.await(reached);
    // The others run up to where they wait: for the first to end, or on their own write.
    for (const _ of changes) yield* Effect.yieldNow;
    yield* Deferred.succeed(release, undefined);
    const outcomes = yield* Effect.forEach(fibers, Fiber.join);
    expect(outcomes.map(Exit.isSuccess)).toEqual([true, false, false]);
    expect(
      (yield* r.kept<{ profiles: Profile[] }>("profiles.json")).profiles.map((each) => each.name),
    ).toEqual(["Default", "Work", "Personal"]);
  }),
);
