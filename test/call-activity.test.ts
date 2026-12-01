// Call activity controls the working banner; taking over and keeping an
// agent's recording alive still follow the page's driver.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { drivingLine } from "../ui/format.js";
import { browserRig } from "./browser-rig.js";
import { agent, codeOf, through } from "./rig.js";
import { handleIn, open } from "./tools-rig.js";

it.effect("the working banner ends two seconds after the last call without giving up the tab", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const { tab } = yield* open(r, agent("own"));
    const during = yield* r.browser.during(
      tab,
      Effect.gen(function* () {
        yield* TestClock.adjust("30 seconds");
        return drivingLine(yield* r.browser.tab(tab));
      }),
    );
    yield* TestClock.adjust("2 seconds");
    expect(during?.tone).toBe("agent");
    expect(drivingLine(yield* r.browser.tab(tab))).toBeUndefined();
    expect((yield* r.browser.tab(tab)).driver.kind).toBe("agent");
  }),
);

for (const kind of ["mouseDown", "keyDown"] as const) {
  it.effect(`a person's ${kind} between calls pauses the agent until Resume`, () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const own = agent("own");
      const { tab } = yield* open(r, own);
      yield* TestClock.adjust("25 seconds");
      const handle = yield* handleIn(r, tab);
      r.core.personInput(handle, { kind, from: "cover" });
      yield* r.settled(tab);
      const act = r.calling(own, r.tools.act({ tab, action: "press", key: "Enter" }));
      expect(yield* codeOf(act)).toBe("WEB_PERSON_DRIVING");
      expect(r.core.inputs()).toEqual([]);
      expect(drivingLine(yield* r.browser.tab(tab))?.tone).toBe("waiting");
      yield* r.pages.control(handle, "resume");
      yield* through(act);
      expect(r.core.inputs().some((sent) => sent.params.key === "Enter")).toBe(true);
    }),
  );
}

it.effect("an agent's recording survives closing Browser between Start and Stop", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    r.core.knobs.recordingsAt = join(r.dataDir, "web-recordings");
    const own = agent("own");
    const { tab } = yield* open(r, own);
    const record = (action: "start" | "stop") => r.calling(own, r.tools.record({ tab, action }));
    yield* through(record("start"));
    yield* TestClock.adjust("25 seconds");
    yield* r.browser.present("w0", false);
    const stopped = yield* through(record("stop"));
    const path = /: (\/.+?\.webm)\. A WebM/.exec(stopped)?.[1] ?? "";
    expect(path.startsWith(join(r.dataDir, "downloads"))).toBe(true);
    expect(existsSync(path)).toBe(true);
  }),
);
