import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Quark, State } from "@matter/sdk/backend";
import { startQuark } from "@matter/testing";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { PageCore } from "../src/core.js";
import { TabGluon } from "../src/gluon.js";
import definition from "../src/index.js";
import { browserService } from "../src/service.js";
import { fakeCore } from "./core.js";
import { DEFAULT_ID } from "./identities.js";
import { storedJson } from "./stored.js";

it.effect(
  "a held tab is described and found as soon as Browser starts, before its view publishes",
  () =>
    Effect.gen(function* () {
      const publish = yield* Deferred.make<void>();
      const id = "bkept00001";
      const core = Layer.effect(
        PageCore,
        Effect.gen(function* () {
          const { dataDir } = yield* Quark;
          yield* Effect.sync(() => {
            writeFileSync(
              join(dataDir, "profiles.json"),
              storedJson({ profiles: [{ id: DEFAULT_ID, name: "Default", default: true }] }),
            );
            writeFileSync(
              join(dataDir, "tabs.json"),
              storedJson({
                tabs: [
                  {
                    id,
                    profile: DEFAULT_ID,
                    url: "https://kept.test/",
                    title: "Kept tab",
                    owner: { kind: "person" },
                  },
                ],
              }),
            );
          });
          return fakeCore().service;
        }),
      );
      // Publication may trail the restored records. Hold it at that boundary.
      const state = Layer.effect(
        State,
        Effect.map(State, (state) =>
          State.of({
            ...state,
            memory: (ref, initial) =>
              Effect.map(state.memory(ref, initial), (kept) =>
                ref === browserService.view
                  ? {
                      ...kept,
                      set: (value) => Deferred.await(publish).pipe(Effect.andThen(kept.set(value))),
                    }
                  : kept,
              ),
          }),
        ),
      );
      const running = yield* startQuark(definition, { provide: Layer.merge(core, state) });
      expect((yield* running.read(browserService.view)).ready).toBe(false);
      expect(yield* running.call(TabGluon.describe, { id })).toEqual({ title: "Kept tab" });
      expect(yield* running.call(TabGluon.find, { limit: 10 })).toEqual({
        items: [{ id, title: "Kept tab" }],
        more: false,
      });
      yield* Deferred.succeed(publish, undefined);
      yield* running.call(browserService.close, { id });
      expect(yield* running.call(TabGluon.describe, { id })).toEqual({ gone: true });
    }),
);
