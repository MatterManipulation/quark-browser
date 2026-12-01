// A copy across volumes is native work: once started it finishes with the
// staged source removed, even if its caller stops waiting in the meantime.
import { existsSync } from "node:fs";
import * as disk from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import { afterEach, vi } from "vitest";
import { place, placeAt } from "../src/placing.js";
import { browserRig } from "./browser-rig.js";

const waiting = <A>() => {
  let resolve!: (value: A | PromiseLike<A>) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<A>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};

vi.mock("node:fs/promises", { spy: true });
afterEach(() => vi.restoreAllMocks());
const nativeDisk = await vi.importActual<typeof disk>("node:fs/promises");

it.effect.each(["place", "placeAt"] as const)(
  "%s finishes a started cross-volume copy and removes staging on interruption",
  (how) =>
    Effect.gen(function* () {
      const root = yield* Effect.acquireRelease(
        Effect.promise(() => disk.mkdtemp(join(tmpdir(), "browser-placing-cancel-"))),
        (path) => Effect.promise(() => disk.rm(path, { recursive: true, force: true })),
      );
      const from = join(root, "staged.webm");
      const to = join(root, "recording.webm");
      const payload = "a complete recording";
      yield* Effect.promise(() => disk.writeFile(from, payload));
      vi.spyOn(disk, how === "place" ? "link" : "rename").mockRejectedValueOnce(
        Object.assign(new Error("different volumes"), { code: "EXDEV" }),
      );
      const copying = waiting<() => Promise<void>>();
      const copy = nativeDisk.copyFile;
      vi.spyOn(disk, "copyFile").mockImplementationOnce((...args) => {
        const result = waiting<void>();
        let finished: Promise<void> | undefined;
        copying.resolve(() => (finished ??= copy(...args).then(result.resolve, result.reject)));
        return result.promise;
      });
      const running = yield* (
        how === "place" ? place(from, root, "recording.webm") : placeAt(from, to)
      ).pipe(Effect.forkScoped);
      const finishCopy = yield* Effect.promise(() => copying.promise);
      try {
        yield* Fiber.interrupt(running).pipe(Effect.forkScoped);
        yield* Effect.yieldNow;
        yield* Effect.promise(finishCopy);
        const stopped = yield* Fiber.await(running);
        expect(Exit.isFailure(stopped) && Cause.hasInterruptsOnly(stopped.cause)).toBe(true);
        expect(yield* Effect.promise(() => disk.readFile(to, "utf8"))).toBe(payload);
        expect(existsSync(from)).toBe(false);
      } finally {
        yield* Effect.promise(finishCopy);
        yield* Fiber.interrupt(running);
      }
    }),
);

it.effect("a stopped recording still gets placed when cancelled during destination mkdir", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const staged = join(r.dataDir, "web-recordings");
    r.core.knobs.recordingsAt = staged;
    const destination = join(r.dataDir, "recording-destination");
    yield* r.browser.configure({ downloadsFolder: destination });
    const tab = yield* r.tab("https://a.test/");
    yield* r.browser.recordings.start(tab);
    const making = waiting<() => Promise<unknown>>();
    vi.spyOn(disk, "mkdir").mockImplementation((path, options) => {
      if (path !== destination) return nativeDisk.mkdir(path, options);
      const result = waiting<string | undefined>();
      let finished: Promise<unknown> | undefined;
      making.resolve(
        () => (finished ??= nativeDisk.mkdir(path, options).then(result.resolve, result.reject)),
      );
      return result.promise;
    });
    const running = yield* r.browser.recordings
      .stop(tab, { kind: "person" })
      .pipe(Effect.forkScoped);
    const finishMkdir = yield* Effect.promise(() => making.promise);
    try {
      yield* Fiber.interrupt(running).pipe(Effect.forkScoped);
      yield* Effect.yieldNow;
      yield* Effect.promise(finishMkdir);
      const stopped = yield* Fiber.await(running);
      expect(Exit.isFailure(stopped) && Cause.hasInterruptsOnly(stopped.cause)).toBe(true);
      expect((yield* r.browser.tab(tab)).recording).toBeUndefined();
      expect(yield* Effect.promise(() => disk.readdir(destination))).toHaveLength(1);
      expect(existsSync(staged)).toBe(false);
    } finally {
      yield* Effect.promise(finishMkdir);
      yield* Fiber.interrupt(running);
    }
  }),
);
